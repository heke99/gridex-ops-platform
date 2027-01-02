// r4456: TR.07, TR.08, TR.09, TR.10, TR.11, T-13, T-15, WD-03, NY.54, V55-BESLUT-UTILTS-SMIME
// Sändningsvägar för kvittenser i produktion: skapas ur registret, öppnas av knappen och väljs av de riktiga svarsvägarna, mot hela databasschemat.
// Ingenting sänds. Alla id och adresser är påhittade.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown, delivery: vi.fn(async () => { throw new Error('external_delivery_forbidden') }) }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: io.delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => (io.client as { from: (t: string) => unknown }).from(table),
  rpc: (name: string, args: unknown) => (io.client as { rpc: (n: string, a: unknown) => unknown }).rpc(name, args) } }))

import { getEdielRouteRuntimeByCommunicationRouteId } from '@/lib/ediel/config'
import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernelLegacy'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import { findReplyCommunicationRouteId, loadReplyRouteOverview, openCompanyReplyRoutes, replyFamilyOfReference } from '@/lib/ediel/replyRoutes'
import { applyForwardMigration } from './helpers/forwardMigration'
import { evaluateRouteProfileProductionReadiness } from '@/lib/ediel/routeProfileProductionReadiness'
import { approveFully, begin, CLIENT_A, CLIENT_B, GRIDEX, GRIDEX_ACTOR, OUTSIDER, PLATFORM_ADMIN, refusal, rollback, seed, SHARED_ADDRESS, uid } from './helpers/newBusinessGateDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { createQuarantineDatabase, NETWORK, NETWORK_ACTOR, NETWORK_ADDRESS, registerSource } from './helpers/quarantinedUtiltsRoutes'

let db: PGlite
const PRODAT_ADDRESS = 'prodat@motpart.example', REGISTRY_PRODAT = uid(705), GENERIC_ROUTE = uid(771), GENERIC_PROFILE = uid(772)
const ENV = { EDIEL_EMAIL_PROVIDER: 'strato', EMAIL_PROVIDER: 'resend', EDIEL_SMTP_FROM: SHARED_ADDRESS, EDIEL_SMTP_HOST: 'smtp.plattform.test', EDIEL_SMTP_PORT: '465', EDIEL_SMTP_USER: 'x', EDIEL_SMTP_PASS: 'x' }
beforeAll(async () => {
  db = await createQuarantineDatabase()
  await applyForwardMigration(db, '20270120680625_mirror_prodat_reply_subaddress')
  await prepareServiceRole(db); await approveFully(db, [GRIDEX, CLIENT_A, CLIENT_B], 'PRODAT'); await approveFully(db, [CLIENT_B], 'UTILTS')
  await seed(db, `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market)
      values ('${REGISTRY_PRODAT}','${NETWORK_ACTOR}','production','PRODAT','active',true,true,'smtp','${PRODAT_ADDRESS}','${NETWORK}','${NETWORK}','EL');
    insert into communication_routes(id,company_id,route_name,is_active,route_scope,route_type,target_system,environment_type) values ('${GENERIC_ROUTE}','${GRIDEX}','Production EDIEL ACK',true,'ediel_ack','ediel_partner','production_ediel','production');
    insert into ediel_route_profiles(id,company_id,communication_route_id,environment,environment_type,is_active,is_enabled,is_production_ready,sender_ediel_id,tls_required)
      values ('${GENERIC_PROFILE}','${GRIDEX}','${GENERIC_ROUTE}','production','production',true,true,false,'54321',true)`)
  await seed(db, [[GRIDEX, 751, '54321'], [CLIENT_A, 752, '11001'], [CLIENT_B, 753, '11002']].map(([company, n, ediel]) => `insert into ediel_actor_settings(id,company_id,environment,is_active,actor_role,role,ediel_id,actor_ediel_id,actor_name)
      values ('${uid(Number(n))}','${company}','production',true,'electricity_supplier','electricity_supplier','${ediel}','${ediel}','Bolag')`).join(';') +
    `; ${[GRIDEX, CLIENT_A, CLIENT_B].map(company => `insert into tenant_ediel_profiles(company_id,environment,is_enabled,valid_from) values ('${company}','production',true,'2026-01-01')`).join(';')}` +
    // Originalen läggs in utan regelkontrollen, som har egna prov. Källan och ärendet följer ändå med varje rad.
    `; insert into tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values ('${GRIDEX}','production','${GRIDEX_ACTOR}','electricity_supplier','2026-01-01'); insert into gridex_correction_process.epochs(table_name) values ('customer_operation_tasks') on conflict do nothing; alter table ediel_messages enable always trigger ediel_capture_technical_source; alter table ediel_messages enable always trigger ediel_missing_reply_route_case`)
  await registerSource(db)
}, 300_000)
afterAll(() => db?.close())
beforeEach(async () => {
  await begin(db)
  const nested = { ...db, query: db.query.bind(db), transaction: async (run: (tx: unknown) => unknown) => {
    await db.exec('savepoint call; set local role service_role')
    try { const result = await run({ exec: async () => undefined, query: db.query.bind(db) }); await db.exec('reset role; release savepoint call'); return result }
    catch (error) { await db.exec('rollback to savepoint call; reset role'); throw error }
  } } as unknown as PGlite
  io.client = pgliteServiceClient(() => nested)
  for (const [key, value] of Object.entries(ENV)) vi.stubEnv(key, value)
})
afterEach(async () => { await rollback(db); vi.unstubAllEnvs(); expect(io.delivery).not.toHaveBeenCalled() })

type Row = Record<string, unknown> & { id: string; metadata: Record<string, unknown>; target_email: string; is_active: boolean; is_enabled: boolean; route_active: boolean; communication_route_id: string }
const rows = async <T = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const replies = (company: string) => rows(`select p.*,r.target_email,r.is_active route_active,r.route_scope from ediel_route_profiles p join communication_routes r on r.id=p.communication_route_id and r.company_id=p.company_id
  where p.company_id=$1 and p.message_family='EDIEL_ACK' order by p.metadata->>'replyFamily'`, [company])
const open = (companyId: string, more: object = {}) => openCompanyReplyRoutes({ companyId, actorUserId: PLATFORM_ADMIN, deadline: Date.now() + 60_000, ...more })
/** Utan uppdragsbolag är Gridex ensamt om sitt id. Delas id:t av flera bolag hålls den tekniska kvittensen redan i dag. */
const alone = () => seed(db, 'update tenant_counterparty_relations set is_enabled=false')
const live = (company: string) => seed(db, `insert into ediel_production_state(company_id,state) values ('${company}','live') on conflict (company_id) do update set state='live'`)
/** Det skyddade underlaget för ett originals svar, som select_configured_reply_route_v2 läser det. */
const original = async (n: number, company: string | null, input: { family?: string; sender?: string; receiver?: string; application?: string } = {}) => {
  const { family = 'PRODAT', sender = NETWORK, receiver = '54321', application = '23-DDQ-PRODAT' } = input
  const wire = `UNB+UNOC:3+${sender}+${receiver}+261222:1200+I${n}++${application}'UNH+1+${family}:D:97A:UN:E2SE6A'BGM+Z04+DOC${n}+9'UNT+3+1'UNZ+1+I${n}'`
  const mail = uid(n + 1000), hash = `encode(sha256('${wire.replaceAll("'", "''")}'::bytea),'hex')`
  await seed(db, `insert into inbound_email_messages(id,mailbox_id,environment) values ('${mail}','${uid(41)}','production');
    insert into ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload,sender_ediel_id,receiver_ediel_id,application_reference,status,message_received_at,mailbox_message_id)
      values ('${uid(n)}',${company ? `'${company}'` : 'null'},'production','inbound','edifact','${family}','${family === 'PRODAT' ? 'Z04' : 'E66'}','${wire.replaceAll("'", "''")}','${sender}','${receiver}','${application}','received',now(),'${mail}')` + (company ? `;
    insert into gridex_ediel_inbound_receptions.receptions(company_id,source_message_id,inbound_email_message_id,parse_result_id,actor_user_id,environment,canonical_payload_hash,received_payload_hash,received_at,classification,scope,transport_source_snapshot)
      values ('${company}','${uid(n)}','${mail}','${uid(n + 2000)}','${PLATFORM_ADMIN}','production',${hash},${hash},now(),'first_reception','{}',jsonb_build_object('parsePayloadHash',${hash},'originalMailboxEnvironment','production','originalMailboxSmtpAddress','${SHARED_ADDRESS}','mailboxId','${uid(41)}','originalMailboxShared',true))` : ''))
  return { id: uid(n), wire }
}
const select = async (company: string, source: { id: string }) => (await rows<{ v: { receiverEmail: string; routeRuntime: Record<string, unknown>; applicationReference: string } }>(
  `select gridex_ediel_technical_ack.select_configured_reply_route_v2($1,s.evidence,'CONTRL',$2,$3,465) v from gridex_ediel_technical_ack.sources s where s.source_message_id=$4`,
  [company, ENV.EDIEL_SMTP_FROM, ENV.EDIEL_SMTP_HOST, source.id]))[0].v
const context = (companyId: string, applicationReference: string, family: 'APERAK' | 'UTILTS_ERR' = 'APERAK') => resolveCanonicalOutboundContext({ requestType: 'ediel_ack', companyId, environment: 'production',
  receiverEdielId: NETWORK, receiverSubAddress: null, applicationReference, ackProfile: { family, code: family === 'APERAK' ? 'APERAK' : 'ERR' } })

describe('den gemensamma sändningsvägen utan mottagare, adress och referens', () => {
  it('kan inte användas för CONTRL', async () => {
    await alone()
    await expect(select(GRIDEX, await original(801, GRIDEX))).rejects.toThrow('ediel_technical_ack_route_count:0')
  })
  it('kan inte användas av APERAK och UTILTS-ERR', async () => {
    await expect(getEdielRouteRuntimeByCommunicationRouteId(GENERIC_ROUTE, { companyId: GRIDEX, ackProfile: { family: 'APERAK', code: 'APERAK', environment: 'production', applicationReference: '23-DDQ-PRODAT' } })).rejects.toThrow('ediel_ack_route_profile_required')
  })
  it('ändras inte när bolaget får egna sändningsvägar för kvittenser', async () => {
    const before = await rows('select * from ediel_route_profiles where id=$1', [GENERIC_PROFILE]); await open(GRIDEX)
    expect(await rows('select * from ediel_route_profiles where id=$1', [GENERIC_PROFILE])).toEqual(before)
  })
})

describe('knappen', () => {
  it('skapar en rutt per familj ur registret, avstängd, och öppnar den när allt stämmer', async () => {
    await db.query('select public.ediel_prepare_reply_routes_v1($1,$2,$3,$4,465)', [PLATFORM_ADMIN, GRIDEX, SHARED_ADDRESS, 'smtp.plattform.test'])
    for (const row of await replies(GRIDEX)) expect(row).toMatchObject({ is_enabled: false, is_production_ready: false, route_active: false, production_mode: 'disabled' })
    expect(await open(GRIDEX)).toMatchObject({ opened: [expect.any(String), expect.any(String)], closed: [], remaining: 0, problem: null })
    const [prodat, utilts] = await replies(GRIDEX)
    const common = { is_enabled: true, route_active: true, route_scope: 'ediel_ack', is_production_ready: true, production_mode: 'live', tls_required: true, encryption_mode: 'none', transport_security_mode: 'unencrypted', receiver_certificate_id: null,
      application_reference: null, sender_ediel_id: '54321', receiver_ediel_id: NETWORK, receiver_subaddress: null, mailbox: SHARED_ADDRESS }
    expect(prodat).toMatchObject({ ...common, target_email: PRODAT_ADDRESS }); expect(utilts).toMatchObject({ ...common, target_email: NETWORK_ADDRESS })
    expect(await open(GRIDEX)).toEqual({ opened: [], closed: [], remaining: 0, problem: null }); expect(await replies(GRIDEX)).toHaveLength(2)
    expect(await rows('select id from ediel_outbox')).toEqual([])
  })
  it('kräver en plattformsadministratör', async () => {
    expect(await refusal(db, () => db.query('select public.ediel_prepare_reply_routes_v1($1,$2,$3,$4,465)', [OUTSIDER, GRIDEX, SHARED_ADDRESS, 'x']))).toMatchObject({ code: '42501' })
    expect(await refusal(db, () => db.query('select public.ediel_release_reply_route_v1($1,$2,$3,1,$4,$5,465)', [OUTSIDER, GRIDEX, GENERIC_PROFILE, SHARED_ADDRESS, 'x']))).toMatchObject({ code: '42501' })
    expect(await refusal(db, () => db.query('select public.ediel_reply_route_overview_v1($1,$2)', [OUTSIDER, GRIDEX]))).toMatchObject({ code: '42501' })
  })
  it('skapar inget utan godkänt aktörstest, utan verifierad adress eller med två adresser', async () => {
    await seed(db, `update platform_actor_routes set is_verified=false where id='${REGISTRY_PRODAT}'`); expect((await open(GRIDEX)).opened).toHaveLength(1)
    expect((await replies(GRIDEX)).map(row => row.metadata.replyFamily)).toEqual(['UTILTS'])
    await seed(db, `insert into platform_actor_routes(id,actor_id,environment,message_family,status,is_verified,auto_send_allowed,communication_type,communication_address,party_id,interchange_party_id,registry_market)
      values ('${uid(706)}','${NETWORK_ACTOR}','production','UTILTS','active',true,true,'smtp','annan@motpart.example','${NETWORK}','${NETWORK}','EL')`)
    expect(await open(CLIENT_A)).toMatchObject({ opened: [], closed: [] }); expect((await loadReplyRouteOverview(CLIENT_A, PLATFORM_ADMIN)).unclear).toEqual([NETWORK])
    await seed(db, `update companies set is_active=false where id='${CLIENT_B}'; delete from platform_actor_routes where id='${uid(706)}'`)
    expect((await open(CLIENT_B)).opened).toEqual([]); expect(await loadReplyRouteOverview(CLIENT_B, PLATFORM_ADMIN)).toMatchObject({ missing: 1, problems: ['Bolaget är inte aktivt.'] })
  })
  it('skapar ingen rutt dit registret inte tillåter automatisk sändning', async () => {
    await open(GRIDEX); await seed(db, `update platform_actor_routes set auto_send_allowed=false where id='${REGISTRY_PRODAT}'`)
    expect((await open(CLIENT_A)).opened).toHaveLength(1); expect((await loadReplyRouteOverview(CLIENT_A, PLATFORM_ADMIN)).unclear).toEqual([NETWORK])
    expect(await refusal(db, () => context(GRIDEX, '23-DDQ-E66-T'))).toBeNull(); await alone(); await expect(select(GRIDEX, await original(809, GRIDEX))).rejects.toThrow('ediel_technical_ack_route_count:0')
  })
  it('håller en rutt stängd med skäl när något på den är fel', async () => {
    await open(GRIDEX); const [prodat, utilts] = await replies(GRIDEX), shut = 'is_enabled=false'
    const tried = async (sql: string) => { await db.exec('savepoint fel'); await seed(db, sql); const result = await open(GRIDEX); await db.exec('rollback to savepoint fel'); return result.closed.flatMap(row => row.reasons) }
    expect(await tried(`update ediel_route_profiles set ${shut},tls_required=false where id='${prodat.id}'`)).toEqual(['Kvittenser ska sändas med TLS och utan S/MIME.'])
    expect(await tried(`update ediel_route_profiles set ${shut},encryption_mode='smime' where id='${prodat.id}'`)).toEqual(['Kvittenser ska sändas med TLS och utan S/MIME.'])
    expect(await tried(`update ediel_route_profiles set ${shut},application_reference='23-DDQ-PRODAT' where id='${prodat.id}'`)).toEqual(['Sändningsvägen har inställningar som inte gäller för en sändningsväg för kvittenser i produktion.'])
    expect(await tried(`update ediel_route_profiles set ${shut},receiver_email='fel@motpart.example' where id='${prodat.id}'`)).toEqual(['Adressen på sändningsvägen är inte registrets.'])
    expect(await tried(`update ediel_route_profiles set ${shut},receiver_sub_address='X' where id='${utilts.id}'`)).toEqual(['Subadressen på sändningsvägen är fel.'])
    expect(await tried(`update ediel_route_profiles set ${shut} where id='${prodat.id}'; update platform_actor_routes set is_verified=false where id='${REGISTRY_PRODAT}'`)).toEqual(['Motpartens adress är inte verifierad i registret.'])
    expect(await tried(`update ediel_route_profiles set ${shut} where id='${prodat.id}'; update ediel_route_profiles set receiver_ediel_id='${NETWORK}',application_reference='23-DDQ-PRODAT' where id='${GENERIC_PROFILE}'`)).toEqual(['Det finns redan en öppen sändningsväg för kvittenser till motparten.'])
  })
  it('i drift öppnas en rutt med bolagets godkända uppgifter, men en ändrad brevlåda kräver nytt godkännande', async () => {
    await live(GRIDEX); expect((await open(GRIDEX)).opened).toHaveLength(2)
    await seed(db, `update ediel_route_profiles set is_enabled=false where company_id='${GRIDEX}' and message_family='EDIEL_ACK'`); vi.stubEnv('EDIEL_SMTP_FROM', 'ny@plattform.test')
    for (const row of (await open(GRIDEX)).closed) expect(row.reasons).toEqual(['Avsändaren eller brevlådan är ny för bolaget. Bolaget är i drift, så sändningsvägen ska skapas före nästa godkännande.'])
  })
  it('en ny adress i registret stänger sändningsvägen och provas på nytt, och registret ändras inte', async () => {
    await alone(); await open(GRIDEX); await seed(db, `update platform_actor_routes set communication_address='ny@motpart.example' where id='${REGISTRY_PRODAT}'`); await registerSource(db)
    const source = await original(802, GRIDEX); expect(await refusal(db, () => select(GRIDEX, source))).toMatchObject({ message: 'ediel_technical_ack_route_count:0' })
    const registry = await rows('select * from platform_actor_routes order by id'); expect((await open(GRIDEX)).opened).toHaveLength(1)
    expect((await replies(GRIDEX))[0]).toMatchObject({ target_email: 'ny@motpart.example', receiver_email: 'ny@motpart.example', is_enabled: true }); expect(await rows('select * from platform_actor_routes order by id')).toEqual(registry)
  })
  it('utan inställd brevlåda skapas inget, och skälet visas', async () => {
    vi.stubEnv('EDIEL_SMTP_FROM', ''); vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await open(GRIDEX)).toMatchObject({ opened: [], problem: 'Brevlådan för Ediel är inte inställd.' }); expect(await replies(GRIDEX)).toEqual([])
  })
  it('kontrollen för affärsrutter ändrar aldrig en sändningsväg för kvittenser', async () => {
    await open(GRIDEX); const [before] = await replies(GRIDEX)
    expect(await evaluateRouteProfileProductionReadiness({ routeProfileId: before.id, applyFixes: true })).toMatchObject({ ready: true, blockers: [] }); expect((await replies(GRIDEX))[0]).toEqual(before)
  })
})

describe('svaret', () => {
  beforeEach(async () => { await open(GRIDEX); await alone() })
  it('CONTRL på PRODAT går till PRODAT-adressen och på UTILTS till adress för mätvärdenen', async () => {
    expect(await select(GRIDEX, await original(803, GRIDEX))).toMatchObject({ receiverEmail: PRODAT_ADDRESS, applicationReference: '23-DDQ-PRODAT', routeRuntime: { message_family: null } })
    expect(await select(GRIDEX, await original(804, GRIDEX, { family: 'UTILTS', application: '23-DDQ-E66-T' }))).toMatchObject({ receiverEmail: NETWORK_ADDRESS, applicationReference: '23-DDQ-E66-T' })
  })
  it('SIM-17 använder den öppnade PRODAT-rutten och håller svaret när registeradressen ändras', async () => {
    const request = { companyId: GRIDEX, receiverEdielId: NETWORK, applicationReference: '23-DDQ-PRODAT', receiverSubAddress: 'PRODAT' }
    const source = await original(890, GRIDEX, { sender: `${NETWORK}:ZZ:PRODAT` })
    expect(await select(GRIDEX, source)).toMatchObject({ receiverEmail: PRODAT_ADDRESS, receiverSubAddress: 'PRODAT' })
    expect(await findReplyCommunicationRouteId(request)).toBe((await replies(GRIDEX))[0].communication_route_id)
    expect(await findReplyCommunicationRouteId({ ...request, applicationReference: '23-DDQ-E66-T' })).toBeNull()
    await seed(db, `update platform_actor_routes set communication_address='annan@motpart.example' where id='${REGISTRY_PRODAT}'`)
    await expect(select(GRIDEX, source)).rejects.toThrow('ediel_technical_ack_route_count:0')
  })
  it('till en okänd motpart finns ingen rutt', async () => {
    await expect(select(GRIDEX, await original(805, GRIDEX, { sender: '99999' }))).rejects.toThrow('ediel_technical_ack_route_count:0')
  })
  it('APERAK och UTILTS-ERR väljer samma rutter, och utkorgen godtar dem', async () => {
    for (const [reference, family, address, index] of [['23-DDQ-PRODAT', 'APERAK', PRODAT_ADDRESS, 0], ['23-DDQ-E66-T', 'UTILTS_ERR', NETWORK_ADDRESS, 1], ['23-DDQ-S02-S', 'APERAK', NETWORK_ADDRESS, 1]] as const) {
      const row = (await replies(GRIDEX))[index], found = await context(GRIDEX, reference, family)
      expect(found).toMatchObject({ receiverEmail: address, applicationReference: reference, senderEdielId: '54321', receiverEdielId: NETWORK, mailbox: SHARED_ADDRESS, route: { id: row.communication_route_id }, routeRuntime: { route_profile_id: row.id, message_family: null } })
      const message = { id: uid(806), direction: 'outbound', company_id: GRIDEX, environment: 'production', message_standard: 'edifact', message_family: family, message_code: family === 'APERAK' ? 'APERAK' : 'ERR', communication_route_id: row.communication_route_id, route_profile_id: row.id,
        sender_ediel_id: '54321', receiver_ediel_id: NETWORK, receiver_email: address, sender_email: SHARED_ADDRESS, mailbox: SHARED_ADDRESS, application_reference: reference, related_message_id: uid(807), source_operation_id: `ediel_ack:${uid(807)}:${family}:message` }
      expect(await evaluateEdielRouteContract(message as never)).toMatchObject({ ok: true, blocker: null, receiverEmail: address })
      expect(await evaluateEdielRouteContract({ ...message, receiver_email: 'fel@motpart.example' } as never)).toMatchObject({ ok: false })
    }
    await expect(context(GRIDEX, '23-DDQ-OKÄND')).rejects.toThrow()
  })
  it('en stängd rutt väljs inte', async () => {
    await seed(db, `update ediel_route_profiles set is_enabled=false where company_id='${GRIDEX}' and message_family='EDIEL_ACK'`)
    expect(await findReplyCommunicationRouteId({ companyId: GRIDEX, receiverEdielId: NETWORK, applicationReference: '23-DDQ-PRODAT' })).toBeNull()
    await expect(select(GRIDEX, await original(808, GRIDEX))).rejects.toThrow('ediel_technical_ack_route_count:0')
  })
  it('referensen avgör familjen bara när den är känd', () => {
    expect(['23-DDQ-PRODAT', '23-DGI-E66-T', '23-DDQ-S02-S', '23-DDQ-UTILTS', '23-DDQ-X99-S', '', null].map(value => replyFamilyOfReference(value))).toEqual(['PRODAT', 'UTILTS', 'UTILTS', 'UTILTS', null, null, null])
  })
})

describe('två bolag med samma ombud', () => {
  it('bolaget som äger id:t och ett uppdragsbolag svarar från samma id till samma adress, på var sin rutt', async () => {
    await open(GRIDEX); await open(CLIENT_A); const own = await replies(GRIDEX), client = await replies(CLIENT_A)
    for (const [index, address] of [PRODAT_ADDRESS, NETWORK_ADDRESS].entries()) {
      for (const row of [own[index], client[index]]) expect(row).toMatchObject({ sender_ediel_id: '54321', target_email: address, mailbox: SHARED_ADDRESS, is_enabled: true })
      expect(own[index].communication_route_id).not.toBe(client[index].communication_route_id)
    }
    for (const [company, set] of [[GRIDEX, own], [CLIENT_A, client]] as const) expect(await context(company, '23-DDQ-PRODAT')).toMatchObject({ senderEdielId: '54321', route: { id: set[0].communication_route_id, company_id: company } })
  })
  it('i drift skapas ingen rutt med ombudets id om bolaget inte redan hade ett, för det skulle spärra bolaget', async () => {
    await live(CLIENT_A); await live(CLIENT_B); expect(await open(CLIENT_A)).toMatchObject({ opened: [], closed: [], remaining: 0 }); expect(await replies(CLIENT_A)).toEqual([])
    expect((await loadReplyRouteOverview(CLIENT_A, PLATFORM_ADMIN))).toMatchObject({ missing: 2, problems: ['Avsändaren eller brevlådan är ny för bolaget. Bolaget är i drift, så sändningsvägen ska skapas före nästa godkännande.'] })
    await seed(db, `update ediel_production_state set state='paused' where company_id='${CLIENT_A}'`); expect((await open(CLIENT_A)).opened).toHaveLength(2)
    expect((await open(CLIENT_B)).opened).toEqual([])
  })
  it('får var sina rutter med ombudets id som avsändare och når aldrig varandras', async () => {
    await open(CLIENT_A); expect(await replies(CLIENT_B)).toEqual([]); await open(CLIENT_B)
    const [a, b] = [await replies(CLIENT_A), await replies(CLIENT_B)]
    expect([a.length, b.length]).toEqual([2, 2]); expect(new Set([...a, ...b].flatMap(row => [row.id, row.communication_route_id])).size).toBe(8)
    for (const row of [...a, ...b]) expect(row).toMatchObject({ sender_ediel_id: '54321', is_enabled: true })
    const found = async (company: string) => findReplyCommunicationRouteId({ companyId: company, receiverEdielId: NETWORK, applicationReference: '23-DDQ-PRODAT' })
    expect([await found(CLIENT_A), await found(CLIENT_B)]).toEqual([a[0].communication_route_id, b[0].communication_route_id])
    await expect(getEdielRouteRuntimeByCommunicationRouteId(a[0].communication_route_id, { companyId: CLIENT_B, ackProfile: { family: 'APERAK', code: 'APERAK', environment: 'production', applicationReference: '23-DDQ-PRODAT' } })).rejects.toThrow('ediel_ack_route_profile_required')
    expect(await refusal(db, () => db.query('select public.ediel_release_reply_route_v1($1,$2,$3,1,$4,$5,465)', [PLATFORM_ADMIN, CLIENT_B, a[0].id, SHARED_ADDRESS, 'x']))).toMatchObject({ message: 'ediel_reply_route_not_closed' })
    expect((await context(CLIENT_A, '23-DDQ-PRODAT')).senderEdielId).toBe('54321')
  })
})

describe('ett meddelande från en motpart utan sändningsväg för kvittenser', () => {
  const cases = () => rows<Record<string, unknown>>(`select company_id,task_type,status,priority,title,metadata from customer_operation_tasks where metadata->>'source'='ediel_reply_route'`)
  it('ger bolaget i drift ett ärende, ett per motpart och familj', async () => {
    await live(CLIENT_A); await original(811, CLIENT_A)
    expect(await cases()).toEqual([expect.objectContaining({ company_id: CLIENT_A, task_type: 'ediel_response_risk', status: 'open', priority: 'critical', title: `Kvittens kan inte sändas: rutt saknas till ${NETWORK}`, metadata: expect.objectContaining({ edielMessageId: uid(811), counterparty: NETWORK, replyFamily: 'PRODAT' }) })])
    await original(812, CLIENT_A); expect(await cases()).toHaveLength(1)
    await original(813, CLIENT_A, { family: 'UTILTS', application: '23-DDQ-E66-T' }); expect(await cases()).toHaveLength(2)
  })
  it('ger inget ärende när sändningsvägen är öppen, före drift eller för ett annat bolag', async () => {
    await original(814, CLIENT_B); expect(await cases()).toEqual([])
    await open(CLIENT_A); await live(CLIENT_A); await original(815, CLIENT_A); expect(await cases()).toEqual([])
    await live(CLIENT_B); await original(816, CLIENT_B); expect((await cases()).map(row => row.company_id)).toEqual([CLIENT_B])
  })
  it('kommer också när meddelandet kopplas till bolaget i efterhand, och stoppar aldrig mottagningen', async () => {
    await live(GRIDEX); const source = await original(817, null); expect(await cases()).toEqual([])
    await seed(db, `update ediel_messages set company_id='${GRIDEX}' where id='${source.id}'`); expect(await cases()).toHaveLength(1)
    await seed(db, 'alter table customer_operation_tasks add constraint prov check (title is null) not valid'); await original(818, GRIDEX, { sender: '99999' })
    expect(await rows('select id from ediel_messages where id=$1', [uid(818)])).toHaveLength(1)
  })
  it('en påhittad källa får fortfarande inte skapa ärenden utan kund', async () => {
    expect(await refusal(db, () => db.query(`insert into customer_operation_tasks(company_id,task_type,title,metadata) values ($1,'ediel_response_risk','x','{"source":"annan"}')`, [GRIDEX]))).toMatchObject({ code: '23514' })
  })
})
