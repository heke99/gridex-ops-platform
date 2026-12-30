// r443: R09, B.Q20 (R44.3 rad 286), ägarbeslut 2026-12-21
// Ombud för elproducenter: registrerat mandat, ansökan via reviewApplication, sparad
// bevakning med ansvarig, manuell handläggning, stopp vid utgånget/återkallat mandat och
// fel part, bolagsisolering samt fortsatt spärr för Z13 och Z18 utan DGI-roll.
import { currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { projectCanonicalAckMode } from '@/lib/ediel/ack/routeAckModeProjection'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { asUser, callRpc, colleagueA, companyA, companyB, createRuleReviewDb, migration, operatorA, operatorB, outsider, tableFromSchema, uid, type Row } from './helpers/ruleReviewDb'

const port = vi.hoisted(() => ({ db: null as PGlite | null, roles: [] as string[], prepared: vi.fn(), route: vi.fn(), basis: {} as Record<string, unknown> }))
const forbidden = vi.hoisted(() => vi.fn(() => { throw Error('ingen sändning får förberedas') }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => name.startsWith('ediel_') || name === 'gridex_sharing_start_question_open_v1' ? serviceRpc(name, args)
  : callRpc(port.db!, name, args, ['gridex_ediel_rule_review_open_v1']), from: () => { throw Error('oväntad tabelläsning') } } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<object>(),
  resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: '21660', legalActorId: uid(70), roleCodes: port.roles }) }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: port.route }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: forbidden }))
vi.mock('@/lib/ediel/intent/renderGateway', () => ({ renderAndQueueServicePermission: forbidden }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: forbidden }))

import { applyForProducer, reexamineProducerCases, recordProducerProgress, registerProducerMandate, revokeProducerMandate } from '@/lib/ediel/operations/producerMandates'
import { openRuleReviews } from '@/lib/ediel/reviews/ruleReviewStore'
import { prepareAndQueueServicePermissionZ13, prepareAndQueueServicePermissionZ18 } from '@/lib/ediel/flows/prodatServicePermission'

const producer = uid(21), otherCustomer = uid(22), foreignCustomer = uid(23)
const point = uid(31), consumption = uid(32), otherPoint = uid(33), foreignPoint = uid(34)
const now = new Date('2027-02-10T09:00:00Z')
async function serviceRpc(name: string, args: Row) {
  if (name === 'ediel_verified_permission_route_v1') {
    expect(args).toEqual({ p_company_id: companyA, p_actor_user_id: operatorA, p_assignment_id: uid(51),
      p_code: port.basis.code, p_expected_version: 1, p_permission_id: uid(50) })
    return { data: { companyId: companyA, assignmentId: uid(51), permissionId: uid(50), messageCode: port.basis.code,
      dsoActorId: uid(71), gridOwnerId: uid(72), routeProfileId: uid(73), senderSettingId: uid(74), registryRouteId: uid(75),
      communicationRouteId: uid(76), sourceSha256: 'a'.repeat(64), capabilityFingerprint: currentEdielCapabilityFingerprint(),
      receiver: '91100', applicationReference: '23-DGI-PRODAT',
      ackMode: projectCanonicalAckMode({ messageFamily: 'PRODAT', messageCode: port.basis.code as string }) }, error: null }
  }
  if (name === 'ediel_resolve_service_permission_command_v1') return { data: { status: 'permission_required', permissionId: uid(50) }, error: null }
  if (name === 'ediel_service_permission_origin_v1') return { data: port.basis, error: null }
  if (name === 'gridex_sharing_start_question_open_v1') return { data: false, error: null }
  throw Error('oväntad RPC ' + name)
}

let db: PGlite
beforeAll(async () => {
  db = port.db = await createRuleReviewDb()
  await db.exec(`CREATE FUNCTION public.gridex_normalize_personal_number(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;
    CREATE FUNCTION public.gridex_normalize_org_number(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;
    CREATE FUNCTION public.gridex_normalize_email(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;
    CREATE FUNCTION public.gridex_normalize_phone(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;
    CREATE FUNCTION public.gridex_new_public_resource_reference(text) RETURNS text LANGUAGE sql AS $$ SELECT $1 || gen_random_uuid()::text $$;
    CREATE TABLE public.grid_owners (id uuid PRIMARY KEY, ediel_id text);
    CREATE TABLE public.audit_logs (id uuid DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text, entity_id text,
      action text, new_values jsonb, metadata jsonb);`)
  for (const table of ['customers', 'customer_authorization_documents']) await db.exec(tableFromSchema(table))
  await db.exec(`ALTER TABLE public.customers ADD CONSTRAINT customers_id_company_uk UNIQUE (id, company_id);
    ALTER TABLE public.customer_authorization_documents ADD PRIMARY KEY (id);`)
  await db.exec(migration('20261223200300_ediel_producer_mandates.sql'))
  await db.query('INSERT INTO grid_owners VALUES ($1, $2)', [uid(60), '91100'])
  await db.query(`INSERT INTO customers (id, company_id, customer_type, org_number) VALUES ($1,$2,'business','5560000001'), ($3,$2,'business','5560000002'), ($4,$5,'business','5560000003')`,
    [producer, companyA, otherCustomer, foreignCustomer, companyB])
  // Varje mätpunkt hör till kundens anläggning (site_id är NOT NULL i produktionen).
  await db.query(`INSERT INTO metering_points (id, company_id, customer_id, metering_point_id, measurement_type, grid_owner_id, site_id) VALUES
    ($1,$2,$3,'735999000000000001','production',$8,$11), ($4,$2,$3,'735999000000000002','consumption',$8,$11), ($5,$2,$6,'735999000000000003','production',$8,$12),
    ($7,$9,$10,'735999000000000004','production',$8,$13)`,
  [point, companyA, producer, consumption, otherPoint, otherCustomer, foreignPoint, uid(60), companyB, foreignCustomer, uid(71), uid(72), uid(73)])
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => { port.roles = []; forbidden.mockClear(); port.route.mockReset(); await db.exec('BEGIN') })
afterEach(async () => { vi.unstubAllEnvs(); await db.exec('ROLLBACK') })

const mandate = (patch: Row = {}) => ({ environment: 'production', producerCustomerId: producer, meteringPointId: point, operations: ['start', 'end'],
  scopeDescription: 'Ansökan om start och avslut för inmatningspunkten', documentReference: 'uppdragsavtal-1', documentId: null,
  validFrom: '2027-01-01', validTo: '2027-12-31', ...patch })
const register = (patch: Row = {}, companyId = companyA, actorUserId = operatorA) => registerProducerMandate({ companyId, actorUserId, mandate: mandate(patch) })
const apply = (mandateId: string, patch: Row = {}) => applyForProducer({ companyId: companyA, actorUserId: operatorA, mandateId, operation: 'start',
  requestedOn: '2027-03-01', responsibleUserId: colleagueA, now, ...patch })
const cases = async () => (await db.query<Row>(`SELECT subject_type, status, due_on::text, responsible_user_id, outcome, input_refs, locked_facts
  FROM ediel_rule_reviews ORDER BY subject_type`)).rows
const failure = async (run: Promise<unknown>) => { try { await run } catch (error) { return error as { message: string } } throw Error('förväntade ett fel') }

it('ett giltigt mandat ger ett ärende under manuell handläggning med ansvarig och bevakat avslut', async () => {
  const id = await register()
  expect(await apply(id)).toMatchObject({ result: 'created', status: 'action_required' })
  expect(await cases()).toMatchObject([
    { subject_type: 'producer_application', status: 'action_required', responsible_user_id: colleagueA,
      locked_facts: { mandateId: id, operation: 'start', requestedOn: '2027-03-01' },
      outcome: { rule: 'B.Q20', question: 'producer_process', status: 'investigate', result: 'manual_handling', watch: 'start', route: null,
        externalCode: null, canSend: false, standaloneChecks: expect.arrayContaining(['legal_person', 'mandate', 'injection_point']) },
      input_refs: { mandateState: 'valid', dgiRoleProven: false, gridOwnerEdielId: '91100' } },
    { subject_type: 'producer_mandate_end', status: 'watch', due_on: '2027-12-31', responsible_user_id: colleagueA },
  ])
  // Samma ansökan igen skapar inget nytt ärende.
  expect(await apply(id)).toMatchObject({ result: 'unchanged' })
  expect(await cases()).toHaveLength(2)
  expect(forbidden).not.toHaveBeenCalled()
})

it('en styrkt DGI-roll ändrar prövningens utfall men ärendet går fortfarande via handläggaren', async () => {
  port.roles = ['energy_service_company']
  await apply(await register())
  expect((await cases())[0]).toMatchObject({ status: 'action_required', outcome: { status: 'continue_checks', result: 'manual_handling', canSend: false }, input_refs: { dgiRoleProven: true } })
})

it('mandatet släpper varken Z13 eller Z18 utan DGI-roll', async () => {
  const id = await register()
  await apply(id)
  vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', '20270120679197')
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', 'b'.repeat(64))
  const legal = uid(70)
  port.basis = { status: 'authorized', companyId: companyA, customerId: producer, permissionId: uid(50), assignmentId: uid(51), providerActorId: legal,
    legalSenderId: '21660', legalReceiverId: '91100', assignmentVersion: 1, dsoActorId: uid(71), environment: 'production', mode: 'V', code: 'Z18', scopeBasisVersion: 1, objects: [] }
  port.route.mockImplementation(async ({ preferredRouteId }) => ({
    companyId: companyA, environment: 'production', routeSelectionSource: 'explicit_route',
    route: { id: preferredRouteId, company_id: companyA, grid_owner_id: uid(72), route_scope: 'metering_access' },
    routeRuntime: { route_profile_id: uid(73) }, receiverEdielId: '91100', applicationReference: '23-DGI-PRODAT',
    ackMode: projectCanonicalAckMode({ messageFamily: 'PRODAT', messageCode: port.basis.code as string }),
    actor: { actor: { id: uid(74) }, tenantIdentity: { legalActorId: legal }, legalActorEdielId: '21660', marketRoles: ['electricity_supplier'] } }))
  const command = { providerCompanyId: companyA, assignmentId: uid(51), actorUserId: operatorA, expectedVersion: 1, permissionId: uid(50) }
  port.basis.assignmentVersion = 2
  expect(await prepareAndQueueServicePermissionZ18(command)).toEqual({ status: 'held', missing: ['verified_service_permission_route_required'] })
  expect(port.route).not.toHaveBeenCalled()
  port.basis.assignmentVersion = 1
  await expect(prepareAndQueueServicePermissionZ18(command)).rejects.toThrow('ediel_permission_canonical_legal_esco_required')
  // Z13 läser först tidigare begäranden; utan träff stoppar samma rollkrav.
  const { supabaseService } = await import('@/lib/supabase/service')
  const query = { select: () => query, eq: () => query, neq: () => query, in: () => query, not: async () => ({ data: [], error: null }) }
  vi.spyOn(supabaseService, 'from').mockReturnValue(query as never)
  port.basis = { ...port.basis, code: 'Z13', requestTiming: { version: 1, evidenceId: uid(52), sourceHash: 'a'.repeat(64), sourceReference: 'x', sourceVersion: 'x',
    networkStart: '2027-01-01', networkEnd: null, reviewId: uid(53), reviewerUserId: uid(54), reviewSequence: 1, scopeBasisVersion: 1, requestDay: '2027-02-10' },
  objects: [{ reportStart: '2027-02-01T00:00:00+01:00', reportEnd: null }] }
  await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('ediel_permission_canonical_legal_esco_required')
  expect(forbidden).not.toHaveBeenCalled()
})

it.each([
  ['utgånget', { validTo: '2027-02-09' }, 'producer_mandate_expired'],
  ['ännu inte giltigt', { validFrom: '2027-02-11' }, 'producer_mandate_not_yet_valid'],
  ['slut före den begärda dagen', { validTo: '2027-02-28' }, 'producer_mandate_expired'],
  ['utan avslut i omfattningen', { operations: ['start'] }, 'producer_mandate_operation_not_allowed', { operation: 'end' }],
])('ansökan stoppas när mandatet är %s', async (_name, patch, message, application: Row = {}) => {
  const id = await register(patch)
  expect((await failure(apply(id, application))).message).toBe(message)
  expect(await cases()).toEqual([])
})

it.each([
  ['fel part', { meteringPointId: otherPoint }, 'producer_mandate_wrong_party'],
  ['uttagspunkt', { meteringPointId: consumption }, 'producer_mandate_not_production_point'],
  ['annat bolags punkt', { meteringPointId: foreignPoint }, 'producer_mandate_not_in_company'],
  ['annat bolags kund', { producerCustomerId: foreignCustomer }, 'producer_mandate_not_in_company'],
])('registrering avvisas vid %s', async (_name, patch, message) => {
  expect((await failure(register(patch))).message).toBe(message)
  expect((await db.query('SELECT id FROM ediel_producer_mandates')).rows).toEqual([])
})

it('dokumentet måste höra till samma bolag och producent', async () => {
  // file_path som triggern gridex_fill_customer_authorization_document_file_path skriver (NOT NULL i produktionen).
  const filePath = (id: string, customer: string) => `companies/${companyA}/customers/${customer}/authorizations/${id}.json`
  await db.query(`INSERT INTO customer_authorization_documents (id, company_id, customer_id, file_path) VALUES ($1,$2,$3,$6), ($4,$2,$5,$7)`,
    [uid(41), companyA, producer, uid(42), otherCustomer, filePath(uid(41), producer), filePath(uid(42), otherCustomer)])
  expect((await failure(register({ documentId: uid(42) }))).message).toBe('producer_mandate_document_not_owned')
  await register({ documentId: uid(41) })
})

it('återkallelse stoppar öppna ärenden direkt och avslutet ska hanteras', async () => {
  const id = await register()
  await apply(id)
  await revokeProducerMandate({ companyId: companyA, actorUserId: operatorA, mandateId: id, reference: 'aterkallelse-1', now })
  expect(await cases()).toMatchObject([
    { status: 'action_required', responsible_user_id: colleagueA, outcome: { result: 'stopped', stopReason: 'revoked', status: 'investigate' } },
    { status: 'action_required', outcome: { result: 'end_to_be_handled' } },
  ])
  expect((await failure(apply(id, { requestedOn: '2027-04-01' }))).message).toBe('producer_mandate_revoked')
  const [review] = await openRuleReviews(['B.Q20'], ['producer_application'], 10, companyA)
  expect((await failure(recordProducerProgress({ companyId: companyA, actorUserId: operatorA, review, now,
    documentation: { gridContactedOn: '2027-02-10', gridReference: null, gridAnsweredOn: null, followUpOn: null } }))).message).toBe('ediel_rule_review_stopped')
})

it('den schemalagda omprövningen stoppar ett ärende när mandatet löpt ut eller punkten bytt innehavare', async () => {
  const id = await register()
  await apply(id)
  expect(await reexamineProducerCases({ now })).toEqual({ reviewed: 2, changed: 0, failed: 0 })
  await db.exec('SAVEPOINT holder')
  await db.query('UPDATE metering_points SET customer_id = $1 WHERE id = $2', [otherCustomer, point])
  expect(await reexamineProducerCases({ now })).toMatchObject({ changed: 2 })
  expect((await cases())[0].outcome).toMatchObject({ result: 'stopped', stopReason: 'wrong_party' })
  await db.exec('ROLLBACK TO holder')
  expect(await reexamineProducerCases({ now: new Date('2027-12-31T22:59:59Z') })).toMatchObject({ changed: 0 })
  expect(await reexamineProducerCases({ now: new Date('2027-12-31T23:00:00Z') })).toMatchObject({ changed: 2 })
  expect((await cases())[0].outcome).toMatchObject({ result: 'stopped', stopReason: 'expired' })
})

it('handläggaren dokumenterar kontakten med nätföretaget och avgör ärendet med hänvisning', async () => {
  await apply(await register())
  const [review] = await openRuleReviews(['B.Q20'], ['producer_application'], 10, companyA)
  await recordProducerProgress({ companyId: companyA, actorUserId: operatorA, review, now,
    documentation: { gridContactedOn: '2027-02-10', gridReference: 'nat-77', gridAnsweredOn: null, followUpOn: '2027-02-17' } })
  expect((await cases())[0]).toMatchObject({ status: 'action_required', due_on: '2027-02-17' })
  const resolve = (input: Row) => callRpc(db, 'gridex_ediel_rule_review_act_v1', { p_company_id: companyA, p_actor_user_id: operatorA, p_review_id: review.id, p_action: 'resolve', p_input: input })
  expect((await resolve({ note: 'Klart.' })).error).toMatchObject({ message: 'ediel_rule_review_reference_required' })
  expect((await resolve({ note: 'Nätföretaget har bekräftat start.', reference: 'nat-77' })).error).toBeNull()
  // Ett avgjort ärende prövas inte om; bevakningen av avslutet ligger kvar.
  expect(await reexamineProducerCases({ now })).toMatchObject({ reviewed: 1 })
})

it('ett annat bolag kan varken se, använda eller återkalla mandatet', async () => {
  const id = await register()
  await apply(id)
  expect((await failure(applyForProducer({ companyId: companyB, actorUserId: operatorB, mandateId: id, operation: 'start', requestedOn: '2027-03-01', responsibleUserId: null, now }))).message)
    .toBe('producer_mandate_not_found')
  expect((await failure(revokeProducerMandate({ companyId: companyB, actorUserId: operatorB, mandateId: id, reference: 'x', now }))).message).toBe('producer_mandate_not_found')
  for (const actor of [operatorB, outsider]) {
    expect((await failure(register({ documentReference: 'annat' }, companyA, actor))).message).toBe('producer_mandate_forbidden')
  }
  const visible = (user: string) => asUser(db, user, async () => (await db.query('SELECT company_id FROM ediel_producer_mandates')).rows)
  expect(await visible(operatorA)).toEqual([{ company_id: companyA }])
  expect(await visible(operatorB)).toEqual([])
  await expect(asUser(db, operatorA, () => db.query(`UPDATE ediel_producer_mandates SET valid_to = NULL`))).rejects.toThrow(/permission denied/)
})
