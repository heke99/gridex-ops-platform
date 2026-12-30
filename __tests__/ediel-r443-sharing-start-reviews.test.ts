// r443: R14, R03 (R44.3 rad 247 och 280), Sak.S07
// r4456: SV.10
// Energidelning med begärd start utanför startfönstret: frågan registreras av den riktiga
// adminåtgärden och av det schemalagda jobbet, får ansvarig, låst datum och verifikation,
// KQ7 från styrkt mottagning och spärr mot ändring och sändning. Registrets tabell och
// funktioner kommer ur schema.sql. Ersatta portar: transport, inloggning och aktörsregister.
import { currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { projectCanonicalAckMode } from '@/lib/ediel/ack/routeAckModeProjection'
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { asUser, callRpc, companyA, companyB, createRuleReviewDb, functionFromSchema, migration, operatorA, operatorB, tableFromSchema, uid, type Row } from './helpers/ruleReviewDb'
import { topLevelStatements } from './helpers/forwardMigration'
import { RULE_EDITION_MIGRATIONS, ruleEditionBlock } from './helpers/smodeDb'

const port = vi.hoisted(() => ({ db: null as PGlite | null, roles: ['energy_service_company'] as string[], user: '', company: '' }))
const forbidden = vi.hoisted(() => vi.fn(() => { throw Error('ingen sändning får förberedas') }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: (name: string, args: Row) => name.startsWith('ediel_') ? serviceRpc(name, args) : callRpc(port.db!, name, args, ['gridex_sharing_start_candidates_v1', 'gridex_ediel_rule_review_open_v1']),
  // Bara den bolagsbundna läsningen av en prövning.
  from: (table: string) => {
    const where: [string, unknown][] = []
    const query = { select: () => query, eq: (column: string, value: unknown) => { where.push([column, value]); return query },
      maybeSingle: async () => ({ data: JSON.parse(JSON.stringify((await port.db!.query(`SELECT * FROM ${table} WHERE ${where.map(([column], i) => `${column} = $${i + 1}`).join(' AND ')}`, where.map(([, value]) => value))).rows[0] ?? null)), error: null }) }
    return query
  } } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: port.user } } }) },
  rpc: async (name: string, args: Row) => {
    await port.db!.exec(`SELECT set_config('test.uid', '${port.user}', true)`)
    return callRpc(port.db!, name, args)
  },
}) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: port.user, companyId: port.company }) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => port.company }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({
  resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: '21660', legalActorId: uid(70), roleCodes: port.roles }),
  tenantHasMarketRole: (identity: { roleCodes: string[] }, role: string) => identity.roleCodes.includes(role),
}))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: forbidden }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: forbidden }))
vi.mock('@/lib/ediel/intent/renderGateway', () => ({ renderAndQueueServicePermission: forbidden }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: forbidden }))

import { registerEnergySharingCaseAction } from '@/app/admin/ediel/energy-sharing/actions'
import { documentRuleReviewAction, resolveRuleReviewAction } from '@/app/admin/ediel/rule-reviews/actions'
import { prepareAndQueueServicePermissionZ13 } from '@/lib/ediel/flows/prodatServicePermission'
import { sweepSharingStarts } from '@/lib/ediel/operations/sharingStartReviews'

const customer = uid(21), point = '735999000000000001'
let origin: Row = {}
async function serviceRpc(name: string, args: Row) {
  if (name === 'ediel_verified_permission_route_v1') {
    expect(args).toEqual({ p_company_id: companyA, p_actor_user_id: operatorA, p_assignment_id: uid(51),
      p_code: origin.code, p_expected_version: 1, p_permission_id: uid(50) })
    return { data: { companyId: companyA, assignmentId: uid(51), permissionId: uid(50), messageCode: origin.code,
      dsoActorId: uid(71), gridOwnerId: uid(72), routeProfileId: uid(73), senderSettingId: uid(74), registryRouteId: uid(75),
      communicationRouteId: uid(76), sourceSha256: 'a'.repeat(64), capabilityFingerprint: currentEdielCapabilityFingerprint(),
      receiver: '91100', applicationReference: '23-DGI-PRODAT',
      ackMode: projectCanonicalAckMode({ messageFamily: 'PRODAT', messageCode: origin.code as string }) }, error: null }
  }
  if (name === 'ediel_resolve_service_permission_command_v1') return { data: { status: 'permission_required', permissionId: uid(50) }, error: null }
  if (name === 'ediel_service_permission_origin_v1') return { data: origin, error: null }
  throw Error('oväntad RPC ' + name)
}
let db: PGlite
beforeAll(async () => {
  db = port.db = await createRuleReviewDb()
  await db.exec(`CREATE TABLE public.grid_owners (id uuid PRIMARY KEY, ediel_id text);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE public.audit_logs (company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, old_values jsonb, new_values jsonb, metadata jsonb);`)
  await db.exec(tableFromSchema('energy_sharing_cases'))
  await db.exec('ALTER TABLE public.energy_sharing_cases ADD PRIMARY KEY (id)')
  // Registreringen prövar också skyddad kund (20261223580000). Den gränsen har egna prov; här är kunden inte skyddad.
  await db.exec(`CREATE SCHEMA gridex_protected_customers; CREATE FUNCTION gridex_protected_customers.assert_caller_v1(uuid, uuid) RETURNS void LANGUAGE sql AS ''`)
  await db.exec(functionFromSchema('gridex_energy_sharing_register_v1'))
  await db.exec(migration('20261223200500_sharing_start_reviews.sql'))
  // SV.10: startfönstret ur regelutgåvan. Nätavtalets start sätts av provet; dess källa provas i r4456-energidelning-januari-mars.
  for (const file of RULE_EDITION_MIGRATIONS) await db.exec(readFileSync(file, 'utf8'))
  const sharing = migration('20261230600000_energy_sharing_v_requests.sql')
  await db.exec(ruleEditionBlock(sharing))
  await db.exec(`CREATE FUNCTION public.gridex_energy_sharing_case_network_start_v1(uuid, uuid) RETURNS date LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.network', true), '')::date $$`)
  for (const name of ['gridex_energy_sharing_register_v1', 'gridex_energy_sharing_start_window_v1', 'gridex_energy_sharing_start_outside_v1', 'gridex_sharing_start_basis_v1', 'gridex_sharing_start_candidates_v1']) {
    const statement = topLevelStatements(sharing).find(sql => new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`).test(sql))
    if (!statement) throw Error(name)
    await db.exec(statement)
  }
  await db.query('INSERT INTO grid_owners VALUES ($1, $2)', [uid(60), '91100'])
  await db.query('INSERT INTO customers VALUES ($1, $2)', [customer, companyA])
  // Mätpunkten hör till en anläggning (site_id är NOT NULL i produktionen).
  await db.query(`INSERT INTO metering_points (id, company_id, metering_point_id, metering_method, grid_owner_id, site_id) VALUES ($1,$2,$3,'Z04',$4,$5)`, [uid(31), companyA, point, uid(60), uid(41)])
  await db.query(`INSERT INTO test_permissions VALUES ($1,$2,'ediel.energy_sharing.manage'), ($3,$4,'ediel.energy_sharing.manage')`, [operatorA, companyA, operatorB, companyB])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { port.user = operatorA; port.company = companyA; port.roles = ['energy_service_company']; forbidden.mockClear(); await db.exec('BEGIN') })
afterEach(async () => { vi.unstubAllEnvs(); await db.exec('ROLLBACK') })

const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries(values)) data.set(key, value); return data }
const outcomeOf = async (run: Promise<unknown>) => { try { await run } catch (error) { return (error as Error).message } throw Error('åtgärden ska avslutas med redirect') }
// R03: anmälan 4 april 2027 med önskad start 15 december, före den första möjliga dagen.
const register = (start: string, notified = '2027-04-04T10:00') => outcomeOf(registerEnergySharingCaseAction(form({ metering_point_id: point, customer_id: customer, notified_at: notified, sharing_start_date: start })))
const questions = async () => (await db.query<Row>(`SELECT id, company_id, subject_key, status, due_at, responsible_user_id, locked_facts, outcome, resolution_reference FROM ediel_rule_reviews WHERE rule_id = 'Sak.S07' ORDER BY subject_key`)).rows
const cases = async () => (await db.query<Row>('SELECT id, sharing_start_date::text, status FROM energy_sharing_cases')).rows

it('R03 sparar önskat datum, verifikation och ansvarig när anmälan registreras', async () => {
  expect(await register('2026-12-15')).toBe('redirect:/admin/ediel/energy-sharing?ok=1')
  const [row] = await cases()
  expect(await questions()).toMatchObject([{ company_id: companyA, subject_key: row.id, status: 'action_required', due_at: null, responsible_user_id: operatorA,
    locked_facts: { requestedStart: '202612150000', subtype: 'S19', verification: `energy_sharing_case:${row.id}`, eventDay: '2027-04-04' },
    outcome: { rule: 'Sak.S07', question: 'earlier_start', status: 'investigate', f302: '202612150000', deadlineReason: 'k02_not_proven', sendBlocked: true,
      automaticChangeBlocked: true, externalCode: null, route: null, canSend: false } }])
  expect(row.sharing_start_date).toBe('2026-12-15')
  // Jobbet prövar om utan dubblett eller ändring.
  expect(await sweepSharingStarts()).toEqual({ reviewed: 1, changed: 0, failed: 0 })
  expect(await questions()).toHaveLength(1)
})

it.each([
  ['2024-04-03', '2027-04-04', 1], ['2024-04-04', '2027-04-04', 1], ['2026-12-31', '2027-04-04', 1], ['2027-01-01', '2027-04-04', 0],
  ['2027-04-01', '2027-04-04', 0], ['2027-04-03', '2027-04-04', 0], ['2027-04-04', '2027-04-04', 0], ['2027-04-05', '2027-04-04', 0],
  ['2027-05-31', '2030-06-01', 1], ['2027-06-01', '2030-06-01', 0],
])('R14, SV.10 start %s i en anmälan %s ger %i fråga', async (start, day, count) => {
  await register(start, `${day}T10:00`)
  expect(await sweepSharingStarts()).toEqual({ reviewed: count, changed: 0, failed: 0 })
  const rows = await questions()
  expect(rows).toHaveLength(count)
  for (const row of rows) expect(row.outcome).toMatchObject({ question: 'earlier_start', externalCode: null })
})

it('SV.10 nätavtalets start flyttar gränsen, och frågan stängs när starten ligger inom fönstret', async () => {
  await db.exec(`SET LOCAL test.network = '2027-03-01'`)
  await register('2027-02-01')
  expect(await questions()).toMatchObject([{ status: 'action_required', outcome: { result: 'earlier_start_question', earliestStart: '2027-03-01', sendBlocked: true } }])
  await db.exec(`SET LOCAL test.network = '2025-01-01'`)
  expect(await sweepSharingStarts()).toMatchObject({ reviewed: 1, changed: 1 })
  expect(await questions()).toMatchObject([{ status: 'observed', outcome: { result: 'start_within_window', earliestStart: '2027-01-01', final: true, sendBlocked: false } }])
  expect(await sweepSharingStarts()).toMatchObject({ reviewed: 0 })
})

it('utan styrkt DGI-roll blir det en bredare fråga, och före april gäller frågan S17', async () => {
  port.roles = []
  await register('2026-12-15')
  expect((await questions())[0].outcome).toMatchObject({ question: 'sharing_basis', status: 'investigate' })
  await db.exec('DELETE FROM energy_sharing_cases')
  port.roles = ['energy_service_company']
  await register('2026-12-10', '2027-02-10T10:00')
  expect((await questions()).find(row => (row.locked_facts as Row).requestedStart === '202612100000')).toMatchObject({ locked_facts: { subtype: 'S17' }, outcome: { question: 'earlier_start', status: 'investigate' } })
})

it('KQ7 räknas från styrkt mottagning och startar aldrig om', async () => {
  await register('2026-12-15')
  const [{ id }] = await questions()
  const receipt = (at: string) => outcomeOf(documentRuleReviewAction(form({ review_id: String(id), k02: at, reference: 'kvitto-1' })))
  expect(await receipt('2027-04-04T10:00')).toBe('redirect:/admin/ediel/rule-reviews?ok=1')
  expect((await questions())[0]).toMatchObject({ due_at: new Date('2027-04-04T08:30:00Z'), locked_facts: { k02: '2027-04-04T08:00:00.000Z', requestedStart: '202612150000' },
    outcome: { deadline: { rule: 'KQ7', due: '2027-04-04T08:30:00.000Z' }, status: 'investigate' } })
  expect(await receipt('2027-04-05T10:00')).toContain('error=')
  await sweepSharingStarts()
  expect((await questions())[0].due_at).toEqual(new Date('2027-04-04T08:30:00Z'))
})

it('det begärda datumet är låst medan frågan är öppen, även för service_role', async () => {
  await register('2026-12-15')
  await db.exec('GRANT UPDATE ON energy_sharing_cases TO service_role; SAVEPOINT change')
  await expect(db.query(`UPDATE energy_sharing_cases SET sharing_start_date = '2027-04-04'`)).rejects.toThrow('sharing_start_question_open')
  await db.exec('ROLLBACK TO change')
  await db.query(`UPDATE energy_sharing_cases SET status = 'granskning'`)
  const [{ id }] = await questions()
  expect(await outcomeOf(resolveRuleReviewAction(form({ review_id: String(id), note: 'Starten godtas.' })))).toContain('ediel_rule_review_reference_required')
  expect(await outcomeOf(resolveRuleReviewAction(form({ review_id: String(id), note: 'Starten godtas.', reference: 'besked-7' })))).toContain('ok=1')
  expect(await questions()).toMatchObject([{ status: 'resolved', resolution_reference: 'besked-7' }])
  await db.query(`UPDATE energy_sharing_cases SET sharing_start_date = '2027-04-04'`)
})

it('en Z13 för samma kund och datum hålls tills frågan är avgjord', async () => {
  await register('2026-12-15')
  vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', '20270120679197')
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', 'b'.repeat(64))
  origin = { status: 'authorized', companyId: companyA, customerId: customer, permissionId: uid(50), assignmentId: uid(51), providerActorId: uid(70), legalSenderId: '21660',
    legalReceiverId: '91100', assignmentVersion: 1, dsoActorId: uid(71), environment: 'production', mode: 'V', code: 'Z13', scopeBasisVersion: 1,
    requestTiming: { version: 1, evidenceId: uid(52), sourceHash: 'a'.repeat(64), sourceReference: 'x', sourceVersion: 'x', networkStart: '2026-01-01', networkEnd: null,
      reviewId: uid(53), reviewerUserId: uid(54), reviewSequence: 1, scopeBasisVersion: 1, requestDay: '2027-04-04' },
    objects: [{ reportStart: '2026-12-15T00:00:00+01:00', reportEnd: null }] }
  const { supabaseService } = await import('@/lib/supabase/service')
  const query = { select: () => query, eq: () => query, neq: () => query, in: () => query, not: async () => ({ data: [], error: null }) }
  const from = vi.spyOn(supabaseService, 'from').mockReturnValue(query as never)
  const command = { providerCompanyId: companyA, assignmentId: uid(51), actorUserId: operatorA, expectedVersion: 1, permissionId: uid(50) }
  expect(await prepareAndQueueServicePermissionZ13(command)).toEqual({ status: 'held', missing: ['sharing_start_question_open'] })
  expect(forbidden).not.toHaveBeenCalled()
  // Ett annat datum berörs inte av frågan och går vidare till ordinarie kontroller.
  origin = { ...origin, objects: [{ reportStart: '2027-03-30T00:00:00+01:00', reportEnd: null }] }
  origin.assignmentVersion = 2
  expect(await prepareAndQueueServicePermissionZ13(command)).toEqual({ status: 'held', missing: ['verified_service_permission_route_required'] })
  expect(forbidden).not.toHaveBeenCalled()
  origin.assignmentVersion = 1
  await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('ingen sändning får förberedas')
  from.mockRestore()
})

it('en Z13S som hålls för Sak.S07 får en egen fråga av jobbet', async () => {
  await register('2027-04-04', '2027-04-04T10:00')
  const [row] = await cases()
  // Kolumnerna som läses ur S-lägets register (20261222100000), som inte finns i den här grenen.
  await db.exec(`CREATE TABLE public.ediel_energy_sharing_s_requests (id uuid PRIMARY KEY, company_id uuid, case_id uuid, reference text, principal text, counterpart text,
    requested_start text, transaction_type text, edition text, measurement_method text, environment text, status text, hold_reason text, sent_at timestamptz, prepared_at timestamptz, prepared_by uuid)`)
  await db.query(`INSERT INTO ediel_energy_sharing_s_requests VALUES ($1,$2,$3,'REF-1','11111','22222','202612150000','S19','P27','Z04','test','held','retroactive_sak_s07',NULL,'2027-04-04T08:00:00Z',$4)`,
    [uid(90), companyA, row.id, operatorA])
  expect(await sweepSharingStarts()).toEqual({ reviewed: 1, changed: 1, failed: 0 })
  expect(await questions()).toMatchObject([{ subject_key: `${row.id}:${uid(90)}`, status: 'action_required', outcome: { question: 'earlier_start' }, locked_facts: { subtype: 'S19', requestedStart: '202612150000' } }])
  expect(await sweepSharingStarts()).toMatchObject({ changed: 0 })
  // En hållen begäran med en start inom fönstret är ingen fråga.
  await db.query(`INSERT INTO ediel_energy_sharing_s_requests VALUES ($1,$2,$3,'REF-2','11111','22222','202704010000','S19','P27','Z04','test','held','retroactive_sak_s07',NULL,'2027-04-04T08:00:00Z',$4)`,
    [uid(91), companyA, row.id, operatorA])
  await sweepSharingStarts()
  expect(await questions()).toHaveLength(1)
  await db.query('DELETE FROM ediel_energy_sharing_s_requests WHERE id = $1', [uid(91)])
  expect((await db.query<Row>('SELECT status, requested_start, sent_at FROM ediel_energy_sharing_s_requests')).rows).toEqual([{ status: 'held', requested_start: '202612150000', sent_at: null }])
})

it('ett annat bolag varken ser, dokumenterar eller avgör frågan', async () => {
  await register('2026-12-15')
  const [{ id }] = await questions()
  port.user = operatorB; port.company = companyB
  expect(await outcomeOf(documentRuleReviewAction(form({ review_id: String(id), k02: '2027-04-04T10:00', reference: 'x' })))).toContain('ediel_rule_review_not_found')
  expect(await outcomeOf(resolveRuleReviewAction(form({ review_id: String(id), note: 'x', reference: 'x' })))).toContain('ediel_rule_review_not_found')
  expect(await asUser(db, operatorB, async () => (await db.query('SELECT id FROM ediel_rule_reviews')).rows)).toEqual([])
  expect((await questions())[0].status).toBe('action_required')
})

it('ett avslutat delningsärende stänger frågan', async () => {
  await register('2026-12-15')
  await db.exec(`UPDATE energy_sharing_cases SET status = 'avvisad', closed_at = now(), retain_until = now()`)
  await sweepSharingStarts()
  expect(await questions()).toMatchObject([{ status: 'observed', outcome: { result: 'case_closed', final: true } }])
  expect(await sweepSharingStarts()).toMatchObject({ reviewed: 0 })
})
