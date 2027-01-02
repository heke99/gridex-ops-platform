// r4456: NY.54, NY.59, NY.60, NY.63, NY.64, NY.65, PB.04, PB.07, PF.15, PM.10, R5.20
// Hela kedjan för två uppdragsbolag hos samma nätägare, i en och samma databas med alla migreringar.
// Filerna kommer genom den gemensamma brevlådan och den riktiga mejlmotorn. Inget sänds.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { hourlyDayWire } from './helpers/agentMeterDay'
import { gridex, NETWORK, noticeWire, smtpEnvironment } from './helpers/supplyReceptionStack'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Bara driftmiljöns intyg om schemat saknas i den lokala databasen.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
// Brevlådan är lokal. Resten av hämtningen är tjänstens egen.
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = [], deduped: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) {
      const row = await actual.storeMailboxFetchMessage({ mailbox: box,
      message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source }, transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })
      if (row.deduped) {
        await actual.repairMissingInboundProcessingJob({ mailboxId: box.id, companyId: box.company_id ?? null, inboundEmailMessageId: row.id })
        deduped.push(row.id)
      } else stored.push(row.id)
    }
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length + deduped.length, stored: stored.length,
      deduped: deduped.length, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: deduped }
  } }
})
// Nätägarens historik i utgivarregistret är en yttre uppgift och läggs in för varje fil.
vi.mock('@/lib/inbound-mail/runDurableE66', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/runDurableE66')>()
  return { ...actual, prepareDurableE66Work: async (input: Parameters<typeof actual.prepareDurableE66Work>[0]) => {
    for (const source of input.sourceIds) {
      if ((await rows('select 1 from gridex_utilts_issuer.source_absence_grounds where source_message_id=$1', [source])).length) continue
      await statements(sql => seedUtiltsIssuerHistoryGround(sql, quote, source, input.actorUserId))
    }
    return actual.prepareDurableE66Work(input)
  } }
})
import { advanceSupplyMarketDeadlines } from '@/lib/ediel/flows/supplyMarketTransition'
import { prepareProductionMonth } from '@/lib/production/compensationMonth'
import { MANDATE_STEPS } from '@/lib/production/companySettings'
import { runProductionFinalPayouts } from '@/lib/production/finalPayouts'
import { supabaseService } from '@/lib/supabase/service'
import { readInvoiceApprovalSelection } from '@/lib/billing/invoiceApprovalSelection'
import { approveAndSendReadyInvoicesForMonth } from '@/lib/billing/invoiceApprovedDispatch'
import { createInvoiceFile, previewInvoiceFileSelection } from '@/lib/billing/invoiceFileExport'
import { runMonthlyBillingAutomationForCompany } from '@/lib/billing/monthlyAutomation'
import { runInboundEdielMailEngine } from '@/lib/inbound-mail/edielMailboxPoller.part-3'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { qualifyNetwork, seedNetworkCompany } from './helpers/productionReceiptStack'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import { registerUtiltsIssuer, seedUtiltsIssuerHistoryGround } from '@/scripts/helpers/utiltsConsumptionParties'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

const stack = createNativeRestStack()
const START = '2026-11-28', NOVEMBER = '2026-11'
const chain = agentChain(stack, { start: START, end: '2027-01-01' })
/** Två bolag med var sitt Ediel-id. Den gemensamma adressen tillhör ombudet. */
const companies = principals.slice(1, 3)
type Company = typeof companies[number]
type Account = Awaited<ReturnType<typeof chain.switchIn>>
const accounts = new Map<string, Account>()
const account = (c: Company) => accounts.get(c.id)!

const quote = (value: unknown) => `'${String(value).replaceAll("'", "''")}'`
async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []) { return (await stack.db().query<T>(sql, params)).rows }
async function statements(collect: (sql: <T>(entry: string) => T) => void) {
  const list: string[] = []
  collect(<T>(entry: string) => { list.push(entry); return undefined as T })
  for (const sql of list) await stack.db().exec(sql)
}

/** Kundens solceller har ett eget anläggnings-id hos samma nätägare. */
const production = (c: Company) => ['735999888000000123', '735999888000000130'][c.n - 2]
let uid = 0
const mail = (wire: string) => inbox.sources.push({ uid: ++uid, source: Buffer.from(['From: nat@example.invalid', 'To: configured@example.invalid', `Message-ID: <${randomUUID()}@example.invalid>`,
  'Content-Type: text/plain; charset=utf-8', '', wire].join('\r\n')) })
/** Samma jobb som driften kör varje minut. */
async function engine(times = 1) {
  let duplicates = 0
  for (let i = 0; i < times; i++) {
    const result = await runInboundEdielMailEngine({ environment: 'test', force: true, actorUserId: gridex.actor, resumeDurableE66: true, allowTestEnvironmentBusinessEffects: true })
    expect([result.failedJobs, result.debug.autoProcessErrors]).toEqual([0, []])
    duplicates += result.dedupedEmails
  }
  return duplicates
}

/** Bolagets svar på mottagna filer. Avsändaren i ett APERAK är bolagets eget Ediel-id. */
const replies = (c: Company, code: string) => rows(`select a.message_family family,a.ack_outcome outcome,count(*)::int n,
    count(*) filter (where a.raw_payload like '%${companies.find(x => x !== c)!.ediel}%')::int as foreign
  from ediel_messages a join ediel_messages m on m.id=a.related_message_id and m.company_id=a.company_id
  where a.company_id=$1 and a.direction='outbound' and m.direction='inbound' and m.message_code=$2 group by 1,2 order by 1`, [c.id, code])
const original = async (id: string) => (await rows<{ raw_payload: string }>('select raw_payload from ediel_messages where id=$1', [id]))[0].raw_payload
const answer = (type: 'CONTRL:2:2:UN' | 'APERAK:D:96A:UN:E2SE6A', reference: string, businessSegments: string[]) => EdifactEnvelopeCodec.encode({ sender: NETWORK, receiver: gridex.ediel,
  senderQualifier: '14', receiverQualifier: '14', environment: 'test', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: false, interchangeReference: reference, messages: [{ messageReference: '1', messageTypeToken: type, businessSegments }] })

beforeAll(async () => {
  for (const [key, value] of Object.entries(smtpEnvironment)) vi.stubEnv(key, value)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
  try {
    await chain.start({ journey: true })
    await installJourneyMigrations(stack.db())
    // PostgreSQL använder serverns egen klocka även när Vitest simulerar november.
    // Samma driftsättningsdag som i PGlite behövs före första provfilen.
    if (process.env.GRIDEX_JOURNEY_PG) await stack.db().query(
      'update gridex_e66_intake.reply_transport_start set started_at=$1', [new Date(installed).toISOString()])
  } finally { clock.mockRestore() }
  await stack.db().exec(`grant usage on schema extensions to anon,authenticated,service_role;
    set session_replication_role=replica;
    insert into user_profiles(id,email,full_name,user_status) select a,a||'@example.invalid','Ekonomi','active' from unnest(array[${companies.map(c => quote(c.actor)).join(',')}]::uuid[]) a
      on conflict (id) do update set full_name=excluded.full_name;
    update ediel_mailboxes set is_active=true,imap_host='imap.example.invalid',username='test',metadata='{"scope":"platform_shared"}';
    update companies set billing_automation_enabled=true,invoice_export_enabled=true,billing_provider_environment='test',invoice_export_target_system='file_export';
    insert into admin_users(user_id,role,is_active) values ('${gridex.actor}','super_admin',true);
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key)
      select id,'${gridex.actor}','company_admin','active',true,now(),'company_admin' from companies where id<>'${gridex.id}';
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select '${gridex.actor}',company_id,permission_id,permission_key,effect,status,is_active from user_permissions where company_id<>'${gridex.id}';
    insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m cross join permissions p where p.key='billing_underlay.export';
    ${companies.map(c => `insert into ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email)
      select gen_random_uuid(),company_id,communication_route_id,'Synthetic E66',environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,'23-DDQ-E66-T',is_enabled,is_active,transport_security_mode,mailbox,smtp_host,smtp_port,smtp_to,receiver_email
      from ediel_route_profiles where id='${c.profile}'`).join(';')};
    set session_replication_role=origin`)
  // Profilen för anvisad mottagning av kundens el. Värdena är regelverkets.
  await stack.db().exec(`insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
      select rule_pack_id,'Z04','D','inbound','mandatory_purchase','PRODAT:Z04:D:26.A:r3',profile||'{"businessEvent":"mandatory_purchase_notified","businessProcess":"mandatory_purchase","transactionSubtype":"D","reasonForTransaction":"Z70"}'::jsonb,true
      from ediel_message_profiles where profile_key='PRODAT:Z04:A:26.A:r3';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select rule_pack_id,'Z04','D','inbound',true,true,true,true from ediel_message_profiles where profile_key='PRODAT:Z04:D:26.A:r3'`)
  await seedNetworkCompany(stack.db())
  for (const c of companies) await qualifyNetwork(stack.db(), c, c.n)
}, 600_000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it('bytet: Z03 får CONTRL och APERAK, och nätägarens Z04 startar leveransen i rätt bolag', async () => {
  vi.setSystemTime(new Date('2026-11-20T10:00:00+01:00'))
  await statements(sql => registerUtiltsIssuer(sql, quote, NETWORK, gridex.actor))
  for (const c of companies) accounts.set(c.id, await chain.switchIn(c))
  // Det sända bytet läggs in färdigt utan databasens egna steg. De körs här: referenserna reserveras och avsändaren fastställs.
  await stack.db().exec(`set session_replication_role=replica;
    ${companies.map(c => `update ediel_messages set interchange_reference='IN${c.n}',bgm_reference='DOC${c.n}' where id='${account(c).z03}'`).join(';')};
    set session_replication_role=origin;
    select gridex_ediel_wire_namespace.inspect_legacy_v1();
    select gridex_ediel_wire_namespace.reserve(m) from ediel_messages m where m.direction='outbound';
    insert into gridex_ediel_inbound_context.receipts select m.id,m.company_id,m.environment,m.direction,encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'),
      m.message_received_at,now(),'ready',null,gridex_ediel_inbound_context.derive(m,now()) from ediel_messages m where m.direction='outbound'`)
  for (const c of companies) {
    const a = account(c), wire = await original(a.z03)
    const interchange = EdifactEnvelopeCodec.decode(wire).interchangeReference
    mail(answer('CONTRL:2:2:UN', 'NK' + c.n, [`UCI+${interchange}+${gridex.ediel}:14+${NETWORK}:14+1`]))
    mail(answer('APERAK:D:96A:UN:E2SE6A', 'NA' + c.n, ['BGM+++34', `RFF+ACW:DOC${c.n}`, `NAD+FR+${NETWORK}:160:SVK`, `NAD+DO+${c.ediel}:160:SVK`, 'ERC+100::260', `RFF+LI:${a.li}`]))
  }
  await engine(2)
  expect(await rows(`select company_id,message_code code,status,ack_outcome from ediel_messages order by company_id,message_code`)).toEqual(companies.flatMap(c => [
    { company_id: c.id, code: 'APERAK', status: 'validated', ack_outcome: 'positive' }, { company_id: c.id, code: 'CONTRL', status: 'validated', ack_outcome: 'positive' },
    { company_id: c.id, code: 'Z03', status: 'sent', ack_outcome: 'positive' }]))
  vi.setSystemTime(new Date('2026-11-21T10:00:00+01:00'))
  for (const c of companies) mail(buildCancellationProspectiveZ04({ external: account(c).point, receiver: NETWORK, sender: c.ediel, brpEdielId: c.brp, customerIdentity: { id: account(c).identity }, gridAreaCode: 'TES',
    caseReference: account(c).li, requestedStartDate: START }).replace(`+${c.ediel}:14+`, `+${gridex.ediel}:14+`))
  await engine(2)
  for (const c of companies) mail(noticeWire(c, { subtype: 'D', document: '202611210900', start: START.replaceAll('-', '') + '0000', point: production(c), consumptionPoint: account(c).point })
    .replaceAll('L641Q', 'L635Q').replace(`+${c.ediel}:14+`, `+${gridex.ediel}:14+`))
  await engine(3)
  vi.setSystemTime(new Date('2026-11-28T00:10:00+01:00'))
  await advanceSupplyMarketDeadlines({ actorUserId: gridex.actor, limit: 100 })
  expect(await rows(`select s.company_id,p.meter_point_id point,s.status,s.source_process,s.contract_id is null no_contract from customer_supply_periods s join metering_points p on p.id=s.metering_point_id and p.company_id=s.company_id order by 1,4`))
    .toEqual(companies.flatMap(c => [{ company_id: c.id, point: production(c), status: 'active', source_process: 'production_receipt_obligation', no_contract: true },
      { company_id: c.id, point: account(c).point, status: 'active', source_process: 'supplier_switch_confirmation', no_contract: false }]))
  // Båda anmälningarna i varje bolag har fått ett CONTRL och ett APERAK, och bara från det egna Ediel-id:t.
  for (const c of companies) expect(await replies(c, 'Z04')).toEqual([{ family: 'APERAK', outcome: 'positive', n: 2, foreign: 0 }, { family: 'CONTRL', outcome: 'positive', n: 2, foreign: 0 }])
}, 300_000)

/** Bolagets alla rader i alla tabeller, som en kontrollsumma per tabell. */
let tables: Array<{ name: string }> = []
async function companyRows(c: Company) {
  if (!tables.length) tables = await rows(`select format('%I.%I',n.nspname,t.relname) name from pg_class t join pg_namespace n on n.oid=t.relnamespace
    join pg_attribute a on a.attrelid=t.oid and a.attname='company_id' and not a.attisdropped where t.relkind='r' and n.nspname not in ('pg_catalog','information_schema') order by 1`)
  const state: Record<string, string> = {}
  for (let i = 0; i < tables.length; i += 100) for (const row of await rows<{ name: string; n: number; sum: string }>(tables.slice(i, i + 100).map(t =>
    `select '${t.name.replaceAll("'", "''")}' name,count(*)::int n,md5(coalesce(string_agg(to_jsonb(x)::text,'' order by to_jsonb(x)::text),'')) sum from ${t.name} x where company_id::text='${c.id}'`).join(' union all ')))
    if (row.n) state[row.name] = row.n + ':' + row.sum
  return state
}
const changed = (before: Record<string, string>, after: Record<string, string>) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]).map(k => `${k} ${before[k]?.split(':')[0] ?? 0}->${after[k]?.split(':')[0] ?? 0}`)

const day = (c: Company, date: number, kwh: number, month = 11) => {
  const a = account(c)
  return hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: a.pointId, external: a.point, customerId: a.customer, siteId: a.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK },
    2026, month, date, () => String(kwh), true).raw
}
/** Kundens inmatning per kvart. Fält 513 är E18 och punkten är produktionens. */
const fed = (c: Company, date: number, kwhPerHour: number, month = 11) => {
  const a = account(c)
  return hourlyDayWire({ companyId: c.id, actorUserId: c.actor, pointId: a.pointId, external: production(c), customerId: a.customer, siteId: a.site, gridId: c.grid, sender: c.ediel, agent: gridex.ediel, receiver: NETWORK },
    2026, month, date, () => String(kwhPerHour / 4), true, true).raw.replaceAll('CAV+E17', 'CAV+E18')
}
const file = (...wires: string[]) => recountEdifactUnt(wires[0].replace('UNT+', wires.slice(1).map(w => w.slice(w.indexOf('IDE+24+'), w.indexOf('UNT+'))).join('') + 'UNT+'))
const values = (c: Company) => rows(`select to_char(period_start at time zone 'Europe/Stockholm','YYYY-MM-DD') as day,count(*)::int hours,sum(quantity_kwh)::float8 kwh
  from normalized_metering_values where company_id=$1 and metering_point_id=$2 and revision_status='current' group by 1 order by 1`, [c.id, account(c).pointId])

it('mätvärden: flera filer och en rättad serie ger ett gällande värde per timme i rätt bolag', async () => {
  vi.setSystemTime(new Date('2026-11-29T08:00:00+01:00'))
  for (const c of companies) mail(day(c, 28, c.n))
  await engine(4)
  vi.setSystemTime(new Date('2026-12-01T08:00:00+01:00'))
  for (const c of companies) mail(file(day(c, 29, c.n), day(c, 30, c.n)))
  await engine(6)
  vi.setSystemTime(new Date('2026-12-02T08:00:00+01:00'))
  for (const c of companies) mail(day(c, 29, c.n + 1))
  await engine(4)
  for (const c of companies) expect(await values(c)).toEqual([[28, 0], [29, 1], [30, 0]].map(([date, more]) => ({ day: `2026-11-${date}`, hours: 24, kwh: 24 * (c.n + more) })))
  for (const c of companies) mail(file(fed(c, 28, c.n - 1), fed(c, 29, c.n - 1), fed(c, 30, c.n - 1)))
  await engine(8)
  // Mottagningsplikten räcker som grund: produktionen är klar för beräkning utan kundavtal.
  expect(await rows(`select company_id,direction,count(*)::int n,sum(quantity_kwh)::float8 kwh,billing_status,billing_gate_status from normalized_metering_values where revision_status='current' group by 1,2,5,6 order by 1,2`))
    .toEqual(companies.flatMap(c => [{ company_id: c.id, direction: 'consumption', n: 72, kwh: 72 * c.n + 24, billing_status: 'billable', billing_gate_status: 'eligible' },
      { company_id: c.id, direction: 'production', n: 288, kwh: 72 * (c.n - 1), billing_status: 'billable', billing_gate_status: 'eligible' }]))
  expect(await rows('select issue_type from ediel_unresolved_items')).toEqual([])
  // De fyra filerna har fått var sitt CONTRL och de sju serierna var sitt APERAK. Varje svar ligger en gång i utkorgen.
  for (const c of companies) {
    expect(await replies(c, 'E66')).toEqual([{ family: 'APERAK', outcome: 'positive', n: 7, foreign: 0 }, { family: 'CONTRL', outcome: 'positive', n: 4, foreign: 0 }])
    expect(await rows(`select count(distinct substring(a.raw_payload from 'RFF[+]ACW:([^'']+)'))::int series from ediel_messages a join ediel_messages m on m.id=a.related_message_id
      where a.company_id=$1 and a.message_family='APERAK' and a.direction='outbound' and m.message_code='E66'`, [c.id])).toEqual([{ series: 7 }])
    expect(await rows(`select count(*)::int n,count(distinct o.ediel_message_id)::int messages from ediel_outbox o join ediel_messages a on a.id=o.ediel_message_id join ediel_messages m on m.id=a.related_message_id
      where o.company_id=$1 and a.direction='outbound' and m.message_code='E66'`, [c.id])).toEqual([{ n: 11, messages: 11 }])
  }
  const before = await Promise.all(companies.map(companyRows))
  await engine(2)
  expect(await Promise.all(companies.map(companyRows))).toEqual(before)
}, 600_000)

const grants = ['billing_underlay.read', 'billing_underlay.write', 'billing_underlay.export', 'billing.settings.manage', 'billing_adjustment.full_credit_decide', 'customers.read', 'customers.write', 'masterdata.write', 'pricing.read', 'pricing.write', 'invoices.read', 'invoices.write']
const END = '2026-12-04'
it('flytten: Z05 avslutar både uttaget och mottagningen, och de sista dygnen är klara att fakturera', async () => {
  vi.setSystemTime(new Date('2026-12-02T13:00:00+01:00'))
  for (const c of companies) for (const point of [account(c).point, production(c)]) {
    const a = account(c), ref = 'END' + point.slice(-4)
    mail(EdifactEnvelopeCodec.encode({
      sender: NETWORK, receiver: gridex.ediel, senderQualifier: '14', receiverQualifier: '14', applicationReference: '23-DDQ-PRODAT', acknowledgementRequest: true, environment: 'test', interchangeReference: ref,
      messages: [{ messageReference: 'Z' + point.slice(-3), messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: [
        'BGM+Z05+' + ref + '+9+AB', 'DTM+137:202612021200:203', 'DTM+ZZZ:1:805', 'NAD+FR+' + NETWORK + ':160:SVK+++++++SE', 'NAD+DO+' + c.ediel + ':160:SVK+++++++SE',
        'LIN+1++' + point + ':::9', 'DTM+93:' + END.replaceAll('-', '') + '0000:203', 'CCI++Z13', 'CAV+Z23', 'RFF+LI:' + ref, 'RFF+Z05:TES',
        'NAD+UD+' + a.identity + ':SE2:260++Syntetisk Kund+Street+Town++12345+SE', 'NAD+IT+' + point + '::9+++Street+Town++12345+SE', 'NAD+Z02+' + c.brp + ':160:SVK'] }] }))
  }
  await engine(6)
  // När PostgreSQLs klocka passerat flyttdagen avslutas leveranserna redan vid mottagningen.
  // PGlite följer provklockan och måste i stället avsluta alla fyra i tidsjobbet.
  const atReceipt = process.env.GRIDEX_JOURNEY_PG
    ? (await rows<{ elapsed: boolean }>("select now() >= '2026-12-04 00:00+01'::timestamptz elapsed"))[0].elapsed : false
  expect(await rows("select count(*)::int n from customer_supply_periods where status='ended'")).toEqual([{ n: atReceipt ? 4 : 0 }])
  vi.setSystemTime(new Date('2026-12-04T00:10:00+01:00'))
  expect(await advanceSupplyMarketDeadlines({ actorUserId: gridex.actor, limit: 100 })).toMatchObject({ updated: atReceipt ? 0 : 4 })
  vi.setSystemTime(new Date('2026-12-04T09:00:00+01:00'))
  for (const c of companies) {
    mail(file(day(c, 1, c.n, 12), day(c, 2, c.n + (c.n === 2 ? 1 : -1), 12), day(c, 3, c.n, 12)))
    mail(file(fed(c, 1, c.n * 5, 12), fed(c, 2, c.n * 5, 12), fed(c, 3, c.n * 5, 12)))
  }
  await engine(10)
  expect(await rows(`select company_id,status,market_end_at::text at from customer_supply_periods order by 1`)).toEqual(companies.flatMap(c => [1, 2].map(() => ({ company_id: c.id, status: 'ended', at: expect.stringMatching(/^2026-12-0(3 23|4 00):00:00\+0[01]/) }))))
  expect(await rows(`select company_id,direction,count(*)::int n,sum(quantity_kwh)::float8 kwh,billing_status from normalized_metering_values where revision_status='current' and period_start>='2026-12-01 00:00+01' group by 1,2,5 order by 1,2`))
    .toEqual(companies.flatMap(c => [{ company_id: c.id, direction: 'consumption', n: 72, kwh: 72 * c.n + (c.n === 2 ? 24 : -24), billing_status: 'billable' }, { company_id: c.id, direction: 'production', n: 288, kwh: 360 * c.n, billing_status: 'billable' }]))
  expect(await rows(`select company_id,count(*)::int n from customer_operation_tasks where task_type='final_invoice_pending' and status='open' group by 1 order by 1`)).toEqual(companies.map(c => ({ company_id: c.id, n: 2 })))
  expect(await rows('select issue_type from ediel_unresolved_items')).toEqual([])
}, 600_000)

it('rättelse efter avslut: sista månaden räknas om åt båda hållen för rätt kund', async () => {
  vi.setSystemTime(new Date('2026-12-05T09:00:00+01:00'))
  for (const c of companies) {
    const other = companies.find(x => x !== c)!
    const untouched = await values(other)
    mail(day(c, 2, c.n, 12))
    // Läs samma brev igen. Ett nytt brev med samma UNB är i stället en avvisad fil.
    const correction = inbox.sources.at(-1)!
    await engine(4)
    const once = await replies(c, 'E66')
    inbox.sources.push(correction)
    expect(await engine(3)).toBe(1)
    expect(await replies(c, 'E66')).toEqual(once)
    expect(await values(other)).toEqual(untouched)
    expect((await values(c)).slice(3)).toEqual([1, 2, 3].map(date => ({ day: `2026-12-0${date}`, hours: 24, kwh: 24 * c.n })))
    expect(await rows(`select (revision_status='current') as active, count(*)::int hours, sum(quantity_kwh)::float8 kwh
      from normalized_metering_values where company_id=$1 and metering_point_id=$2 and customer_id=$3
      and period_start >= '2026-12-01 00:00+01' and period_end <= '2026-12-04 00:00+01' group by 1 order by 1`,
    [c.id, account(c).pointId, account(c).customer])).toEqual([
      { active: false, hours: 24, kwh: 24 * (c.n + (c.n === 2 ? 1 : -1)) },
      { active: true, hours: 72, kwh: 72 * c.n },
    ])
  }
  expect(await rows('select issue_type from ediel_unresolved_items')).toEqual([])
}, 600_000)

/** Spärren kräver avtal för allt utom el som bolaget tar emot enligt plikten, och släpper aldrig in ett annat bolag. */
it('spärren: produktion utan mottagningsplikt eller avtal, och fel bolag, nekas', async () => {
  for (const c of companies) {
    const other = companies.find(x => x.id !== c.id)!
    const [value] = await rows<Record<string, string>>(`select n.id,n.source_metering_value_id,n.source_message_id,n.supply_period_id,n.customer_id,n.billing_gate_snapshot::text snapshot from normalized_metering_values n where company_id=$1 and direction='production' and revision_status='current' order by period_start limit 1`, [c.id])
    const gate = JSON.stringify({ customer_id: value.customer_id, supply_period_id: value.supply_period_id, source_message_id: value.source_message_id, billing_status: 'billable', billing_gate_status: 'eligible', billing_gate_reasons: [], billing_gate_snapshot: {} })
    const decide = async (company: string, change = '') => {
      await stack.db().exec('begin')
      try {
        if (change) await stack.db().exec(`set local session_replication_role=replica; ${change}; set local session_replication_role=origin`)
        await stack.db().exec('set local role service_role')
        await stack.db().query('select public.gridex_set_metering_billing_gate($1,$2,$3,$4)', [company, value.source_metering_value_id, value.id, gate])
        return 'godkänd'
      } catch (error) { return (error as Error).message } finally { await stack.db().exec('rollback') }
    }
    const period = `where id='${value.supply_period_id}'`
    expect([await decide(c.id), await decide(other.id),
      await decide(c.id, `update customer_supply_periods set source_process='supplier_switch_confirmation' ${period}`),
      await decide(c.id, `update customer_supply_periods set contract_id='${account(c).contract}' ${period}`),
      await decide(c.id, `update normalized_metering_values set direction='consumption' where id='${value.id}'`),
      await decide(c.id, `update customer_supply_periods set market_end_at='2026-11-28 00:00+01',status='ended' ${period}`)]).toEqual(['godkänd', 'billing_source_value_missing', 'billing_gate_supply_contract_scope_mismatch', 'billing_gate_supply_contract_scope_mismatch',
      'billing_gate_qualified_final_source_required', 'billing_gate_supply_contract_scope_mismatch'])
    // Med ett godkänt underlag återstår bara riktningen: samma kvart släpps in som produktion och nekas som förbrukning.
    const approved = `create or replace function gridex_billing_source.basis_v1(p_company uuid,p_value uuid) returns jsonb language sql set search_path to 'pg_catalog'
      as $$ select '{"qualified":true,"qualityEstablished":true,"quality":null}'::jsonb $$`
    expect([await decide(c.id, approved), await decide(c.id, `${approved}; update normalized_metering_values set direction='consumption' where id='${value.id}'`)])
      .toEqual(['godkänd', 'billing_gate_supply_contract_scope_mismatch'])
  }
})

it('villkor: utan mottagningsvillkor blir det ett ärende och inget pris gissas', async () => {
  vi.setSystemTime(new Date('2026-12-09T10:00:00+01:00'))
  const list = grants.map(quote).join(',')
  await stack.db().exec(`set session_replication_role=replica;
    insert into permissions(key,name,is_active) select k,k,true from unnest(array[${list}]) k on conflict do nothing;
    -- Den inloggade handläggaren behöver både medlemskap och en aktiv roll i sitt eget bolag.
    insert into roles(key,name) values ('company_admin','Bolagsadministratör') on conflict do nothing;
    insert into role_permissions(role_id,permission_id) select r.id,p.id from roles r cross join permissions p
      where r.key='company_admin' and p.key in ('masterdata.write','customers.read') on conflict do nothing;
    ${companies.map(c => `insert into user_roles(user_id,company_id,role_id)
      select '${c.actor}','${c.id}',id from roles where key='company_admin' on conflict do nothing;`).join('\n')}
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m cross join permissions p where p.key in (${list})
      and not exists(select from user_permissions x where x.user_id=m.user_id and x.company_id=m.company_id and x.permission_key=p.key);
    set session_replication_role=origin`)
  for (const c of companies) {
    const a = account(c), one = async (sql: string, params: unknown[]) => Object.values((await rows(sql, params))[0])[0]
    await stack.db().exec(`set session_replication_role=replica;
      update companies set legal_name='Exempel El ${c.n} AB',org_number='55667700${c.n}${c.n}',address_line_1='Testvägen ${c.n}',city='Teststad',postal_code='11111',billing_provider_environment='production',invoice_export_target_system='${c.n === 2 ? 'nordfin' : 'file_export'}',
        billing_settings=coalesce(billing_settings,'{}')||'{"payment_terms_due_days":30}' where id='${c.id}';
      update metering_points set price_area_code='SE3' where company_id='${c.id}';
      insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from) values ('${c.id}','production','${gridex.actor}','ediel_transport_agent',true,'2025-01-01');
      insert into billing_provider_connections(company_id,provider,environment,status,settings) values ('${c.id}','${c.n === 2 ? 'nordfin' : 'file_export'}','production','active','{"client_id":"PROV"}');
      insert into company_email_settings(company_id,sender_name,sender_email,sender_mode,verification_status,is_active,verified_at) values ('${c.id}','Bolag','faktura@example.invalid','verified_domain','verified',true,now());
      insert into company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata) values ('${c.id}','invoice','F${c.n}',1,4,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id','${c.id}','environment','production')));
      update companies set billing_settings=billing_settings||jsonb_build_object('invoice_profile',coalesce(billing_settings->'invoice_profile','{}')||jsonb_build_object('consolidation',jsonb_build_object('issuer_series_key','invoice','issuer_company_id','${c.id}','environment','production','issue_authority','internal_issuer'))) where id='${c.id}';
      set session_replication_role=origin`)
    await stack.db().query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,mandate,created_by) values ($1,'production_contract','2026-11-01',$2,$3)`, [c.id, JSON.stringify(Object.fromEntries(MANDATE_STEPS.map(([step]) => [step, { included: true }]))), c.actor])
    const month = { companyId: c.id, billingMonth: NOVEMBER, actorUserId: c.actor }
    for (const again of [false, true]) expect(await prepareProductionMonth(month)).toMatchObject({ blocked: 1, receipts: [{ invoiceable: false, replayed: again }] })
    expect(await rows(`select customer_id,status from customer_operation_tasks where company_id=$1 and task_type='production_compensation_review'`, [c.id])).toEqual([{ customer_id: a.customer, status: 'open' }])
    expect(await rows(`select result->'holds'->0->>'code' code,result->>'amountSekExVat' amount from gridex_production_settings.compensation_statements where company_id=$1`, [c.id])).toEqual([{ code: 'model_invalid', amount: null }])
    await stack.db().exec(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms) values ('${c.id}','receipt_terms','2026-11-01','{"name":"Fast","kind":"fixed","adjustmentOrePerKwh":"0","fixedOrePerKwh":"50","monthlyFeeSekExVat":"0","negativePrice":"floor_zero"}','${c.actor}','Avtalad rutin')`)
    await one('select public.ediel_register_customer_vat_status_v1($1,$2,$3,$4)', [c.id, c.actor, a.customer, JSON.stringify({ status: 'exempt', vatNumber: null, validFrom: '2026-11-01', registeredForOtherBusiness: false, statedBy: 'Kund', statedAt: '2026-11-01' })])
    const settingsId = await one('select public.ediel_save_self_billing_settings_v1($1,$2,$3)', [c.id, gridex.actor, JSON.stringify({ termsText: 'Avtalad rutin', approvalMethod: 'silent', objectionFrom: 'issuedOn', approvalInstructions: 'Svara till köparen', objectionInstructions: 'Invänd hos köparen', objectionDays: 7 })])
    await one('select public.ediel_record_self_billing_agreement_v1($1,$2,$3,$4)', [c.id, c.actor, a.customer, JSON.stringify({ choice: 'accepted', agreedOn: '2026-11-01', evidenceReference: 'Undertecknat avtal', settingsId, electronicConsent: true, prefix: `P${c.n}`, firstNumber: 1 })])
  }
}, 600_000)

const ledger = async (c: Company) => (await rows<{ kind: string; ore: number }>('select kind,amount_ore::int ore from gridex_production_settings.credit_ledger where company_id=$1 order by sequence_number', [c.id])).map(row => [row.kind, row.ore])
const providerOf = (c: Company) => c.n === 2 ? 'nordfin' as const : 'file_export' as const
const invoices = (c: Company) => rows<{ id: string; month: number; status: string; number: string | null; total: number; pay: number; due: boolean }>(`select i.id,u.underlay_month::int as month,i.status,i.invoice_number number,i.amount_inc_vat::float8 total,i.amount_to_pay::float8 pay,i.due_date is not null due
  from customer_invoices i join billing_underlays u on u.id=i.billing_underlay_id and u.company_id=i.company_id where i.company_id=$1 order by 2`, [c.id])
/** Månadens körning och godkännande två gånger. Det andra bolagets rader ändras inte och inget dubbleras. */
async function month(c: Company, billingMonth: string) {
  const other = companies.find(x => x !== c)!, untouched = await companyRows(other), input = { companyId: c.id, billingMonth, actorUserId: c.actor }
  await stack.signIn(c.actor, c.id)
  await runMonthlyBillingAutomationForCompany(input)
  const billingState = async () => {
    const state = await companyRows(c)
    if (process.env.GRIDEX_JOURNEY_PG) {
      // Omplanering sätter planned_at till serverns klocka även när belopp och underlag är identiska.
      // Jämför varje övrigt fält. Andra bolagets kontroll omfattar alltid även planned_at.
      state['gridex_production_settings.invoice_offsets'] = JSON.stringify(await rows(
        "select to_jsonb(o)-'planned_at' as plan from gridex_production_settings.invoice_offsets o where company_id=$1 order by invoice_id", [c.id]))
    }
    return state
  }
  const once = await billingState()
  await runMonthlyBillingAutomationForCompany(input)
  expect(changed(once, await billingState()).filter(row => !/^public\.(billing_automation_runs|audit_logs|platform_audit_logs) /.test(row))).toEqual([])
  const selection = await readInvoiceApprovalSelection({ companyId: c.id, billingMonth, provider: providerOf(c), environment: 'production' })
  const approve = () => approveAndSendReadyInvoicesForMonth({ ...input, reviewedSelectionSha256: selection.sha256 })
  const zero = billingMonth !== NOVEMBER && c.n === 2
  expect(await approve()).toMatchObject({ approved: 1, sent: zero ? 1 : 0, failed: 0, errors: [] })
  const booked = await ledger(c)
  await expect(approve()).rejects.toThrow('Urvalet av fakturor har ändrats')
  expect(await ledger(c)).toEqual(booked)
  // Kodgranskningen av mottagna filer körs i bakgrunden och kan bli klar här. Den ska ändå ligga hos meddelandets eget bolag.
  expect(changed(untouched, await companyRows(other)).filter(row => !/^public\.ediel_rule_(log_measurements|reviews|review_events) /.test(row))).toEqual([])
  expect(await rows(`select l.id from ediel_rule_log_measurements l left join ediel_messages m on m.id=l.ediel_message_id and m.company_id=l.company_id where m.id is null`)).toEqual([])
  expect(await rows(`select r.id from ediel_rule_reviews r left join ediel_messages m on m.id::text=r.input_refs->>'edielMessageId' and m.company_id=r.company_id where r.subject_type='utilts_code_review' and m.id is null`)).toEqual([])
}
const kronor = (c: Company) => ({ electricity: c.n === 2 ? 294 : 480, production: c.n === 2 ? 36 : 72, december: c.n === 2 ? 252 : 432, fed: c.n === 2 ? 360 : 540 })
const offsets = (c: Company) => rows(`select electricity_ore::int electricity,production_ore::int production,applied_ore::int applied,carry_out_ore::int saved,amount_to_pay_ore::int pay from gridex_production_settings.invoice_offsets where company_id=$1 order by frozen_at`, [c.id])
const fileText = async (fileId: string, format: string) => Buffer.from((await rows<{ body: string }>(`select encode(body,'hex') body from gridex_invoice_file_archive.artifacts where file_id=$1 and format=$2`, [fileId, format]))[0].body, 'hex').toString('utf8')

it('november: fakturan har bara elen, avdraget för produktionen och ett underlag till partnern', async () => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  for (const c of companies) {
    await month(c, NOVEMBER)
    const k = kronor(c)
    // En enda prisrad: ingen fakturaavgift och ingen påhittad avgift för produktionen.
    expect(await rows(`select l->>'componentCode' code,(l->>'amountIncVat')::float8 total from customer_invoices i,jsonb_array_elements(i.calculation_snapshot->'pricing_lines') l where i.company_id=$1`, [c.id])).toEqual([{ code: 'base_price', total: k.electricity }])
    expect(await offsets(c)).toEqual([{ electricity: k.electricity * 100, production: k.production * 100, applied: k.production * 100, saved: 0, pay: (k.electricity - k.production) * 100 }])
    expect(await ledger(c)).toEqual([['credited', k.production * 100], ['applied', -k.production * 100]])
    // Fortfarande bara ett ärende om det saknade priset, också efter att månaden räknats om med villkor.
    expect(await rows(`select count(*)::int n from customer_operation_tasks where company_id=$1 and task_type='production_compensation_review'`, [c.id])).toEqual([{ n: 1 }])

    const provider = providerOf(c), scope = { companyId: c.id, billingMonth: NOVEMBER, provider, environment: 'production' as const }
    const intent = { companyId: c.id, billingMonth: NOVEMBER, actorUserId: c.actor, exportIntentId: randomUUID(), exportIntentScope: { provider, environment: 'production', selection: await previewInvoiceFileSelection(scope) } } as Parameters<typeof createInvoiceFile>[0]
    const made = await createInvoiceFile(intent), again = await createInvoiceFile(intent)
    expect([made.replayed, made.rowCount, again.replayed, again.fileId]).toEqual([false, 1, true, made.fileId])
    const csv = await fileText(made.fileId, 'csv'), [head, ...lines] = csv.trim().split('\r\n').map(line => line.split(';'))
    const cell = (name: string) => lines[0][head.indexOf(name)]
    expect(lines).toHaveLength(1)
    expect([cell('Belopp inkl moms'), cell('Produktion'), cell('Produktionsavgift'), cell('Sparat till nästa faktura'), cell('Att betala'), cell('Självfakturanummer')])
      .toEqual([k.electricity, -k.production, 0, 0, k.electricity - k.production].map(String).concat(`P${c.n}-1`))
    for (const format of ['csv', 'json']) expect(await fileText(made.fileId, format)).not.toContain(account(companies.find(x => x !== c)!).point)
    if (provider === 'nordfin') expect(await fileText(made.fileId, 'nordfin_xml')).toContain('F2-0001')
  }
  expect(await rows('select company_id,count(*)::int n from invoice_export_files group by 1 order by 1')).toEqual(companies.map(c => ({ company_id: c.id, n: 1 })))
}, 600_000)

it('december: avdraget täcker hela fakturan, resten sparas, och en nollfaktura når kunden men aldrig partnern', async () => {
  vi.setSystemTime(new Date('2027-01-05T10:00:00+01:00'))
  for (const c of companies) {
    await month(c, '2026-12')
    const k = kronor(c), [, december] = await invoices(c)
    expect((await invoices(c)).map(i => i.month)).toEqual([11, 12])
    expect(await rows(`select i.customer_id, u.customer_id as billed, u.total_kwh::float8 kwh, i.total_kwh::float8 invoiced,
      (u.payload->>'billing_period_start_instant')::timestamptz='2026-12-01 00:00+01'::timestamptz as starts,
      (u.payload->>'billing_period_end_instant')::timestamptz='2026-12-04 00:00+01'::timestamptz as ends,
      l->>'componentCode' code, (l->>'amountIncVat')::float8 total
      from customer_invoices i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id,
      jsonb_array_elements(i.calculation_snapshot->'pricing_lines') l where i.company_id=$1 and i.id=$2`,
    [c.id, december.id])).toEqual([{ customer_id: account(c).customer, billed: account(c).customer, kwh: 72 * c.n, invoiced: 72 * c.n, starts: true, ends: true, code: 'base_price', total: k.december }])
    expect((await offsets(c))[1]).toEqual({ electricity: k.december * 100, production: k.fed * 100, applied: k.december * 100, saved: 10800, pay: 0 })
    expect((await ledger(c)).slice(2)).toEqual([['credited', k.fed * 100], ['applied', -k.december * 100]])
    expect(await rows(`select number,(document->>'totalOre')::int ore,document->'buyer'->>'name' buyer from gridex_production_settings.self_billing_documents where company_id=$1 order by issued_on, number`, [c.id]))
      .toEqual([[1, k.production], [2, k.fed]].map(([number, sek]) => ({ number: `P${c.n}-${number}`, ore: sek * 100, buyer: `Exempel El ${c.n} AB` })))
    const letters = await rows<{ to_email: string; subject: string; status: string; html_body: string }>('select to_email,subject,status,html_body from tenant_email_outbox where company_id=$1', [c.id])
    const waiting = await previewInvoiceFileSelection({ companyId: c.id, billingMonth: '2026-12', provider: providerOf(c), environment: 'production' })
    if (c.n === 2) {
      // Partnern får aldrig nollfakturan. Bolaget lägger brevet i sin egen kö.
      expect(december).toMatchObject({ status: 'paid', number: 'F2-0002', total: k.december, pay: 0, due: false })
      expect(waiting).toEqual([])
      expect(letters.map(({ subject, status }) => ({ subject, status }))).toEqual([{ subject: 'Faktura F2-0002 från Exempel El 2 AB, inget att betala', status: 'queued' }])
      expect(letters[0].to_email).toBe(`${account(c).point}@example.invalid`)
      expect(letters[0].html_body).toContain('inget att betala')
    } else {
      // Bolagets egen fil innehåller även nollfakturan, med underlaget.
      expect(december).toMatchObject({ status: 'draft', total: k.december, pay: 0, due: false })
      expect(waiting).toHaveLength(1)
      expect(letters).toEqual([])
      const intent = { companyId: c.id, billingMonth: '2026-12', actorUserId: c.actor, exportIntentId: randomUUID(),
        exportIntentScope: { provider: providerOf(c), environment: 'production', selection: waiting } } as Parameters<typeof createInvoiceFile>[0]
      const made = await createInvoiceFile(intent)
      expect(made).toMatchObject({ replayed: false, rowCount: 1 })
      expect(await createInvoiceFile(intent)).toMatchObject({ replayed: true, fileId: made.fileId })
      const csv = await fileText(made.fileId, 'csv')
      const [head, ...lines] = csv.trim().split('\r\n').map(line => line.split(';'))
      expect(lines).toHaveLength(1)
      expect(['Förbrukning kWh', 'Belopp inkl moms', 'Produktion', 'Sparat till nästa faktura', 'Att betala', 'Självfakturanummer']
        .map(name => lines[0][head.indexOf(name)])).toEqual(['216', '432', '-540', '108', '0', 'P3-2'])
      expect(csv).not.toContain(account(companies[0]).point)
      expect(await fileText(made.fileId, 'json')).not.toContain(account(companies[0]).point)
    }
  }
}, 600_000)

const command = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await supabaseService.rpc(name as never, args as never)
  if (error) throw error
  return data as Record<string, unknown>
}
it('kredit och slutavräkning: avdraget går tillbaka till saldot och betalas ut en gång per bolag', async () => {
  const [credited, other] = companies, [november] = await invoices(credited), untouched = await companyRows(other)
  // Partnerns kvittens på en lämnad fil är en yttre uppgift: fakturan är skickad. Raderna skrevs när fakturan godkändes.
  await stack.db().exec(`set session_replication_role=replica;
    update customer_invoices set status='sent',issued_at='2026-12-10' where company_id='${credited.id}' and id='${november.id}';
    set session_replication_role=origin`)
  expect(await rows('select sum(amount_inc_vat)::float8 total from customer_invoice_lines where company_id=$1 and invoice_id=$2', [credited.id, november.id])).toEqual([{ total: 294 }])
  const credit = (c: Company) => command('gridex_issue_single_invoice_credit_v1', { p_company_id: c.id, p_original_invoice_id: november.id, p_actor_user_id: c.actor, p_idempotency_key: 'kedjan:november', p_reason: 'Internt skäl för kredit', p_lines: null })
  await expect(credit(other)).rejects.toMatchObject({ message: 'single_invoice_credit_original_missing' })
  const before = await ledger(credited)
  await credit(credited)
  await credit(credited)
  expect(await rows('select count(*)::int n,sum(amount_inc_vat)::float8 total from gridex_invoice_groups.single_credit_notes where company_id=$1', [credited.id])).toEqual([{ n: 1, total: -294 }])
  expect((await invoices(credited))[0].status).toBe('credited')
  expect(await ledger(credited)).toEqual([...before, ['correction', 3600]])
  expect(changed(untouched, await companyRows(other)).filter(row => !/^public\.ediel_rule_/.test(row))).toEqual([])

  // Inget betalas ut medan slutfakturan är öppen.
  expect(await runProductionFinalPayouts()).toMatchObject({ failed: 0, created: 0 })
  const { updateOperationTaskStatusFromAdminAction } = await import('@/app/admin/operations/actions')
  for (const c of companies) {
    await stack.signIn(c.actor, c.id)
    const tasks = await rows<{ id: string }>(`select id from customer_operation_tasks where company_id=$1 and customer_id=$2
      and task_type='final_invoice_pending' and status='open' order by id`, [c.id, account(c).customer])
    expect(tasks).toHaveLength(2)
    for (const { id } of tasks) {
      const decision = new FormData()
      decision.set('task_id', id)
      decision.set('status', 'done')
      await updateOperationTaskStatusFromAdminAction(decision)
      expect(await rows('select status,updated_by,resolved_at is not null resolved from customer_operation_tasks where id=$1 and company_id=$2', [id, c.id]))
        .toEqual([{ status: 'done', updated_by: c.actor, resolved: true }])
    }
  }
  expect(await runProductionFinalPayouts()).toMatchObject({ failed: 0, created: 2 })
  expect(await runProductionFinalPayouts()).toMatchObject({ failed: 0, created: 0 })
  const payouts = await rows<{ id: string; company_id: string; ore: number }>('select id,company_id,amount_ore::int ore from gridex_production_settings.production_payouts order by company_id')
  expect(payouts.map(({ company_id, ore }) => ({ company_id, ore }))).toEqual([{ company_id: credited.id, ore: 14400 }, { company_id: other.id, ore: 10800 }])
  for (const [index, payout] of payouts.entries()) {
    const own = companies[index], foreign = companies[1 - index]
    const approve = (c: Company) => command('ediel_approve_production_payout_v1', { p_company_id: c.id, p_actor_user_id: c.actor, p_payout_id: payout.id, p_account_last_digits: '1234' })
    const complete = (c: Company) => command('ediel_complete_production_payout_v1', { p_company_id: c.id, p_actor_user_id: c.actor, p_payout_id: payout.id, p_outcome: 'confirmed', p_reference: 'Verifikat A1' })
    await expect(approve(foreign)).rejects.toMatchObject({ message: 'production_payout_not_found' })
    await approve(own)
    await approve(own).catch(error => expect(error).toMatchObject({ code: '55000' }))
    await expect(complete(foreign)).rejects.toMatchObject({ message: 'production_payout_not_found' })
    expect(await complete(own)).toMatchObject({ status: 'confirmed', replayed: false })
    expect(await complete(own)).toMatchObject({ status: 'confirmed', replayed: true })
    const book = await ledger(own)
    expect(book.filter(([kind]) => String(kind).startsWith('payout_'))).toEqual([['payout_approved', -payout.ore], ['payout_confirmed', 0]])
    expect(book.reduce((sum, [, ore]) => sum + Number(ore), 0)).toBe(0)
  }
  expect(await runProductionFinalPayouts()).toMatchObject({ failed: 0, created: 0 })
}, 600_000)
