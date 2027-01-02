// r4456: NY.68, NY.41, NY.63
// Bolagets sparade läge avgör om ett leverantörsbyte förbereds i test eller produktion. Riktig databas i
// PGlite med produktionens egna spärrar. Vägval, ruttkontroll, utskick och avsikt är de riktiga. Regelpaketet,
// avtalsspärren i databasen och själva meddelandetexten är ersatta och har egna prov. Inget sänds.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { ALIGNMENT, productionForm } from './helpers/r443ProductionForm'
import { loadRetentionCatalogs } from './helpers/registeredSupplyBasisFixture'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, switchReady: vi.fn(), access: vi.fn(), operate: vi.fn(), directory: vi.fn(), fail: '' }))
vi.mock('server-only', () => ({}))
// Isolate the same authority as the existing contract check below. The real
// first-owner RPCs and transport triggers run in first-z03-owner-consent.
const authorization = vi.hoisted(() => ({ gate: vi.fn(), origin: vi.fn() }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({
  requireZ03Automation: authorization.gate, registerZ03Origin: authorization.origin,
}))
// Certifikatkatalogen frågas aldrig över nätet: varje prov bestämmer svaret.
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', async original => ({ ...await original<object>(), fetchReceiverCertificatesFromExpisoft: io.directory }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/lib/supabase/service', () => {
  const client = pgliteServiceClient(() => ({ transaction: inOrder, query: (sql: string, params: unknown[]) => io.db.query(sql, params) }) as unknown as PGlite,
    { fault: ({ kind, target }) => { if (kind === 'select' && target === io.fail) throw Object.assign(Error('läsfel'), { code: '08006' }) } })
  return { supabaseService: { auth: { getUser: async () => ({ data: { user: null } }) }, from: client.from, rpc: async (name: string, args: Record<string, unknown>) =>
    name === 'gridex_assert_supplier_switch_ready' ? io.switchReady(args) : client.rpc(name, args) } }
})
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', async original => ({ ...await original<object>(), resolveCanonicalRulePack: async () => ({
  originalVersion: '26.A:r3', unhAssociationCode: 'E2SE6A', fieldMatrixVersion: '26.A', rulePackId: id(70), messageProfileId: id(71), profileKey: 'PRODAT:Z03:L:26.A:r3' }) }))
// Den riktiga slutkontrollen och kön har egna prov. Här skrivs samma rader, med tabellernas villkor och index.
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: storeOriginal, assertSwitchRenders: async () => undefined }))
// Underlaget för Z03 prövas i r4456-z03-replace-queued. Prövningen av ett köat Z03 körs på riktigt.
vi.mock('@/lib/ediel/production/switchBasisPreflight', async original => ({ ...await original<object>(), assertSwitchBasisAvailable: async (_selection: unknown, options?: { checkOnly?: boolean }) => {
  if (io.fail === 'after_outbound' && options?.checkOnly) throw Error('after_outbound')
} }))
vi.mock('@/lib/ediel/db', async original => ({ ...await original<object>(), linkEdielMessage: vi.fn() }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<object>(), requireAdminActionAccess: io.access }))
// Medlemskap och bolagets drift har egna prov. Här syns vilket bolag som prövas.
vi.mock('@/lib/tenant/scope', async original => ({ ...await original<object>(), assertUserCanOperateCompany: io.operate }))
vi.mock('@/lib/ediel/outbox/drainEdielOutbox', () => ({ drainEdielOutbox: () => { throw Error('inget får sändas') } }))

const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = (n: number, sender: string) => ({ company: id(n + 1), actor: id(n + 2), customer: id(n + 3), site: id(n + 4), point: id(n + 5), contract: id(n + 6), change: id(n + 7),
  owner: { production: id(n + 8), test: id(n + 9) }, route: { production: id(n + 10), test: id(n + 11) }, profile: { production: id(n + 12), test: id(n + 13) }, certificate: id(n + 14), sender })
const A = company(100, '40001'), B = company(200, '40002')
type Company = typeof A
const GRID = '61234', POINT = '735999888000000017', LIVE_START = '2027-03-01'

/** Tabelläsningar i provets transaktion, en i taget. */
let last: Promise<unknown> = Promise.resolve()
function inOrder(work: (tx: PGlite) => Promise<unknown>) {
  const run = last.then(async () => {
    await io.db.exec('savepoint step')
    try { const result = await work(io.db); await io.db.exec('reset role; release savepoint step'); return result } catch (error) { await io.db.exec('rollback to savepoint step; reset role'); throw error }
  })
  last = run.catch(() => undefined)
  return run
}

async function storeOriginal(input: { intentId: string; outboundRequestId: string; actorUserId: string; routeContext: { environment: string; senderEdielId: string; receiverEdielId: string; route: { id: string }; companyId: string }; source: { switchRequest: { id: string; customer_id: string; site_id: string; metering_point_id: string } } }) {
  const existing = (await io.db.query<{ id: string }>('select * from public.ediel_messages where intent_id = $1', [input.intentId])).rows[0]
  if (existing) return { message: existing, queuedFromDraft: false }
  const s = input.source.switchRequest, r = input.routeContext
  await io.db.exec('set local session_replication_role = replica')
  const message = (await io.db.query<{ id: string }>(`insert into public.ediel_messages(company_id, direction, message_family, message_code, environment, status, customer_id, site_id, metering_point_id, switch_request_id,
    outbound_request_id, communication_route_id, intent_id, sender_ediel_id, receiver_ediel_id, raw_payload)
    values ($1, 'outbound', 'PRODAT', 'Z03', $2, 'queued', $3, $4, $5, $6, $7, $8, $9, $10, $11, 'syntetiskt') returning *`,
  [r.companyId, r.environment, s.customer_id, s.site_id, s.metering_point_id, s.id, input.outboundRequestId, r.route.id, input.intentId, r.senderEdielId, r.receiverEdielId])).rows[0]
  await io.db.query(`insert into public.ediel_outbox(company_id, environment, ediel_message_id, intent_id, status, lock_key) values ($1, $2, $3, $4, 'queued', $5)`,
    [r.companyId, r.environment, message.id, input.intentId, `outbound:${input.outboundRequestId}:${message.id}`])
  await io.db.exec('set local session_replication_role = origin')
  if (io.fail === 'after_queue') throw Error('after_queue')
  return { message, queuedFromDraft: true }
}

async function seedCompany(db: PGlite, c: Company) {
  await db.exec(`
    insert into auth.users(id, email, email_confirmed_at) values ('${c.actor}', '${c.sender}@person.test', now());
    insert into public.user_profiles(id, email, user_status) values ('${c.actor}', '${c.sender}@person.test', 'active');
    insert into public.companies(id, name, status, is_active) values ('${c.company}', 'Syntetiskt bolag ${c.sender}', 'active', true);
    insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ('${c.company}', '${c.actor}', 'admin', 'active', true, now());
    insert into public.permissions(key, name, is_active) select 'communication.write', 'communication.write', true where not exists (select from public.permissions where key = 'communication.write');
    insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active) select '${c.actor}', '${c.company}', p.id, p.key, 'allow', 'active', true from public.permissions p where p.key = 'communication.write';
    insert into public.customers(id, company_id, full_name) values ('${c.customer}', '${c.company}', 'Syntetisk kund');
    insert into public.customer_sites(id, company_id, customer_id, facility_id) values ('${c.site}', '${c.company}', '${c.customer}', '${POINT}');
    insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id, meter_point_id, grid_area_code) values ('${c.point}', '${c.company}', '${c.customer}', '${c.site}', '${POINT}', '${POINT}', 'TES');
    insert into public.customer_contracts(id, company_id, customer_id, site_id, metering_point_id, status, requested_start_mode, requested_start_date) values ('${c.contract}', '${c.company}', '${c.customer}', '${c.site}', '${c.point}', 'signed', 'specific_date', '${LIVE_START}');
    insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, customer_contract_id, contract_id, request_type, prodat_variant, prodat_reason, requested_start_date, status, incoming_supplier_name)
      values ('${c.change}', '${c.company}', '${c.customer}', '${c.site}', '${c.point}', '${c.contract}', '${c.contract}', 'switch', 'L', 'Z22', '${LIVE_START}', 'queued', 'Syntetisk leverantör');`)
  for (const env of ['production', 'test'] as const) {
    const live = env === 'production'
    await db.exec(`
      insert into public.tenant_ediel_profiles(company_id, environment, market, is_enabled, valid_from) values ('${c.company}', '${env}', 'electricity', true, '2026-01-01');
      insert into public.tenant_actor_identifiers(company_id, environment, actor_id, identifier_type, identifier_value, valid_from) values ('${c.company}', '${env}', '${c.actor}', 'EdielId', '${c.sender}', '2026-01-01');
      insert into public.tenant_actor_roles(company_id, environment, actor_id, role_code, valid_from) values ('${c.company}', '${env}', '${c.actor}', 'electricity_supplier', '2026-01-01');
      insert into public.ediel_actor_settings(company_id, environment, actor_name, actor_ediel_id, ediel_id, actor_role, production_send_lock_enabled, first_production_send_approved) values ('${c.company}', '${env}', 'Syntetisk leverantör', '${c.sender}', '${c.sender}', 'supplier', ${!live}, ${live});
      insert into public.grid_owners(id, company_id, name, ediel_id, environment, is_active, lifecycle_status, owner_code) values ('${c.owner[env]}', '${c.company}', 'Syntetiskt nät', '${GRID}', '${env}', true, 'active', 'TES');
      insert into public.communication_routes(id, company_id, route_name, route_scope, route_type, grid_owner_id, environment_type, target_system, is_active, target_email)
        values ('${c.route[env]}', '${c.company}', 'Syntetisk rutt', 'supplier_switch', 'ediel_partner', '${c.owner[env]}', '${live ? 'production' : 'bilateral_test'}', 'ediel', true, 'recipient@example.invalid');
      insert into public.ediel_route_profiles(id, company_id, communication_route_id, route_name, environment, message_standard, sender_ediel_id, receiver_ediel_id, application_reference, is_enabled, is_active, transport_mode, smtp_to, receiver_email,
          message_family, business_code, is_production_ready, production_mode, is_production_route, is_test_route, encryption_mode, allow_unencrypted_production, metadata)
        values ('${c.profile[env]}', '${c.company}', '${c.route[env]}', 'Syntetisk profil', '${env}', 'edifact', '${c.sender}', '${GRID}', '23-DDQ-PRODAT', true, true, 'smtp', 'recipient@example.invalid', 'recipient@example.invalid',
          'PRODAT', 'Z03', ${live}, '${live ? 'live' : 'disabled'}', ${live}, ${!live}, 'none', true, '{"production_send_lock_status":"approved","receiver_subaddress_status":"not_required_confirmed"}');`)
  }
}

/** Spärrar som finns i produktion men saknas i schema.sql, för de tabeller som vägen skriver i. */
const productionOnly = (): string[] => [
  ...[...ALIGNMENT.matchAll(/\$q\$(CREATE UNIQUE INDEX outbound_requests_canonical_business_event_uidx [\s\S]*?)\$q\$/g)].slice(-1).map(match => match[1]),
  ...productionForm.checks.filter(check => /(ediel_messages|ediel_message_intents|ediel_outbox|outbound_requests)$/.test(check.table))
    .flatMap(check => [`alter table ${check.table} drop constraint if exists "${check.name}"`, `alter table ${check.table} add constraint "${check.name}" ${check.production}`]),
  `alter table public.outbound_requests add constraint p1 check (attempts_count >= 0), add constraint p2 check (automation_key is null or automation_origin is not null),
    add constraint p3 check (period_start is null or period_end is null or period_end >= period_start)`,
  `alter table public.ediel_messages add constraint p4 check (test_flag = any (array[0, 1])),
    add constraint p5 check (ack_due_at is null or contrl_status = any (array['pending','accepted','rejected']) or aperak_status = any (array['pending','accepted','rejected']) or utilts_err_status = 'pending')`,
  ...[['outbound_requests', 'communication_route_id', 'communication_routes'], ['outbound_requests', 'customer_id', 'customers'], ['outbound_requests', 'grid_owner_id', 'grid_owners'], ['outbound_requests', 'metering_point_id', 'metering_points'],
    ['outbound_requests', 'site_id', 'customer_sites'], ['ediel_messages', 'communication_route_id', 'communication_routes'], ['ediel_messages', 'customer_id', 'customers'], ['ediel_messages', 'grid_owner_id', 'grid_owners'],
    ['ediel_messages', 'metering_point_id', 'metering_points'], ['ediel_messages', 'outbound_request_id', 'outbound_requests'], ['ediel_messages', 'site_id', 'customer_sites'], ['ediel_messages', 'switch_request_id', 'supplier_switch_requests']]
    .map(([table, column, target], n) => `alter table public.${table} add constraint prod_fk_${n} foreign key (${column}) references public.${target}(id)`),
]

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase(); io.db = db
  await prepareServiceRole(db)
  await db.exec('set session_replication_role = replica')
  await loadRetentionCatalogs(db)
  // Rättelseprocessens register är grunddata från en tidigare migrering och saknas i schemafångsten.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  for (const c of [A, B]) await seedCompany(db, c)
  await db.exec('set session_replication_role = origin')
  for (const statement of productionOnly()) await db.exec(statement)
  await import('@/app/admin/ediel/actions.part-4')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { authorization.gate.mockReset(); authorization.origin.mockReset(); io.fail = ''; io.switchReady.mockReset().mockResolvedValue({ data: { ready: true, power_of_attorney_id: id(199) }, error: null }); io.directory.mockReset().mockResolvedValue({ certificatesFound: 0 }); io.access.mockReset(); io.operate.mockReset(); await db.exec('begin') })
afterEach(async () => { await last; await db.exec('rollback') })

const quiet = async (sql: string) => { await db.exec(`set local session_replication_role = replica; ${sql}; set local session_replication_role = origin`) }
const owner = (c: Company, env: 'production' | 'test') => ['supplier_switch_requests', 'customer_sites', 'metering_points'].map(t => `update public.${t} set grid_owner_id = '${c.owner[env]}' where company_id = '${c.company}'`).join(';')
const live = (c: Company) => quiet(`update public.companies set operating_environment = 'production', live_ediel_enabled = true, ediel_production_enabled = true, ediel_production_status = 'live', live_approved_at = now() where id = '${c.company}'; ${owner(c, 'production')}`)
const testing = (c: Company) => quiet(owner(c, 'test'))
const prepare = async (c: Company, extra: object = {}) => (await import('@/lib/ediel/flows/prodatSwitch')).prepareAndQueueEdielZ03({ actorUserId: c.actor, switchRequestId: c.change, ...extra })
const stored = async (c: Company) => (await db.query<{ env: string; what: string }>(`
  select 'message' what, environment env from public.ediel_messages where company_id = $1 union all select 'intent', environment from public.ediel_message_intents where company_id = $1
  union all select 'outbox', environment from public.ediel_outbox where company_id = $1 union all select 'outbound', payload->>'environment' from public.outbound_requests where company_id = $1 order by 1`, [c.company])).rows
const complete = (env: string) => ['intent', 'message', 'outbound', 'outbox'].map(what => ({ what, env }))

describe('bolagets läge avgör', () => {
  it('paus stoppar automatik före första utskick eller avsikt', async () => {
    await live(A)
    authorization.gate.mockRejectedValueOnce(Error('z03_automation_paused'))
    await expect(prepare(A)).rejects.toThrow('z03_automation_paused')
    expect(authorization.gate).toHaveBeenCalledExactlyOnceWith(A.company, A.contract)
    expect(authorization.origin).not.toHaveBeenCalled()
    expect(await stored(A)).toEqual([])
  })
  it('osäker bindning skapar varken meddelande eller köpost', async () => {
    await live(A)
    authorization.origin.mockRejectedValueOnce(Error('z03_origin_unverified'))
    await expect(prepare(A)).rejects.toThrow('z03_origin_unverified')
    expect(authorization.origin).toHaveBeenCalledExactlyOnceWith(A.company,A.contract,A.change,expect.any(String),A.actor,false)
    expect((await stored(A)).map(r => r.what)).toEqual(['intent','outbound'])
  })
  it('ett bolag i produktion får Z03 i produktion, utan att någon anger miljö eller rutt', async () => {
    await live(A)
    expect(await prepare(A)).toMatchObject({ company_id: A.company, environment: 'production', receiver_ediel_id: GRID })
    expect(await stored(A)).toEqual(complete('production'))
    expect(await stored(B)).toEqual([])
  })

  it.each([['test', `'test'`], ['okänt läge', 'null']])('ett bolag utan produktion får test (%s)', async (_, value) => {
    await testing(A)
    await quiet(`update public.companies set operating_environment = ${value} where id = '${A.company}'`)
    expect(await prepare(A)).toMatchObject({ environment: 'test' })
    expect(await stored(A)).toEqual(complete('test'))
  })

  it('ett annat bolags produktion påverkar inte', async () => {
    await live(B); await testing(A)
    expect(await prepare(A)).toMatchObject({ company_id: A.company, environment: 'test' })
    expect(await stored(B)).toEqual([])
  })

  it('en vald testrutt förblir test för ett bolag i produktion', async () => {
    await live(A); await testing(A)
    expect(await prepare(A, { communicationRouteId: A.route.test })).toMatchObject({ environment: 'test', communication_route_id: A.route.test })
    expect(await stored(A)).toEqual(complete('test'))
  })

  it('en vald produktionsrutt lyfter inte ett bolag utan produktion', async () => {
    await testing(A)
    await expect(prepare(A, { communicationRouteId: A.route.production })).rejects.toThrow(/route/i)
    expect(await stored(A)).toEqual([])
  })

  it('återanvänder utskick, avsikt och köpost efter avbrott på vägen till Z03', async () => {
    await live(A)
    io.fail = 'after_outbound'
    await expect(prepare(A)).rejects.toThrow('after_outbound')
    expect((await stored(A)).map(row => row.what)).toEqual(['outbound'])
    const outbound = (await db.query('select id from outbound_requests where company_id=$1', [A.company])).rows

    io.fail = ''
    authorization.origin.mockRejectedValueOnce(Error('after_intent'))
    await expect(prepare(A)).rejects.toThrow('after_intent')
    expect((await stored(A)).map(row => row.what)).toEqual(['intent', 'outbound'])
    const intent = (await db.query('select id from ediel_message_intents where company_id=$1', [A.company])).rows

    io.fail = 'after_queue'
    await expect(prepare(A)).rejects.toThrow('after_queue')
    expect(await stored(A)).toEqual(complete('production'))
    const queued = async () => (await db.query<{ id: string; message: string }>(
      'select id, ediel_message_id as message from ediel_outbox where company_id=$1', [A.company])).rows
    const saved = await queued()
    io.fail = ''
    expect((await prepare(A)).id).toBe(saved[0].message)
    expect(await queued()).toEqual(saved)
    expect((await db.query('select id from outbound_requests where company_id=$1', [A.company])).rows).toEqual(outbound)
    expect((await db.query('select id from ediel_message_intents where company_id=$1', [A.company])).rows).toEqual(intent)
    expect(await stored(A)).toEqual(complete('production'))
  })

  it('en ny körning ger samma Z03, inte ett till', async () => {
    await live(A)
    const first = await prepare(A)
    expect((await prepare(A)).id).toBe(first.id)
    expect(await stored(A)).toEqual(complete('production'))
  })
})

describe('ett bolag i produktion som saknar något stoppas, och inget skapas', () => {
  const company = (change: string) => `update public.companies set ${change} where id = '${A.company}'`
  const profile = (change: string) => `update public.ediel_route_profiles set ${change} where id = '${A.profile.production}'`
  it.each([
    ['pausat', company(`ediel_production_status = 'paused', live_ediel_enabled = false, ediel_production_enabled = false`), 'bolagets Ediel-produktion är inte aktiv'],
    ['spärrat', company(`ediel_production_status = 'blocked'`), 'bolagets Ediel-produktion är inte aktiv'],
    ['inte godkänt', company('live_approved_at = null'), 'bolagets Ediel-produktion är inte aktiv'],
    ['avstängt', company('live_ediel_enabled = false'), 'bolagets Ediel-produktion är inte aktiv'],
    ['utan Ediel-identitet i produktion', `delete from public.ediel_actor_settings where company_id = '${A.company}' and environment = 'production'`, 'production_sender_not_from_actor_settings'],
    ['utan godkänd första sändning', `update public.ediel_actor_settings set production_send_lock_enabled = true, first_production_send_approved = false where company_id = '${A.company}'`, 'production_send_locked'],
    ['utan produktionsrutt', `update public.communication_routes set is_active = false where id = '${A.route.production}'`, 'Ediel-routing blockerades'],
    ['med en rutt som inte är klar', profile('is_production_ready = false'), 'production_route_profile_not_ready'],
    ['med en avstängd ruttprofil', profile('is_enabled = false'), 'route_profile_disabled'],
    ['med låst sändning på rutten', profile(`metadata = '{"receiver_subaddress_status":"not_required_confirmed"}'`), 'production_send_locked'],
    ['utan mottagarens certifikat och utan TLS', profile(`encryption_mode = 'smime', allow_unencrypted_production = false, tls_required = false`), 'receiver_certificate_missing'],
    ['utan mottagarens certifikat och med en överföring som ska kontrolleras', profile(`encryption_mode = 'smime', allow_unencrypted_production = false, transport_security_mode = 'needs_verification'`), 'receiver_certificate_missing'],
    ['med en testadress som mottagare', `update public.communication_routes set target_email = 'test@ediel.se' where id = '${A.route.production}'; ${profile(`smtp_to = 'test@ediel.se', receiver_email = 'test@ediel.se'`)}`, 'production_test_email'],
    ['med en nätägare för test', owner(A, 'test'), 'prodat_grid_owner_mismatch'],
    ['med en avstängd nätägare', `update public.grid_owners set is_active = false where id = '${A.owner.production}'`, 'prodat_grid_owner_mismatch'],
    ['utan signerat avtal', `update public.customer_contracts set status = 'draft' where id = '${A.contract}'`, 'Z03 saknar ett verifierat avtal'],
    ['med start före avtalet', `update public.supplier_switch_requests set requested_start_date = '2027-02-01' where id = '${A.change}'`, 'Z03 får inte starta före avtalets'],
  ])('%s', async (_, change, reason) => {
    await live(A); await quiet(change)
    await expect(prepare(A)).rejects.toThrow(reason)
    expect(await stored(A)).toEqual([])
  })

  // TR.12: PRODAT får gå utan S/MIME när mottagaren saknar certifikat. TLS krävs ändå, och larmet skapas vid sändningen.
  const withoutCertificate = profile(`encryption_mode = 'smime', allow_unencrypted_production = false, tls_required = true`)
  it('utan svar från certifikatkatalogen', async () => {
    await live(A); await quiet(withoutCertificate); io.directory.mockRejectedValue(new Error('timeout'))
    await expect(prepare(A)).rejects.toThrow('receiver_certificate_missing')
    expect(await stored(A)).toEqual([])
  })

  it('utan mottagarens certifikat men med TLS förbereds Z03 i produktion', async () => {
    await live(A); await quiet(withoutCertificate)
    expect(await prepare(A)).toMatchObject({ company_id: A.company, environment: 'production' })
    expect(await stored(A)).toEqual(complete('production'))
    expect(await stored(B)).toEqual([])
  })

  it('utan fullmakt eller färdigt avtal enligt databasens spärr', async () => {
    await live(A)
    io.switchReady.mockResolvedValue({ data: null, error: { message: 'supplier_switch_not_ready', details: 'valid_power_of_attorney_missing' } })
    // Handläggaren ser vad som saknas i vanliga ord. Databasens kod följer med som orsak till felet.
    await expect(prepare(A)).rejects.toMatchObject({
      message: 'Det saknas en giltig signerad fullmakt för avtalet och anläggningen. Ingen anmälan har gjorts. Rätta uppgifterna och försök igen.',
      cause: { message: 'supplier_switch_not_ready' },
    })
    expect(io.switchReady).toHaveBeenCalledExactlyOnceWith({ p_company_id: A.company, p_contract_id: A.contract })
    expect(await stored(A)).toEqual([])
  })

  it('när bolagets läge inte går att läsa', async () => {
    await live(A); io.fail = 'companies'
    await expect(prepare(A)).rejects.toMatchObject({ message: expect.stringContaining('läsfel') })
    expect(await stored(A)).toEqual([])
  })

  it('med ett annat bolags rutt', async () => {
    await live(A); await live(B)
    await expect(prepare(A, { communicationRouteId: B.route.production })).rejects.toThrow('vald Ediel-route saknas')
    expect([...await stored(A), ...await stored(B)]).toEqual([])
  })

  it('när ärendet redan har ett testutskick', async () => {
    await testing(A)
    await prepare(A)
    await live(A)
    await expect(prepare(A)).rejects.toThrow('switch_outbound_owned_operation_required')
    expect(await stored(A)).toEqual(complete('test'))
  })
})

describe('ett påbörjat ärende som servern återupptar', () => {
  it('i test förblir test när bolaget har gått till produktion', async () => {
    await live(A); await testing(A)
    expect(await prepare(A, { environment: 'test', communicationRouteId: A.route.test })).toMatchObject({ environment: 'test' })
  })
  it('i produktion stoppas när bolaget inte är i produktion', async () => {
    await quiet(owner(A, 'production'))
    await expect(prepare(A, { environment: 'production' })).rejects.toThrow('ärendet hör till produktion')
    expect(await stored(A)).toEqual([])
  })
})

describe('knappen "Förbered Z03"', () => {
  const press = async (as: Company, c: Company, fields: Record<string, string> = {}, permissions = ['communication.write']) => {
    io.access.mockResolvedValue({ userId: as.actor, companyId: as.company, email: null, isAdmin: false, isPlatformAdmin: false, roles: [], permissions })
    const form = new FormData()
    for (const [key, value] of Object.entries({ switchRequestId: c.change, forceRegenerate: 'true', ...fields })) form.set(key, value)
    return (await import('@/app/admin/ediel/actions.part-4')).prepareSwitchProdatAction(form, 'Z03')
  }

  it.each(['test', 'production', 'okänt', ''])('följer bolaget i produktion, inte formulärets värde %j', async value => {
    await live(A)
    await press(A, A, { environment: value })
    expect(await stored(A)).toEqual(complete('production'))
    expect(io.operate).toHaveBeenCalledExactlyOnceWith(A.actor, A.company)
    expect(authorization.gate).not.toHaveBeenCalled()
    expect(authorization.origin).toHaveBeenCalledExactlyOnceWith(A.company,A.contract,A.change,expect.any(String),A.actor,true)
  })
  it('stoppas när bolaget inte får drivas av handläggaren', async () => {
    await live(A); io.operate.mockRejectedValue(Error('Bolaget är pausat'))
    await expect(press(A, A)).rejects.toThrow('Bolaget är pausat')
    expect(await stored(A)).toEqual([])
  })
  it('formuläret kan inte lyfta ett bolag till produktion', async () => {
    await testing(A)
    await press(A, A, { environment: 'production' })
    expect(await stored(A)).toEqual(complete('test'))
  })
  // Ett nytt tryck ersätter det köade. Det provas i båda miljöerna i r4456-z03-replace-queued.
  it('når inte ett annat bolags ärende', async () => {
    await live(A); await live(B)
    await prepare(B)
    await expect(press(A, B)).rejects.toThrow('Ärendet hittades inte')
    expect(await stored(B)).toEqual(complete('production'))
    expect((await db.query(`select status from public.ediel_messages where company_id = $1`, [B.company])).rows).toEqual([{ status: 'queued' }])
  })
  it('den som bara får testa Ediel kan inte förbereda i produktion', async () => {
    await live(A)
    await expect(press(A, A, {}, ['ediel_testing.write'])).rejects.toThrow('prodat_grid_owner_mismatch')
    expect(await stored(A)).toEqual([])
  })
})
