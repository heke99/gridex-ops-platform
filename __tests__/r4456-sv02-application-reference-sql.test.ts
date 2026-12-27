// r4456: SV.02
// Fel eller tomt fält 311 i en mottagen PRODAT. Riktig mottagning, motor, kvittensmotor och databas med alla
// migreringar i ordning. Appens och databasens bedömning jämförs för varje kod och undertyp. Inget sänds.
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { applyForwardMigration, topLevelStatements } from './helpers/forwardMigration'
import { A, B, AGENT, ADDRESS, ACTOR, SENDER, file, ID_A, ID_B, id, MEMBER_A, MEMBER_B, prepareSharedAddress, prodat, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

const stack = createNativeRestStack()
const inbox = vi.hoisted(() => ({ sources: [] as Array<{ uid: number; source: Buffer }> }))
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/ediel/automationActor', () => ({ resolveConfiguredEdielAutomationActorId: async () => 'a2210000-0000-4000-8000-000000000013' }))
vi.mock('@/lib/inbound-mail/normalSwitchBirthProfile', () => ({ resolveNormalSwitchBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/edielMailboxPoller.part-2', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/inbound-mail/edielMailboxPoller.part-2')>()
  return { ...actual, pollEdielMailbox: async ({ mailbox: box }: Parameters<typeof actual.pollEdielMailbox>[0]) => {
    const stored: string[] = []
    for (const { uid, source } of inbox.sources.splice(0)) stored.push((await actual.storeMailboxFetchMessage({ mailbox: box, message: { uid, internalDate: new Date(Date.now() - 60_000 + uid * 1000), source },
      transport: { accountScope: 'c'.repeat(64), folder: 'INBOX', uidValidity: 1 } })).id)
    return { mailboxId: box.id, mailboxName: box.mailbox_name, companyId: box.company_id, environment: box.environment, outcome: 'complete', fetched: stored.length, stored: stored.length, deduped: 0, errors: [], inboundEmailMessageIds: stored, dedupedInboundEmailMessageIds: [] }
  } }
})

import { POST } from '@/app/api/internal/inbound-mail/cron/route'
import { observeAssignedProdatHeaderNegative } from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import { PRODAT_TRANSACTION_REASON_CODES } from '@/lib/ediel/rulebook/prodatSubtypeRegistry'

const MIGRATION = '20270103220000_prodat_311_expected_application.sql'
const CHANGED = ['classify_v1(text)', 'family_basis_v1(uuid,text,text,timestamptz,timestamptz,jsonb)', 'reply_application_v1(ediel_messages,jsonb)', 'require_fresh_reply_process_v1(ediel_messages,jsonb)', 'source_wire_v1(ediel_messages)', 'source_matches_v1(jsonb,jsonb,ediel_messages)']
const SCHEMA = 'gridex_ediel_header_negative_birth'
let before: unknown[], after: unknown[]
const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))
const one = async <T,>(sql: string, params: unknown[] = []) => (await s.rows<{ value: T }>(`select ${sql} as value`, params))[0].value
const properties = () => Promise.all(CHANGED.map(name => one(`(select to_jsonb(p) - 'prosrc' from pg_proc p where oid = $1::regprocedure)`, [`${SCHEMA}.${name}`])))

beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(async db => {
    await prepareSharedAddress(db, MIGRATION)
    await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs','gridex_ediel_retention.process_class_catalog','gridex_ediel_common_header.source_editions', `${SCHEMA}.guide_extensions`])
    // B är också energitjänsteföretag. A är bara elleverantör. Ombudets mandat för B gäller båda rollerna.
    await db.exec(`set session_replication_role = replica;
      update tenant_counterparty_relations set mandate_roles = '{electricity_supplier,energy_service_company}' where company_id='${B}';
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${B}','production','${id(41)}','energy_service_company',now()-interval '2 days');
      insert into ediel_route_profiles(id,company_id,communication_route_id,environment,is_active,is_enabled,sender_ediel_id,receiver_ediel_id,application_reference,mailbox,smtp_host,smtp_port)
        select '${id(190)}',company_id,communication_route_id,environment,true,true,sender_ediel_id,receiver_ediel_id,'23-DGI-PRODAT',mailbox,smtp_host,smtp_port from ediel_route_profiles where company_id='${B}';
      insert into ediel_message_profiles(rule_pack_id,message_code,transaction_subtype,direction,business_process,profile_key,profile,is_enabled)
        select rule_pack_id,'Z14','V',direction,'metering_permission_current','PRODAT:Z14:V:26.A:r3',profile||'{"messageCode":"Z14","transactionSubtype":"V","receiverRole":"esco","reasonForTransaction":"S17"}',true from ediel_message_profiles where message_code='Z04';
      insert into ediel_runtime_capabilities(rule_pack_id,message_code,transaction_subtype,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
        select rule_pack_id,'Z14','V',direction,true,true,true,true from ediel_runtime_capabilities where message_code='Z04';
      set session_replication_role = origin;
      create schema earlier;`)
    const definition = (await db.query<{ d: string }>(`select pg_get_functiondef('${SCHEMA}.classify_v1(text)'::regprocedure) d`)).rows[0].d
    await db.exec(definition.replace(`${SCHEMA}.classify_v1`, 'earlier.classify_v1'))
    const read = async () => (await db.query<{ p: unknown }>(`select to_jsonb(p) - 'prosrc' p from unnest($1::text[]) with ordinality n(name, i) join pg_proc p on p.oid = n.name::regprocedure order by i`, [CHANGED.map(name => `${SCHEMA}.${name}`)])).rows
    before = await read()
    // Efter nästa schemafångst finns ändringen redan i databasen och ska inte köras igen.
    const { rows: [{ present }] } = await db.query<{ present: boolean }>(`select to_regprocedure('${SCHEMA}.application_process_v1(text,text)') is not null present`)
    if (!present) await db.exec(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8'))
    after = await read()
    await applyForwardMigration(db, '20270120647001_contrl_without_application_reference')
  })
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear(); await s.seed(`delete from ${SCHEMA}.receipts; delete from gridex_ediel_common_header.sources; delete from ediel_manual_review_items`) }, 60_000)

const DDQ = '23-DDQ-PRODAT', DGI = '23-DGI-PRODAT'
/** Ett PRODAT med vald kod, orsak och fält 311. Övriga uppgifter är desamma. */
function wire(receiver: string, code: string, reason: string, application: string, reference = 'FIL1') {
  return file([prodat('1', receiver).replace('BGM+Z04+', `BGM+${code}+`).replace("CCI++Z13'CAV+Z22'", `CCI++Z13'CAV+${reason}'`)], reference).replace(`+${reference}++${DDQ}'`, application ? `+${reference}++${application}'` : `+${reference}'`)
}
type Classified = { fieldCode: string; originalUNB: { applicationReference: string | null }; applicationProcess?: { code: string; subtype: string; receiverRoles: string[]; applicationReferences: string[] } } | null
const classify = (raw: string, schema = SCHEMA) => one<Classified>(`${schema}.classify_v1($1)`, [raw])
/** Samma svar ur appen och databasen, i samma form. */
async function both(raw: string) {
  const sql = await classify(raw), app = observeAssignedProdatHeaderNegative(raw)
  const answer = app?.field === '311' ? { code: app.process.code, subtype: app.process.subtype, role: app.process.receiverRole, expected: app.process.applicationReference, original: app.originalApplicationReference } : null
  const process = sql?.fieldCode === '311' ? sql.applicationProcess! : null
  expect(process && { code: process.code, subtype: process.subtype, role: process.receiverRoles[0], expected: process.applicationReferences[0], original: sql!.originalUNB.applicationReference || null }, raw).toEqual(answer)
  return answer
}

describe('bedömningen av fält 311', () => {
  it('är densamma i app och databas för varje kod, undertyp och värde', async () => {
    const answered: string[] = []
    for (const code of ['Z01', 'Z02', 'Z03', 'Z04', 'Z05', 'Z06', 'Z08', 'Z09', 'Z10', 'Z13', 'Z14', 'Z15', 'Z18', 'Z99']) {
      for (const reason of [...PRODAT_TRANSACTION_REASON_CODES, 'Z99', 's17']) {
        const empty = await both(wire(ID_A, code, reason, ''))
        if (empty) answered.push(`${code}${empty.subtype}:${empty.expected.slice(3, 6)}`)
        for (const value of [DDQ, DGI]) {
          const filled = await both(wire(ID_A, code, reason, value))
          expect(filled, `${code} ${reason} ${value}`).toEqual(empty && empty.expected !== value ? { ...empty, original: value } : null)
        }
      }
    }
    expect(answered.sort()).toEqual(['Z02L', 'Z02LK', 'Z04C', 'Z04D', 'Z04H', 'Z04L', 'Z04LK', 'Z05C', 'Z05H', 'Z05L', 'Z05LK', 'Z06E', 'Z06F', 'Z06G', 'Z10M'].map(key => `${key}:DDQ`)
      .concat(['Z14N', 'Z14V', 'Z14VH', 'Z15C', 'Z15V', 'Z15VH'].map(key => `${key}:DGI`)).sort())
  }, 120_000)

  it('lämnar annan marknad, trasiga original och flera fel till handläggare', async () => {
    const good = wire(ID_A, 'Z04', 'Z22', '')
    expect(await both(good)).toMatchObject({ expected: DDQ, original: null })
    expect(await both(wire(ID_A, 'Z04', 'Z22', 'FEL'))).toMatchObject({ expected: DDQ, original: 'FEL' })
    const count = (raw: string) => raw.replace(/UNT\+\d+/, `UNT+${raw.slice(raw.indexOf('UNH+')).split("'").findIndex(segment => segment.startsWith('UNT+')) + 1}`)
    for (const [name, raw] of Object.entries({
      gas: wire(ID_A, 'Z04', 'Z22', '27-DDQ-PRODAT'), 'för långt': wire(ID_A, 'Z04', 'Z22', '23-DDQ-PRODATXX'), 'två delar': wire(ID_A, 'Z04', 'Z22', '23-DGI-PRODAT:X'), tecken: wire(ID_A, 'Z04', 'Z22', 'A/B'),
      'saknar 202': good.replace('BGM+Z04', 'BGM+'), 'saknar 223': count(good.replace("CCI++Z13'CAV+Z22'", '')), 'saknar 226': count(good.replace(/RFF\+LI:[^']+'/, '')), 'två 226': count(good.replace(/(RFF\+LI:[^']+')/, "$1$1")),
      'fel funktion': good.replace('+9+AB', '+5+AB'), 'utan kvittensbegäran': good.replace('+9+AB', '+9'), 'fel id': good.replace('735999100000000001', '73599910000000000'), 'annan id-typ': good.replace(':::9', ':::XX'),
      'två undertyper': count(good.replace("CAV+Z22'", "CAV+Z22'CAV+Z23'")), 'okänd utgåva': good.replace('E2SE6A', 'E2SE8A'), 'fel antal': good.replace(/UNT\+\d+/, 'UNT+99'),
    })) expect(await both(raw), name).toBeNull()
  }, 60_000)

  it('ändrar inte fält 202, 223 eller Z04H', async () => {
    const base = wire(ID_A, 'Z04', 'Z25', DDQ)
    const count = (raw: string) => raw.replace(/UNT\+(\d+)/, (_, n: string) => `UNT+${Number(n) - 2}`)
    for (const [field, raw] of [['202', base.replace('BGM+Z04', 'BGM+')], ['223', count(base.replace("CCI++Z13'CAV+Z25'", ''))], ['311', wire(ID_A, 'Z04', 'Z25', '')], [undefined, base]] as const) {
      const [now, earlier] = [await classify(raw), await classify(raw, 'earlier')]
      expect(now?.fieldCode).toBe(field)
      for (const row of [now, earlier]) if (row) delete row.applicationProcess
      expect(now).toEqual(earlier)
    }
  })
})

it('behåller ägare, rättigheter och volatilitet, och hjälpfunktionerna kan inte anropas utifrån', async () => {
  expect(after).toEqual(before)
  expect(await properties()).toHaveLength(CHANGED.length)
  for (const role of ['anon', 'authenticated', 'service_role']) for (const name of ['application_process_v1(text,text)', 'application_actor_role_v1(jsonb)'])
    expect(await one<boolean>('has_function_privilege($1,$2,$3)', [role, `${SCHEMA}.${name}`, 'execute'])).toBe(false)
  // En redan ändrad kropp skrivs aldrig över.
  const change = topLevelStatements(readFileSync(`supabase/migrations/${MIGRATION}`, 'utf8')).find(statement => statement.startsWith('DO '))!
  await expect(stack.db().exec(change)).rejects.toThrow('prodat_311_source_changed')
})

const segments = (raw: string, tag: string) => raw.split("'").filter(segment => segment.startsWith(`${tag}+`))
const aperak = async () => (await s.outbound()).filter(row => row.message_family === 'APERAK')
const reviews = () => s.rows<{ company_id: string; issue_type: string; ediel_message_id: string; description: string }>(`select company_id,issue_type,ediel_message_id,description from ediel_manual_review_items where issue_type = 'ediel_prodat_311_unanswered'`)

describe('svaret till avsändaren', () => {
  it.each([
    ['tomt i Z04L', A, ID_A, 'Z04', 'Z22', '', DDQ, '41', 'Application Reference saknas'],
    ['fel i Z04L', A, ID_A, 'Z04', 'Z22', DGI, DDQ, '42', `Felaktigt Application Reference ${DGI}`],
    ['tomt i Z04H', A, ID_A, 'Z04', 'Z25', '', DDQ, '41', 'Application Reference saknas'],
    ['fel i Z04H', A, ID_A, 'Z04', 'Z25', DGI, DDQ, '42', `Felaktigt Application Reference ${DGI}`],
    ['tomt i Z14V', B, ID_B, 'Z14', 'S17', '', DGI, '41', 'Application Reference saknas'],
    ['fel i Z14V', B, ID_B, 'Z14', 'S17', DDQ, DGI, '42', `Felaktigt Application Reference ${DDQ}`],
  ])('%s', async (_name, company, legal, code, reason, original, expected, erc, text) => {
    const raw = wire(legal, code, reason, original)
    s.deliver(raw)
    const job = await s.runJob()
    const [source] = (await s.inbound()).filter(row => row.company_id), answers = await aperak()
    expect(answers.map(row => row.company_id), JSON.stringify([job, await s.blocked(), await s.cases()])).toEqual([company])
    expect(answers[0].related_message_id).toBe(source.id)
    expect(answers[0].ack_outcome).toBe('negative')
    expect(segments(answers[0].raw_payload, 'UNB')[0].split('+')[7]).toBe(expected)
    expect(segments(answers[0].raw_payload, 'BGM')[0].split('+')[3]).toBe('27')
    expect(segments(answers[0].raw_payload, 'ERC')).toEqual([`ERC+${erc}::260`])
    expect(segments(answers[0].raw_payload, 'FTX')).toEqual([`FTX+AAO++311::260+${text}`])
    // Originalet behåller det som stod där.
    expect(await one('(select application_reference from ediel_messages where id = $1)', [source.id])).toBe(original || null)
    expect(source.raw_payload).toBe(raw)
    expect(await reviews()).toEqual([])
    const other = company === A ? MEMBER_B : MEMBER_A
    expect(JSON.parse(await s.visibleTo(other, 'ediel_messages'))).toEqual([])
  }, 180_000)

  it.each([['tomt', ''], ['fel', DDQ]])('ett bolag utan rollen får varken %s Z14V eller svar, och det blir ett ärende', async (_name, original) => {
    s.deliver(wire(ID_A, 'Z14', 'S17', original))
    await s.runJob()
    expect((await s.inbound()).map(row => row.company_id)).toEqual([null])
    expect(await aperak()).toEqual([])
    expect(await s.cases()).toEqual([expect.objectContaining({ company_id: null, status: 'open', issue_type: 'tenant_unresolved' })])
    for (const member of [MEMBER_A, MEMBER_B]) expect(JSON.parse(await s.visibleTo(member, 'ediel_unresolved_items'))).toEqual([])
  }, 180_000)

  it.each([['tomt', ''], ['fel', DDQ]])('upphör rollen under mottagningen blir %s fält 311 ett ärende i bolaget och inget svar', async (_name, original) => {
    const relation = `where company_id = '${A}' and relation_type = 'ediel_transport_agent'`
    await s.seed(`update tenant_counterparty_relations set mandate_roles = '{electricity_supplier,energy_service_company}' ${relation};
      insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${A}','production','${id(40)}','energy_service_company',now()-interval '2 days')`)
    await stack.db().exec(`create function public.prov_roll() returns trigger language plpgsql security definer as $$ begin
        if new.company_id = '${A}' then update tenant_actor_roles set valid_to = now() - interval '1 hour' where company_id = '${A}' and role_code = 'energy_service_company'; end if; return new; end $$;
      create trigger prov_roll after insert or update on inbound_ediel_parse_results for each row execute function public.prov_roll()`)
    try {
      s.deliver(wire(ID_A, 'Z14', 'S17', original))
      const job = await s.runJob()
      const [source] = (await s.inbound()).filter(row => row.company_id)
      expect(source?.company_id, JSON.stringify([job.debug.autoProcessErrors, await s.cases()])).toBe(A)
      expect(await aperak()).toEqual([])
      expect(await reviews()).toEqual([expect.objectContaining({ company_id: A, ediel_message_id: source.id })])
      expect(JSON.parse(await s.visibleTo(MEMBER_B, 'ediel_manual_review_items'))).toEqual([])
    } finally { await stack.db().exec('drop trigger prov_roll on inbound_ediel_parse_results; drop function public.prov_roll()'); await s.seed(`update tenant_counterparty_relations set mandate_roles = '{electricity_supplier}' ${relation}; delete from tenant_actor_roles where company_id = '${A}' and role_code = 'energy_service_company'`) }
  }, 180_000)

  it('rollen prövas igen när svaret skapas', async () => {
    s.deliver(wire(ID_B, 'Z14', 'S17', ''))
    await s.runJob()
    const [source] = (await s.inbound()).filter(row => row.company_id)
    const check = () => s.rows(`select ${SCHEMA}.require_fresh_reply_process_v1(m, ${SCHEMA}.evidence_v1(m)) from ediel_messages m where id = $1`, [source.id])
    await check()
    await s.seed(`update tenant_actor_roles set valid_to = now() - interval '1 second' where company_id = '${B}' and role_code = 'energy_service_company'`)
    try { await expect(check()).rejects.toThrow('assigned_prodat_negative_311_current_process_required') }
    finally { await s.seed(`update tenant_actor_roles set valid_to = null where company_id = '${B}' and role_code = 'energy_service_company'`) }
  }, 180_000)
})

// r4456: 13.2b, SV.02, VA.26, NY.35, AV06, SV.08
it.each([
  [A, ID_A, '', '20261219', '20261229', 'Före 2027', 'saknas'],
  [B, ID_B, DGI, '20270331', '20270401', 'NY.35', 'fel'],
  [AGENT, ADDRESS, '', '20270701', '20270702', 'SV.08', 'saknas'],
  [A, ID_A, DGI, '20270630', '20270701', 'J04', 'fel'],
])('Z04A med fel i 311 ger beslutsstöd i %s för %s, %s och %s', async (company, legal, application, doc, start, rule, problem) => {
  if (company === AGENT) await s.seed(`
    update companies set production_ediel_id='${ADDRESS}', organization_number='5560000001' where id='${company}';
    insert into grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code)
      values ('${id(770)}','${company}','Test','${SENDER}','production',true,'active','TES');
    insert into last_resort_roles(company_id,environment,grid_owner_id,grid_areas,valid_from,source_reference,mode,actor_user_id)
      values ('${company}','production','${id(770)}',array['TES'],'2027-07-01','Prov','never','${ACTOR}');`)
  const raw = wire(legal, 'Z04', 'Z26', application).replace('20261222', doc).replace('20270201', start)
  s.deliver(raw)
  const job = await s.runJob()
  const items = await s.rows<{company_id:string,ediel_message_id:string,description:string,minutes:number}>(
    `select t.company_id,m.id ediel_message_id,t.description,
      extract(epoch from (t.due_at-m.message_received_at))::int/60 minutes from customer_operation_tasks t join ediel_messages m
     on t.company_id=m.company_id and t.metadata->>'lastResortMessageId'=m.id::text`)
  expect(job.debug.autoProcessErrors).toEqual([])
  expect(items, JSON.stringify([job.debug.autoProcessErrors, await s.mails(), await s.blocked()])).toHaveLength(1)
  const [item] = items
  expect(item.company_id).toBe(company)
  expect(item.minutes).toBe(30)
  if (company === AGENT) expect(item.description).toContain('1 av 1')
  const [message] = (await s.inbound()).filter(row => row.company_id === company)
  expect(message.id).toBe(item.ediel_message_id)
  expect(message.raw_payload).toBe(raw)
  for (const word of ['svensk tid', 'elmarknad', 'Z04A', 'Z26', '311', problem, '11111', legal, rule, 'APERAK', 'område']) expect(item.description.toLowerCase()).toContain(word.toLowerCase())
  expect(item.description).not.toMatch(/42\/260|41\/311|42\/311|KUND-|Provnamn/)
  expect(await aperak()).toEqual([])
  expect(await s.visibleTo(company === B ? MEMBER_A : MEMBER_B, 'customer_operation_tasks')).not.toContain(message.id)
}, 120_000)

// r4456: 12.4b, 13.2b, F-037
it('Z04A med fel i 311 och avsändarens land behåller båda uppgifterna och får sin CONTRL', async () => {
  const raw = wire(ID_A, 'Z04', 'Z26', '').split("'").map(part => part.startsWith('NAD+FR+') ? part.replace(/\+SE$/, '+  ') : part).join("'")
  expect(raw).not.toBe(wire(ID_A, 'Z04', 'Z26', ''))
  // Uppgifter från proven före ligger kvar i tabellen.
  const earlier = (await s.rows<{ id: string }>('select id from customer_operation_tasks')).map(task => task.id)
  s.deliver(raw)
  expect((await s.runJob()).debug.autoProcessErrors).toEqual([])
  const [message] = (await s.inbound()).filter(row => row.company_id === A)
  const tasks = await s.rows(`select company_id,task_type,status,description,
    coalesce(metadata->>'lastResortMessageId',metadata->>'edielMessageId') as source,
    metadata->'contrlMissing' as missing,metadata->'openLines' as lines
    from customer_operation_tasks where not (id = any($1::uuid[])) order by task_type`, [earlier])
  const common = { company_id: A, source: message.id, status: 'open' }
  expect(tasks).toMatchObject([
    { ...common, task_type: 'ediel_response_risk', description: expect.stringContaining('avsändarens land (FR)') },
    { ...common, task_type: 'ediel_supply_reception', description: expect.stringContaining('311') },
  ])
  expect(tasks.every(task => (task as { missing: unknown }).missing !== true)).toBe(true)
  // CONTRL följer originalet: samma referens i UCI och samma tomma 0026.
  const answers = await s.contrl()
  expect(answers).toMatchObject([{ company_id: A, ack_outcome: 'positive', related_message_id: message.id }])
  expect(segments(answers[0].raw_payload, 'UCI')).toEqual([`UCI+FIL1+${SENDER}:ZZ+${ADDRESS}:ZZ+1`])
  expect(segments(answers[0].raw_payload, 'UNB')[0].split('+')[7] ?? '').toBe('')
  expect(await aperak()).toEqual([])
}, 120_000)
