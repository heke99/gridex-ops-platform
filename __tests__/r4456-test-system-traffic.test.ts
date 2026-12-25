// r4456: NY.68, NY.34, IN.02
// Testsystemet 91100 på den delade adressen i produktion. Dess meddelanden besvaras men blir aldrig en affär, och bara svaren
// går dit. Riktig mottagning, motor, kvittensmotor och databas. Inget sänds och alla uppgifter är påhittade.
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { A, ACTOR, ADDRESS, AGENT, B, file, ID_A, ID_B, id, OPERATOR, prepareSharedAddress, prodat, SENDER, sharedAddress, SMTP_ENV } from './helpers/sharedAddressStack'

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
import { assertNoTgtLeakageInProductionMessage } from '@/lib/ediel/core/productionGuards'
import { isFromTestSystem } from '@/lib/ediel/core/testSystem'
import { assertNoConfiguredPortalRecipient } from '@/lib/ediel/transport/productionRecipient'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { openTestSystemReplyRoutes } from '@/lib/ediel/replyRoutes'

const s = sharedAddress(stack, inbox, request => POST(request as NextRequest))

const PORTAL = '91100', PORTAL_MAIL = '91100@ediel.se', REAL_MAIL = 'nat@motpart.example'
/** Samma fil, sänd av testsystemet. */
const fromPortal = (raw: string) => raw.replaceAll(SENDER, PORTAL).replace('91100:ZZ', '91100:ZZ:PRODAT')
const open = (companyId: string, actorUserId = OPERATOR) => openTestSystemReplyRoutes({ companyId, actorUserId })
const e66 = (reference: string, receiver: string) => { const body = [`UNH+1+UTILTS:D:02B:UN:E5SE5A`, `BGM+E66::260+DOK${reference}+9+AB`, 'DTM+137:202612220800:203', 'DTM+735:?+0100:406', 'MKS+23+E02::260',
  'NAD+MS+91100::260', `NAD+MR+${receiver}::260`, 'NAD+DDQ', `IDE+24+SERIE${reference}`, 'LOC+172+735999100000000014::9', 'LOC+239+TES::SVK', 'PIA+5+8716867000030::9', 'DTM+324:202612010000202612020000:Z13', 'DTM+597:202612020000:203', 'STS+7++E88::260', 'MEA+AAZ++KWH', 'SEQ++1', 'DTM+597:202612010000:203', 'QTY+220:10']
  return `UNA:+.? 'UNB+UNOC:3+91100:ZZ+${ADDRESS}:ZZ+261222:0800+${reference}++23-DDQ-E66-S'${body.join("'")}'UNT+${body.length + 1}+1'UNZ+1+${reference}'` }

const outbound = () => s.rows<EdielMessageRow>(`select * from ediel_messages where direction = 'outbound' order by created_at, id`)
const BUSINESS = ['customers', 'customer_sites', 'metering_points', 'metering_values', 'supplier_switch_requests', 'customer_contracts', 'outbound_requests']
const business = async () => Object.fromEntries(await Promise.all(BUSINESS.map(async table => [table, (await s.rows<{ n: number }>(`select count(*)::int n from ${table}`))[0].n])))
const portalRoutes = (company: string) => s.rows<{ family: string; live: boolean; sender: string; sub: string | null; mail: string }>(`select p.metadata->>'replyFamily' family,p.is_enabled and p.production_mode='live' live,p.sender_ediel_id sender,p.receiver_subaddress sub,r.target_email mail
  from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id where p.company_id=$1 and p.receiver_ediel_id='91100' order by 1`, [company])

beforeAll(async () => {
  for (const [key, value] of Object.entries(SMTP_ENV)) vi.stubEnv(key, value)
  await stack.start(prepareSharedAddress)
  await s.seed(`insert into ediel_message_profiles(rule_pack_id,message_code,direction,business_process,profile_key,profile,is_enabled)
      select id,'E66','inbound','metering_values','UTILTS:E66:'||guide_version||':r'||guide_revision,jsonb_build_object('family','UTILTS','messageCode','E66','guideVersion',guide_version,'guideRevision',guide_revision,'senderRole','grid_owner','receiverRole','supplier','canonicalDirection','inbound','source','canonical-db-rule-pack'),true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4';
    insert into ediel_runtime_capabilities(rule_pack_id,message_code,direction,parser_ready,validator_ready,ack_ready,state_machine_ready)
      select id,'E66','inbound',true,true,true,true from ediel_rule_packs where family='UTILTS' and guide_version='E5SE5A' and guide_revision='4'`)
  await s.seed(`insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing;
    insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body','facts','fixture') on conflict do nothing;
    insert into platform_market_actors(id,name,status) values ('${id(900)}','Påhittat nät','active');
    insert into platform_actor_routes(actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address)
      values ('${id(900)}','production','PRODAT','active',true,true,'smtp','${REAL_MAIL}')`)
}, 600_000)
afterAll(async () => { expect(delivery).not.toHaveBeenCalled(); vi.unstubAllEnvs(); await stack.stop() })
beforeEach(async () => { await s.clear() }, 60_000)

describe('svarsrutterna till testsystemet', () => {
  it('saknas från början: originalet sparas, handläggaren får veta och inget svar går någon annanstans', async () => {
    s.deliver(fromPortal(file([prodat('1', ID_A)])))
    await s.runJob()
    expect((await s.inbound()).map(row => row.company_id)).toEqual([A])
    expect(await outbound()).toEqual([])
    const tasks = await s.rows(`select company_id,status,title from customer_operation_tasks where metadata->>'source' = 'ediel_reply_route'`)
    expect(tasks).toEqual([{ company_id: A, status: 'open', title: 'Kvittens kan inte sändas: rutt saknas till 91100' }])
  }, 180_000)
  it('öppnas av en plattformsadministratör för ett bolag i taget, en gång', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await open(A, id(12))).problems).toHaveLength(1)
    expect(await portalRoutes(A)).toEqual([])
    vi.restoreAllMocks()
    const first = await open(A)
    expect(first).toMatchObject({ problems: [] }); expect(first.opened).toHaveLength(2)
    expect(await portalRoutes(A)).toEqual([
      { family: 'PRODAT', live: true, sender: ADDRESS, sub: 'PRODAT', mail: PORTAL_MAIL }, { family: 'UTILTS', live: true, sender: ADDRESS, sub: null, mail: PORTAL_MAIL }])
    expect(await portalRoutes(B)).toEqual([])
    expect(await open(A)).toEqual({ opened: [], problems: [] })
    expect(await portalRoutes(A)).toHaveLength(2)
    expect((await open(B)).opened).toHaveLength(2); expect((await open(AGENT)).opened).toHaveLength(2)
  }, 120_000)
  it('öppnas igen när en är stängd, men aldrig bredvid en annan öppen rutt', async () => {
    await s.seed(`update ediel_route_profiles set is_enabled = false where company_id = '${A}' and receiver_ediel_id = '91100' and metadata->>'replyFamily' = 'UTILTS'`)
    expect((await open(A)).opened).toHaveLength(1)
    await s.seed(`update ediel_route_profiles set is_enabled = false where company_id = '${A}' and receiver_ediel_id = '91100' and metadata->>'replyFamily' = 'UTILTS';
      update ediel_route_profiles set receiver_ediel_id = '91100' where id = '${id(151)}'`)
    const held = await open(A)
    expect(held.opened).toEqual([]); expect(held.problems).toHaveLength(1)
    await s.seed(`update ediel_route_profiles set receiver_ediel_id = '${SENDER}' where id = '${id(151)}'`)
    expect((await open(A)).opened).toHaveLength(1)
  }, 120_000)
  it('kan bara nås av tjänsten', async () => {
    const { rows } = await stack.db().query<{ role: string; allowed: boolean }>(`select role, has_function_privilege(role, 'public.ediel_open_test_system_reply_routes_v1(uuid,uuid,text,text,integer)', 'execute') allowed from unnest(array['anon','authenticated','service_role']) role`)
    expect(rows.filter(row => row.allowed).map(row => row.role)).toEqual(['service_role'])
  })
})

describe('ett meddelande från testsystemet i produktion', () => {
  it('besvaras av rätt bolag och ändrar ingen affär, också vid omkörning', async () => {
    const before = await business()
    s.deliver(fromPortal(file([prodat('1', ID_A)], 'PROV1')))
    s.deliver(fromPortal(file([prodat('2', ID_A), prodat('3', ID_B)], 'PROV2')))
    s.deliver(e66('PROV3', ID_B))
    await s.runJob()
    const answers = await outbound(), summary = (rows: EdielMessageRow[]) => rows.map(row => `${row.company_id} ${row.message_family} ${row.ack_outcome}`).sort()
    expect(summary(answers)).toEqual([`${A} CONTRL positive`, `${AGENT} CONTRL positive`, `${B} CONTRL positive`, `${A} APERAK negative`, `${A} APERAK negative`, `${B} APERAK negative`].sort())
    for (const answer of answers) {
      expect(answer).toMatchObject({ receiver_ediel_id: PORTAL, receiver_email: PORTAL_MAIL, environment: 'production' })
      expect(answer.raw_payload).toContain(answer.application_reference === '23-DDQ-PRODAT' ? `UNB+UNOC:3+${ADDRESS}:ZZ+91100:ZZ:PRODAT+` : `UNB+UNOC:3+${ADDRESS}:ZZ+91100:ZZ+`)
      expect(() => assertNoTgtLeakageInProductionMessage(answer)).not.toThrow()
      await assertNoConfiguredPortalRecipient(answer)
    }
    expect((await s.rows('select id from ediel_outbox')).length).toBe(answers.length)
    const gates = await s.rows<{ gate: string }>(`select validation_report#>>'{inboundEnvironmentGate,reason}' gate from ediel_messages where direction = 'inbound' and company_id is not null`)
    expect(gates.map(row => row.gate)).toEqual(Array(4).fill('test_system_store_and_acknowledge_only'))
    expect(await business()).toEqual(before)
    const { rows: [{ jobs }] } = await stack.db().query<{ jobs: number }>(`select count(*)::int jobs from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname like '%e66%' and c.relkind = 'r' and (xpath('/row/n/text()', query_to_xml(format('select count(*) n from public.%I', c.relname), false, true, '')))[1]::text::int > 0`)
    expect(jobs).toBe(0)

    await s.seed(`update inbound_processing_jobs set status = 'queued', locked_at = null, locked_by = null`)
    await Promise.all([s.runJob(), s.runJob()])
    expect(summary(await outbound())).toEqual(summary(answers))
  }, 240_000)

  it('kan inte sänka eller godkänna ett riktigt meddelande med en kvittens', async () => {
    const sent = `UNA:+.? 'UNB+UNOC:3+${ADDRESS}:ZZ+${SENDER}:ZZ+261222:0700+RIKTIG1++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+AFFAR1+9+AB'UNT+3+1'UNZ+1+RIKTIG1'`
    await s.seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,external_reference,raw_payload,status,message_sent_at)
      values ('${id(800)}','${A}','production','outbound','edifact','PRODAT','Z03','23-DDQ-PRODAT','${ADDRESS}','${SENDER}','RIKTIG1','AFFAR1',$q$${sent}$q$,'sent',now())`)
    const [before] = await s.rows(`select to_jsonb(m) m from ediel_messages m where id = '${id(800)}'`)
    const envelope = (reference: string, unh: string, body: string[]) => `UNA:+.? 'UNB+UNOC:3+91100:ZZ:PRODAT+${ADDRESS}:ZZ+261222:0900+${reference}++23-DDQ-PRODAT'UNH+1+${unh}'${body.map(segment => `${segment}'`).join('')}UNT+${body.length + 2}+1'UNZ+1+${reference}'`
    s.deliver(envelope('KV1', 'CONTRL:2:2:UN:EDIEL2', [`UCI+RIKTIG1+${ADDRESS}:ZZ+${SENDER}:ZZ+4`]))
    s.deliver(envelope('KV2', 'APERAK:D:96A:UN:E2SE6A', ['BGM+++34', 'DTM+137:202612220900:203', 'RFF+ACW:AFFAR1', `NAD+FR+91100:160:SVK+++++++SE`, `NAD+DO+${ID_A}:160:SVK+++++++SE`, 'ERC+42::260', 'FTX+AAO++306::260+Prov']))
    await s.runJob()
    expect(await s.rows(`select to_jsonb(m) m from ediel_messages m where id = '${id(800)}'`)).toEqual([before])
  }, 180_000)
})

describe('spärrarna före utskick', () => {
  const business03 = { id: id(801), company_id: A, environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', sender_ediel_id: ADDRESS, receiver_ediel_id: PORTAL, receiver_email: PORTAL_MAIL, application_reference: '23-DDQ-PRODAT',
    related_message_id: null, raw_payload: `UNB+UNOC:3+${ADDRESS}:ZZ+91100:ZZ:PRODAT+261222:0800+X1++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+D+9'UNT+3+1'UNZ+1+X1'` } as unknown as EdielMessageRow
  it('släpper aldrig en affär eller ett obundet svar till testsystemet', async () => {
    s.deliver(fromPortal(file([prodat('1', ID_A)], 'PROV1'))); s.deliver(file([prodat('2', ID_A)], 'RIKTIG'))
    await s.runJob()
    const reply = (await outbound()).find(row => row.message_family === 'CONTRL' && row.receiver_ediel_id === PORTAL)!
    const real = (await s.inbound()).find(row => !isFromTestSystem(row.raw_payload))!
    expect(() => assertNoTgtLeakageInProductionMessage(business03)).toThrow('ediel_portal_email_in_production')
    expect(() => assertNoTgtLeakageInProductionMessage({ ...business03, related_message_id: reply.related_message_id })).toThrow()
    expect(() => assertNoTgtLeakageInProductionMessage({ ...reply, related_message_id: null })).toThrow()
    // Rätt part men fel adress, och tvärtom.
    expect(() => assertNoTgtLeakageInProductionMessage({ ...reply, receiver_email: REAL_MAIL })).toThrow()
    expect(() => assertNoTgtLeakageInProductionMessage({ ...reply, receiver_ediel_id: SENDER })).toThrow()
    await expect(assertNoConfiguredPortalRecipient({ ...reply, related_message_id: real.id })).rejects.toThrow('ediel_test_system_reply_original_required')
    await expect(assertNoConfiguredPortalRecipient({ ...reply, company_id: B })).rejects.toThrow('ediel_test_system_reply_original_required')
    const toReal = (await outbound()).filter(row => row.related_message_id === real.id)
    expect(toReal.length).toBeGreaterThan(0); expect(toReal.every(row => row.receiver_ediel_id === SENDER)).toBe(true)
  }, 180_000)
  it('släpper aldrig testtrafik till en motparts riktiga adress', async () => {
    await s.seed(`insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,related_message_id,raw_payload,status) values
      ('${id(810)}','${A}','test','outbound','edifact','PRODAT','Z03',null,'x','draft'),('${id(811)}','${A}','test','inbound','edifact','PRODAT','Z04',null,'x','received'),
      ('${id(812)}','${A}','test','outbound','edifact','CONTRL','CONTRL','${id(811)}','x','draft'),('${id(814)}','${A}','production','outbound','edifact','PRODAT','Z03',null,'x','draft'),('${id(813)}','${A}','test','outbound','edifact','CONTRL','CONTRL',null,'x','draft')`)
    const attempt = (table: string, message: string, to: string, environment = 'test') => stack.db().transaction(async tx => {
      await tx.exec(`do $$ declare t record; begin for t in select tgname from pg_trigger where tgrelid='${table}'::regclass and not tgisinternal and tgname<>'ediel_refuse_test_to_real_party' loop execute format('alter table ${table} disable trigger %I',t.tgname); end loop; end $$;
        do $$ declare c record; begin for c in select conname from pg_constraint where conrelid='${table}'::regclass and contype='f' loop execute format('alter table ${table} drop constraint %I',c.conname); end loop; end $$`)
      await tx.query(`insert into ${table}(id,message_id,company_id,environment,actor_user_id,owner,binding) values (gen_random_uuid(),$1,$2,$3,$4,'{"kind":"direct"}',$5)`, [message, A, environment, ACTOR, JSON.stringify({ to })])
      await tx.rollback()
    })
    for (const table of ['gridex_ediel_transport.attempts', 'gridex_outbound_dispatch.attempts']) {
      for (const [message, to] of [[id(810), 'NAT@Motpart.example'], [id(813), REAL_MAIL], [id(810), `91100@ediel.se, ${REAL_MAIL}`]]) await expect(attempt(table, message, to)).rejects.toThrow('ediel_production_recipient_in_test')
      for (const [message, to] of [[id(810), 'prov@motpart.example'], [id(810), PORTAL_MAIL], [id(812), REAL_MAIL]]) await attempt(table, message, to)
      await attempt(table, id(814), REAL_MAIL, 'production')
    }
  })
  it('sparar aldrig ett mätvärde med testsystemets original', async () => {
    s.deliver(e66('PROV9', ID_B)); s.deliver(e66('RIKTIG9', ID_B).replaceAll('91100', SENDER))
    await s.runJob()
    const rows = await s.inbound(), portal = rows.find(row => isFromTestSystem(row.raw_payload))!, real = rows.find(row => !isFromTestSystem(row.raw_payload))!
    const save = (source: string, column: string) => stack.db().transaction(async tx => {
      await tx.exec(`do $$ declare t record; begin for t in select tgname from pg_trigger where tgrelid='metering_values'::regclass and not tgisinternal and tgname<>'ediel_refuse_test_system_metering' loop execute format('alter table metering_values disable trigger %I',t.tgname); end loop; end $$;
        do $$ declare c record; begin for c in select conname from pg_constraint where conrelid='metering_values'::regclass and contype='f' loop execute format('alter table metering_values drop constraint %I',c.conname); end loop; end $$`)
      await tx.query(`insert into metering_values(company_id,metering_point_id,read_at,status,${column}) values ($1,$2,now(),'quarantined',$3)`, [B, id(950), source])
      await tx.rollback()
    })
    for (const column of ['source_ediel_message_id', 'source_message_id', 'utilts_message_id']) {
      await expect(save(portal.id, column)).rejects.toThrow('ediel_test_system_metering_value_forbidden')
      await save(real.id, column)
    }
  }, 180_000)

  it('läser inte om en vanlig månadsfil för varje värde bara för att en tidsstämpel innehåller 91100', async () => {
    const real = e66('RIKTIG10', ID_B).replaceAll('91100', SENDER).replace('202612010000202612020000:Z13', '202612091100202612091200:Z13')
    expect(real).toContain('91100')
    await stack.db().transaction(async tx => {
      // Tolkningen byts mot en som alltid svarar testsystemet. Svaret visar därför om filen tolkades.
      await tx.exec(`create or replace function gridex_utilts_binding.wire_tokens_v1(p_raw text) returns jsonb language sql immutable as $$ select '[{"tag":"UNB","elements":[[],[],["91100"]]}]'::jsonb $$`)
      const read = async (raw: string) => (await tx.query<{ hit: boolean }>('select gridex_ediel_technical_ack.from_test_system_v1($1) hit', [raw])).rows[0].hit
      expect(await read(real)).toBe(false)
      for (const raw of [e66('PROV10', ID_B), "NAD+FR+91109::260'", "NAD+MS+ 91100 ::260'"]) expect(await read(raw)).toBe(true)
      await tx.rollback()
    })
  }, 180_000)
})
