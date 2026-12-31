// r4456: PB.03, NY.53, NY.63, SV.07
// "Förbered Z03" när ärendet redan har ett Z03 i kö. Knappens åtgärd körs mot hela databasen i PGlite:
// stoppas underlaget ändras ingenting, och ett godkänt försök tar bara bort det gamla i samma miljö.
// Att det nya Z03:t går att köa och sända prövas i det nativa provet. Inget sänds här.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A, B, call, createRegisteredSupplyDatabase, must, sha256 } from './helpers/registeredSupplyBasisFixture'
import { addProductionConstraints, OUTBOUND_BUSINESS_EVENT_INDEX } from './helpers/r443ProductionForm'

const id = (n: number) => `26800000-0000-4000-8000-0000000${String(n).padStart(5, '0')}`
const SWITCH = id(1), OLD = id(2), REQUEST = id(3), OUTBOX = id(4), INTENT = id(5), PROD = id(12), PROD_REQUEST = id(13), PROD_OUTBOX = id(14), NEW = id(90), NEW_REQUEST = id(50), NEW_INTENT = id(91)
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), context: vi.fn(), brp: vi.fn(), gateway: vi.fn(), render: vi.fn(), create: vi.fn(), cancel: vi.fn(), intents: [] as { idempotencyKey?: string }[], portal: false, environment: 'test', switchRow: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
// Detta prov gäller atomiskt byte i kön. Avtalskontroll och första kund provas separat.
vi.mock('@/lib/ediel/production/signedContractCheck', () => ({ ensureSignedContractSources: async () => undefined }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({ firstZ03Allowed: async () => true, requireZ03Automation: async () => {}, registerZ03Origin: async () => {} }))
vi.mock('@/lib/legal/authorizationChain', () => ({ resolveAuthorizationDocumentIdForPowerOfAttorney: async () => id(12) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<Record<string, unknown>>(), requireAdminActionAccess: async () => ({ companyId: A.company, userId: A.registrar, email: null, isAdmin: false, isPlatformAdmin: false, roles: [], permissions: ['communication.write'] }) }))
vi.mock('@/lib/tenant/scope', async original => ({ ...await original<Record<string, unknown>>(), assertUserCanOperateCompany: async () => undefined }))
vi.mock('@/app/admin/cis/actions', () => ({ queueSupplierSwitchOutboundAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', async () => ({ prepareSwitchZ03Action: async (form: FormData) => (await import('@/app/admin/ediel/actions.part-4')).prepareSwitchProdatAction(form, 'Z03') }))
vi.mock('@/lib/cis/db', async original => ({ ...await original<Record<string, unknown>>(), findOpenOutboundBySource: async () => null, repairOutboundRequestCommunicationRoute: vi.fn(), updateOutboundRequestStatus: vi.fn(), createOutboundRequest: io.create, cancelSupplierSwitchOutboundAttemptsForReplacement: io.cancel }))
vi.mock('@/lib/cis/db-shared', async original => ({ ...await original<Record<string, unknown>>(), getCustomerExportContext: io.context }))
vi.mock('@/lib/ediel/production/contractRequestedMethodSource', () => ({ readContractRequestedMethodSource: async () => ({ status: 'authorized' }) }))
vi.mock('@/lib/ediel/production/brpFieldSource', () => ({ prepareQualifiedBrpSource: io.brp }))
vi.mock('@/lib/ediel/production/z03StartAuthority', () => ({ assertZ03ContractStart: async () => undefined }))
vi.mock('@/lib/ediel/db', async original => ({ ...await original<Record<string, unknown>>(), getEdielMessageById: async () => null, linkEdielMessage: vi.fn() }))
vi.mock('@/lib/masterdata/db', async original => ({ ...await original<Record<string, unknown>>(),
  getGridOwnerById: async () => ({ id: id(55), company_id: A.company, ediel_id: '54321', environment: io.environment, is_active: true, lifecycle_status: 'active' }),
  getCustomerSiteById: async () => ({ id: A.site, company_id: A.company, customer_id: A.customer, grid_owner_id: id(55) }),
  getMeteringPointById: async () => ({ id: A.point, company_id: A.company, customer_id: A.customer, site_id: A.site, grid_owner_id: id(55), grid_area_code: 'TES', meter_point_id: '735999888000000017' }) }))
vi.mock('@/lib/operations/db', async original => ({ ...await original<Record<string, unknown>>(), createSupplierSwitchEvent: vi.fn(), getSupplierSwitchRequestById: async () => io.switchRow }))
vi.mock('@/lib/ediel/prodat', async original => ({ ...await original<Record<string, unknown>>(), allocateProdatSwitchWireReferences: () => ({ interchangeReference: 'I', messageReference: '1', transactionReference: 'T', documentReference: 'D' }) }))
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: io.gateway, assertSwitchRenders: io.render }))
vi.mock('@/lib/ediel/intent/intentEngine', async original => ({ ...await original<Record<string, unknown>>(), createEdielMessageIntent: async (input: { idempotencyKey?: string }) => { io.intents.push(input); return { id: id(91), validationStatus: 'validated' } } }))
vi.mock('@/lib/ediel/core/productionGuards', async original => ({ ...await original<Record<string, unknown>>(), isEdielPortalParty: () => io.portal }))
// Bolagets miljö avgörs i r4456-z03-production-environment.
vi.mock('@/lib/ediel/flows/switchEnvironment', () => ({ resolveSwitchRuntimeEnvironment: async () => io.environment }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', async original => ({
  ...await original<typeof import('@/lib/ediel/flows/routeDecisionContext')>(),
  resolveDecisionBackedOutboundContext: async () => ({
    environment: io.environment, senderEdielId: '40001', receiverEdielId: '54321',
    route: { id: id(11) }, routeDecision: { edielRouteProfileId: id(10) },
  }),
}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', async original => ({ ...await original<Record<string, unknown>>(), resolveCanonicalRulePack: async () => ({ originalVersion: '26.A:r3', unhAssociationCode: 'E2SE6A', fieldMatrixVersion: '26.A', rulePackId: id(20), messageProfileId: id(21), profileKey: 'key' }) }))

import { swapUnsentZ03 } from '@/lib/ediel/production/switchBasisPreflight'
import { ProdatRenderValidationError } from '@/lib/ediel/prodat/engine'
import { prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'

/** Utskicket så som createOutboundRequest lämnar det: inte sparat. Bolag, ärende och status sätts av bytet. */
const REQUESTED = { id: NEW_REQUEST, company_id: B.company, customer_id: A.customer, source_id: id(99), status: 'sent', channel_type: 'ediel_partner', ack_policy: {}, blocking_reasons: [], required_admin_actions: [], route_decision_payload: {}, payload: { environment: 'test' }, external_reference: 'ny' }

let db: PGlite
beforeAll(async () => {
  await import('@/app/admin/ediel/actions.part-4')
  db = await createRegisteredSupplyDatabase()
  // Regelpaketet, vägen och avsikten är syntetiska id:n här. Det nativa provet har riktiga rader.
  await db.exec(`do $f$ declare k record; begin for k in select conname from pg_constraint where conrelid = 'public.ediel_messages'::regclass and contype = 'f'
    and conname ~ '(rule|route|intent)' loop execute format('alter table public.ediel_messages drop constraint %I', k.conname); end loop; end $f$`)
}, 300_000)
afterAll(async () => { await db?.close() })
async function tamper(statement: string, params: unknown[] = []) {
  await db.exec('set local session_replication_role = replica')
  await db.query(statement, params)
  await db.exec('set local session_replication_role = origin')
}
/** Ett köat Z03 med utskick och köpost i den valda miljön. */
async function queued(message: string, request: string, outbox: string, environment: string, requestStatus = 'queued') {
  await tamper(`insert into public.outbound_requests(id, company_id, customer_id, request_type, source_type, source_id, status, payload) values ($1, $2, $3, 'supplier_switch', 'supplier_switch_request', $4, $6, $5)`, [request, A.company, A.customer, SWITCH, { environment }, requestStatus])
  await tamper(`insert into public.ediel_messages(id, company_id, direction, message_standard, message_family, message_code, environment, customer_id, raw_payload, immutable_payload_hash, created_by, intent_id, switch_request_id, outbound_request_id, status, rule_profile_version_id, rule_pack_checksum, canonical_rule_pack_id, communication_route_id, route_profile_id, application_reference, source_operation_id, immutable_rendered_at)
    values ($1, $2, 'outbound', 'edifact', 'PRODAT', 'Z03', $3, $4, 'syntetiskt', $5, $6, $7, $8, $9, 'queued', '${id(22)}', 'syntetisk', '${id(20)}', '${id(11)}', '${id(10)}', '23-DDQ-PRODAT', '${SWITCH}', now())`, [message, A.company, environment, A.customer, sha256('syntetiskt'), A.registrar, INTENT, SWITCH, request])
  await tamper(`insert into public.ediel_outbox(id, company_id, ediel_message_id, lock_key, status) values ($1, $2, $3, $4, 'queued')`, [outbox, A.company, message, message])
}
/** Köat Z03 i test, och ett osänt i produktion bredvid. Ärendet pekar på det i test. */
beforeEach(async () => {
  await db.exec('begin')
  await tamper(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, request_type, incoming_supplier_name, status, outbound_z03_message_id, rff_li_reference) values ($1, $2, $3, $4, $5, 'switch', 'Syntetisk leverantör', 'queued', $6, 'L1')`, [SWITCH, A.company, A.customer, A.site, A.point, OLD])
  await queued(OLD, REQUEST, OUTBOX, 'test')
  await queued(PROD, PROD_REQUEST, PROD_OUTBOX, 'production', 'waiting_attention')
  for (const message of [OLD, PROD]) await tamper(`insert into gridex_received_sources.switch_originals(message_id, company_id, switch_id, intent_id, outbound_request_id, payload_hash, contract_id, contract_hash, original_object, previous_switch, resulting_switch, actor_user_id)
    values ($1, $2, $3, $4, $5, $6, $7, 'h', '{}', '{"status":"draft","rff_li_reference":null}', '{}', $8)`, [message, A.company, SWITCH, INTENT, REQUEST, sha256('syntetiskt'), id(6), A.registrar])
  vi.clearAllMocks(); io.intents = []; io.portal = false; io.environment = 'test'
  io.switchRow = { id: SWITCH, company_id: A.company, customer_id: A.customer, site_id: A.site, metering_point_id: A.point, grid_owner_id: id(55), customer_contract_id: id(6), authorization_document_id: id(12), requested_start_date: '2027-02-01', request_type: 'switch', prodat_variant: 'L', external_reference: null }
  io.context.mockResolvedValue({}); io.brp.mockResolvedValue({ status: 'authorized' })
  io.create.mockResolvedValue(REQUESTED)
  io.render.mockResolvedValue(undefined)
  // Meddelandet skrivs och köas i det nativa provet. Här sparas ett syntetiskt utkast, och bytet körs på riktigt.
  io.gateway.mockImplementation(async (input: Replaces) => { await draft(); await swap(input); return { message: { id: NEW }, queuedFromDraft: false } })
  io.from.mockImplementation(fromDatabase)
  await standIns()
  io.rpc.mockImplementation(async (name: string, params: Record<string, unknown>) => name === 'ediel_replace_unsent_switch_z03_v1' ? call(db, 'service_role', name, params) : { data: { ok: true, power_of_attorney_id: id(24) }, error: null })
})
afterEach(async () => { await db.exec('rollback') })

const snapshot = async () => (await db.query<{ rows: unknown }>(`select jsonb_build_object('switch', (select to_jsonb(s) from public.supplier_switch_requests s where id = $1),
  'messages', (select jsonb_agg(to_jsonb(m) order by id) from public.ediel_messages m where switch_request_id = $1), 'requests', (select jsonb_agg(to_jsonb(r) order by id) from public.outbound_requests r where source_id = $1),
  'outbox', (select jsonb_agg(to_jsonb(o) order by id) from public.ediel_outbox o where ediel_message_id in ($2, $3)), 'events', (select count(*) from public.ediel_message_events where ediel_message_id in ($2, $3))) rows`, [SWITCH, OLD, PROD])).rows[0].rows
const statuses = async () => (await db.query<Record<string, unknown>>(`select (select status from public.ediel_messages where id = $2) message, (select status from public.outbound_requests where id = $3) request, (select status from public.ediel_outbox where id = $4) outbox,
  (select status from public.ediel_messages where id = $5) prod_message, (select status from public.outbound_requests where id = $6) prod_request, (select status from public.ediel_outbox where id = $7) prod_outbox,
  s.outbound_z03_message_id pointer, s.status switch, s.rff_li_reference li from public.supplier_switch_requests s where id = $1`, [SWITCH, OLD, REQUEST, OUTBOX, PROD, PROD_REQUEST, PROD_OUTBOX])).rows[0]
const press = (environment?: string) => {
  const form = new FormData(); form.set('switchRequestId', SWITCH); form.set('forceRegenerate', 'true')
  if (environment) { form.set('environment', environment); io.environment = environment }
  return prepareZ03WithReasonAction(null, form)
}
type Answer = { status: string; reason?: string; replacesMessageId?: string | null; messageId?: string }
type Replaces = { replacement?: { replacesMessageId: string | null; outboundRequest: object } | null }
const scope = { p_company_id: A.company, p_switch_id: SWITCH, p_environment: 'test', p_actor_user_id: A.registrar }
/** Hela kommandot. Utan meddelande prövar det bara. */
const replace = (changes: Record<string, unknown> = {}) => call<Answer>(db, 'service_role', 'ediel_replace_unsent_switch_z03_v1', { ...scope, ...changes })
const byNew = { p_message_id: NEW, p_expected_payload_hash: sha256('nytt'), p_replaces_message_id: OLD, p_outbound_request: REQUESTED }
/** Bara det första steget i bytet, som tar bort det gamla. Ingen roll når det utanför kommandot. */
const release = async () => (await db.query<{ answer: Answer }>(`select gridex_received_sources.release_unsent_switch_z03_v1($1, $2, 'test', $3, null) answer`, [A.company, SWITCH, A.registrar])).rows[0].answer
const swap = (input: Replaces) => swapUnsentZ03({ companyId: A.company, switchRequestId: SWITCH, environment: io.environment as 'test' | 'production', actorUserId: A.registrar, replacesMessageId: input.replacement!.replacesMessageId, messageId: NEW, payloadHash: sha256('nytt'), outboundRequest: input.replacement!.outboundRequest })
/** Utkastet så som det sparas: utan länk, för utskicket finns inte än. Bytet länkar det. */
async function draft(message = NEW) {
  await tamper(`insert into public.ediel_messages(id, company_id, direction, message_standard, message_family, message_code, environment, customer_id, raw_payload, immutable_payload_hash, created_by, intent_id, switch_request_id, outbound_request_id, status, rule_profile_version_id, rule_pack_checksum, canonical_rule_pack_id, communication_route_id, route_profile_id, application_reference, source_operation_id, immutable_rendered_at)
    values ($1, $2, 'outbound', 'edifact', 'PRODAT', 'Z03', '${io.environment}', $3, 'nytt', $4, $5, $6, $7, $8, 'draft', '${id(22)}', 'syntetisk', '${id(20)}', '${id(11)}', '${id(10)}', '23-DDQ-PRODAT', '${SWITCH}', now())`, [message, A.company, A.customer, sha256('nytt'), A.registrar, NEW_INTENT, SWITCH, null])
}
/** Bindningen och kön kräver ett helt marknadsunderlag och körs på riktigt i det nativa provet. Här gör de bara sin egen ändring. */
const standIns = (enqueue = `jsonb_build_object('status', 'queued', 'messageId', p_message_id)`) => db.exec(`
  create or replace function public.ediel_bind_switch_original_v1(p_company_id uuid, p_switch_id uuid, p_message_id uuid, p_actor_user_id uuid) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' set session_replication_role to 'replica' as $f$ begin
    if (select outbound_z03_message_id from public.supplier_switch_requests where id = p_switch_id) is not null then raise exception 'already_bound'; end if;
    update public.supplier_switch_requests set outbound_z03_message_id = p_message_id, status = 'queued' where id = p_switch_id;
    insert into gridex_received_sources.switch_originals(message_id, company_id, switch_id, intent_id, outbound_request_id, payload_hash, contract_id, contract_hash, original_object, previous_switch, resulting_switch, actor_user_id)
      select id, company_id, p_switch_id, intent_id, outbound_request_id, immutable_payload_hash, '${id(6)}', 'h', '{}', '{"status":"draft","rff_li_reference":null}', '{}', p_actor_user_id from public.ediel_messages where id = p_message_id;
    return jsonb_build_object('status', 'bound', 'messageId', p_message_id); end $f$;
  create or replace function public.gridex_enqueue_normal_supplier_switch_v1(p_company_id uuid, p_switch_id uuid, p_intent_id uuid, p_message_id uuid, p_outbound_request_id uuid, p_actor_user_id uuid, p_expected_payload_hash text) returns jsonb language plpgsql security definer set search_path to 'pg_catalog' set session_replication_role to 'replica' as $f$ begin
    update public.ediel_messages set status = 'queued' where id = p_message_id;
    return ${enqueue}; end $f$`)
/** Den del av databasklienten som tar undan ett utkast. */
function fromDatabase(table: string) {
  const where: [string, unknown][] = []; let values: Record<string, unknown> = {}
  const chain = {
    update(next: Record<string, unknown>) { values = next; return chain }, eq(key: string, value: unknown) { where.push([key, value]); return chain },
    then(resolve: (value: unknown) => void, reject: (error: unknown) => void) {
      const set = Object.keys(values), all = [...Object.values(values), ...where.map(([, value]) => value)]
      tamper(`update public.${table} set ${set.map((key, n) => `${key} = $${n + 1}`).join(', ')} where ${where.map(([key], n) => `${key} = $${set.length + n + 1}`).join(' and ')}`, all).then(() => resolve({ error: null }), reject)
    },
  }
  return chain
}
const created = async () => (await db.query<Record<string, unknown>>(`select (select status from public.ediel_messages where id = $1) message, (select status from public.outbound_requests where id = $2) request`, [NEW, NEW_REQUEST])).rows[0]
/** Varje prov körs i stagings form och i driftens, som har egna nycklar. De ska gälla även för fixturens skrivningar, som annars stänger av dem. */
const FORMS = [['stagings', false], ['driftens', true]] as const
const forms = (name: string, body: () => void) => describe.each(FORMS)(`${name} (%s form)`, (_, production) => {
  if (production) beforeEach(async () => {
    await tamper(`insert into public.communication_routes(id, company_id, route_name, route_type, target_system) values ($1, $2, 'Syntetisk väg', 'ediel_partner', 'ediel')`, [id(11), A.company])
    await db.exec(addProductionConstraints())
    await db.exec(`do $f$ declare k record; begin for k in select c.conrelid::regclass t, g.tgname from pg_constraint c join pg_trigger g on g.tgconstraint = c.oid and g.tgrelid = c.conrelid
      where c.conrelid in ('public.ediel_messages'::regclass, 'public.outbound_requests'::regclass) and c.contype = 'f' and c.conname in ('ediel_messages_outbound_request_id_fkey', 'ediel_messages_switch_request_id_fkey', 'outbound_requests_customer_id_fkey')
      loop execute format('alter table %s enable always trigger %I', k.t, k.tgname); end loop; end $f$`)
  })
  body()
})
const RELEASED = { message: 'cancelled', request: 'cancelled', outbox: 'superseded', prod_message: 'queued', prod_request: 'waiting_attention', prod_outbox: 'queued', pointer: null, switch: 'draft', li: null }

forms('knappen Förbered Z03 när ett Z03 redan är köat', () => {
  it.each([
    ['balansansvarig', () => io.brp.mockResolvedValue({ status: 'held', missing: ['registered_brp_not_approved'] }), 'Balansansvarig är registrerad men inte godkänd.'],
    ['kundens uppgifter', () => io.context.mockRejectedValue(Error('customer_masterdata_source_held:registered_masterdata_revoked')), 'Kunduppgifterna ur avtalet är återkallade.'],
    ['ett meddelande som går att skriva', () => io.render.mockRejectedValue(new ProdatRenderValidationError({ code: 'Z03' } as never, [{ code: 'PRODAT_INVOICEE_VALUE_MISMATCH' }, { code: 'PRODAT_INVOICEE_EVIDENCE_INVALID' }] as never)), 'Anmälan kunde inte skapas. Ärendets uppgift om fakturamottagare stämmer inte med de godkända kunduppgifterna.'],
  ])('saknas %s visas skälet och ingenting ändras', async (_, stop, text) => {
    stop()
    const before = await snapshot()
    const error = (await press())?.error
    expect(error).toContain(text)
    expect(error).not.toContain('_')
    expect(await snapshot()).toEqual(before)
    for (const write of [io.create, io.cancel, io.gateway]) expect(write).not.toHaveBeenCalled()
    expect(io.rpc).not.toHaveBeenCalledWith('ediel_replace_unsent_switch_z03_v1', expect.anything())
  })

  it.each([false, true])('ett godkänt försök ersätter bara det köade i samma miljö och får en egen referens (portal: %s)', async portal => {
    io.portal = portal
    expect(await press()).toBeNull()
    expect(await statuses()).toEqual({ ...RELEASED, pointer: NEW, switch: 'queued' })
    expect(await created()).toEqual({ message: 'queued', request: 'queued' })
    expect(io.create.mock.calls[0][0]).toMatchObject({ awaitsReplacement: true, replaceOpenSupplierSwitchAttempt: false })
    expect(io.cancel).not.toHaveBeenCalled()
    expect(io.gateway).toHaveBeenCalledOnce()
    expect(io.create).toHaveBeenCalledOnce()
    expect(io.intents).toHaveLength(1)
    const { externalReference } = io.create.mock.calls[0][0] as { externalReference: string }
    expect(externalReference).toMatch(portal ? /^\S+$/ : new RegExp(`^SWITCH-${SWITCH}-\\d{17}$`))
    expect(externalReference).not.toBe(`SWITCH-${SWITCH}`)
    // Avsiktens nyckel bär den nya referensen, så att det avbrutna försökets avsikt inte återanvänds.
    expect(io.intents[0].idempotencyKey).toContain(externalReference)
  })

  it('ett nytt tryck i produktion ersätter det köade i produktion och rör inte testmeddelandet', async () => {
    await tamper(`update public.ediel_messages set environment = case environment when 'test' then 'production' else 'test' end where switch_request_id = $1`, [SWITCH])
    await tamper(`update public.outbound_requests set payload = jsonb_build_object('environment', case payload->>'environment' when 'test' then 'production' else 'test' end) where source_id = $1`, [SWITCH])
    io.create.mockResolvedValue({ ...REQUESTED, payload: { ...REQUESTED.payload, environment: 'production' } })
    expect(await press('production')).toBeNull()
    expect(await statuses()).toEqual({ ...RELEASED, pointer: NEW, switch: 'queued' })
    expect(await created()).toEqual({ message: 'queued', request: 'queued' })
    expect((await db.query(`select environment, status from public.ediel_messages where switch_request_id = $1 and status <> 'cancelled' order by 1`, [SWITCH])).rows).toEqual([{ environment: 'production', status: 'queued' }, { environment: 'test', status: 'queued' }])
  })

  it('ett försök i den andra miljön stoppas med skäl och ändrar ingenting', async () => {
    const before = await snapshot()
    expect(await press('production')).toEqual({ error: 'Ärendet har redan en anmälan i den andra miljön. Den är orörd, och ingen ny har skapats.' })
    expect(await snapshot()).toEqual(before)
    expect(io.create).not.toHaveBeenCalled()
  })

  it('har sändningen börjat stoppas försöket med skäl och ingenting ändras', async () => {
    await tamper(`update public.ediel_outbox set status = 'sending' where id = $1`, [OUTBOX])
    const before = await snapshot()
    expect(await press()).toEqual({ error: 'Ärendets anmälan är redan skickad eller håller på att skickas. Ingen ny har skapats.' })
    expect(await snapshot()).toEqual(before)
    expect(io.create).not.toHaveBeenCalled()
  })

  it.each([
    ['inget avtal', { customer_contract_id: null }, 'Ärendet saknar ett bestämt avtal. Ingen anmälan har gjorts. Välj avtalet på ärendet och försök igen.'],
    ['två olika avtal', { contract_id: id(7) }, 'Ärendet pekar på två olika avtal. Ingen anmälan har gjorts. Välj rätt avtal och försök igen.'],
  ])('ett ärende med %s stoppas med skäl', async (_, change, error) => {
    io.switchRow = { ...io.switchRow, ...change }
    const before = await snapshot()
    expect(await press()).toEqual({ error })
    expect(await snapshot()).toEqual(before)
    expect(io.create).not.toHaveBeenCalled()
  })

  it('ett oväntat svar från databasen skapar inget nytt', async () => {
    io.rpc.mockImplementation(async (name: string) => ({ data: name === 'gridex_assert_supplier_switch_ready' ? { ok: true, power_of_attorney_id: id(24) } : null, error: null }))
    expect((await press())?.error).toContain('Anmälan kunde inte göras')
    expect(io.create).not.toHaveBeenCalled()
  })
})

forms('ett fel mellan provet och bytet lämnar det gamla köat', () => {
  /** Allt som fanns före försöket är orört, och utkastet som inte blev något är avbrutet. */
  const untouched = async (before: unknown) => {
    const after = await snapshot() as { messages: { id: string }[]; requests: { id: string }[] }
    expect({ ...after, messages: after.messages.filter(row => row.id !== NEW), requests: after.requests.filter(row => row.id !== NEW_REQUEST) }).toEqual(before)
    expect(await created()).toEqual({ message: 'cancelled', request: null })
  }

  it.each([
    ['köandet hålls', () => standIns(`jsonb_build_object('status', 'held', 'reason', 'existing_transport_history')`)],
    ['köandet faller', () => standIns(`to_jsonb(1 / 0)`)],
    ['ett annat meddelande köas', () => standIns(`jsonb_build_object('status', 'queued', 'messageId', p_switch_id)`)],
  ])('%s', async (_, broken) => {
    const before = await snapshot()
    await broken()
    expect((await press())?.error).toContain('Anmälan kunde inte göras')
    await untouched(before)
  })

  it('underlaget ändras så att det nya inte går att skriva', async () => {
    const before = await snapshot()
    io.gateway.mockImplementation(async () => { await draft(); throw Error('customer_masterdata_source_held:registered_masterdata_revoked') })
    expect((await press())?.error).toContain('Kunduppgifterna ur avtalet är återkallade.')
    await untouched(before)
  })

  it('det gamla hinner få ett sändningsförsök', async () => {
    let started: unknown
    io.gateway.mockImplementation(async (input: Replaces) => {
      await tamper(`update public.ediel_outbox set attempts = 1 where id = $1`, [OUTBOX])
      started = await snapshot()
      await draft(); await swap(input)
    })
    expect(await press()).toEqual({ error: 'Ärendets anmälan är redan skickad eller håller på att skickas. Ingen ny har skapats.' })
    await untouched(started)
  })

  it('två samtidiga klick ger ett nytt Z03', async () => {
    // Båda har prövats mot samma köade Z03. Det andra försöket hinner före.
    const OTHER = id(92)
    let first: unknown
    io.gateway.mockImplementation(async (input: Replaces) => {
      await draft(OTHER)
      expect(await must(replace({ ...byNew, p_message_id: OTHER, p_outbound_request: { ...REQUESTED, id: id(51) } }))).toMatchObject({ status: 'queued', messageId: OTHER })
      first = await snapshot()
      await draft(); await swap(input)
    })
    expect(await press()).toEqual({ error: 'Ärendets anmälan har just ersatts av ett annat försök. Inget mer har skapats. Läs in sidan på nytt.' })
    await untouched(first)
    expect(await statuses()).toMatchObject({ message: 'cancelled', pointer: OTHER })
  })
})

for (const guarded of [false, true]) forms(`bytet ${guarded ? 'med' : 'utan'} produktionens spärr mot två levande utskick`, () => {
  beforeEach(async () => {
    // Med spärren kan ärendet bara ha ett levande utskick.
    await tamper(`delete from public.outbound_requests where id = $1`, [PROD_REQUEST])
    if (guarded) await db.exec(OUTBOUND_BUSINESS_EVENT_INDEX)
  })
  const requests = async () => (await db.query<{ id: string; status: string; company_id: string; source_id: string }>(`select id, status, company_id, source_id from public.outbound_requests order by id`)).rows

  it('avbryter det gamla utskicket och sparar det nya', async () => {
    expect(await press()).toBeNull()
    expect(await requests()).toEqual([{ id: REQUEST, status: 'cancelled', company_id: A.company, source_id: SWITCH }, { id: NEW_REQUEST, status: 'queued', company_id: A.company, source_id: SWITCH }])
    expect((await db.query(`select outbound_request_id from public.ediel_messages where id = $1`, [NEW])).rows).toEqual([{ outbound_request_id: NEW_REQUEST }])
    expect((await db.query(`select event_type, event_status from public.outbound_dispatch_events where outbound_request_id = $1`, [NEW_REQUEST])).rows).toEqual([{ event_type: 'queued', event_status: 'queued' }])
  })

  it('ett avbrott efter utkastet spärrar inte nästa försök', async () => {
    io.gateway.mockImplementationOnce(async () => { await draft(id(93)); throw Error('processen avbröts') })
    expect((await press())?.error).toBeTruthy()
    // Processen dog innan städningen: utkastet är kvar.
    await tamper(`update public.ediel_messages set status = 'draft' where id = $1`, [id(93)])
    expect(await requests()).toMatchObject([{ id: REQUEST, status: 'queued' }])
    expect(await press()).toBeNull()
    expect(await requests()).toMatchObject([{ id: REQUEST, status: 'cancelled' }, { id: NEW_REQUEST, status: 'queued' }])
  })

  it.each(['failed', 'waiting_attention'])('ett gammalt utskick som är %s utan att ha skickats avbryts', async status => {
    await tamper(`update public.outbound_requests set status = $2 where id = $1`, [REQUEST, status])
    expect(await press()).toBeNull()
    expect(await requests()).toMatchObject([{ id: REQUEST, status: 'cancelled' }, { id: NEW_REQUEST, status: 'queued' }])
  })

  it.each(['failed', 'waiting_attention'])('ett utskick som är %s efter en sändning rörs aldrig', async status => {
    await tamper(`update public.outbound_requests set status = $2, sent_at = now() where id = $1`, [REQUEST, status])
    const before = await snapshot(), answer = await press()
    expect(answer).toEqual(guarded ? { error: 'Ärendet har redan ett annat öppet utskick. Det är orört, och inget nytt har skapats.' } : null)
    expect(await requests()).toMatchObject(guarded ? [{ id: REQUEST, status }] : [{ id: REQUEST, status }, { id: NEW_REQUEST, status: 'queued' }])
    if (guarded) expect(await snapshot()).toMatchObject({ switch: (before as { switch: object }).switch })
  })
})

forms('kommandot som ersätter ett osänt Z03 i ärendet', () => {
  it('utan meddelande prövas bytet utan att något ändras', async () => {
    const before = await snapshot()
    expect(await must(replace())).toEqual({ status: 'released', replacesMessageId: OLD })
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['ett meddelande som inte är utkast', `update public.ediel_messages set status = 'validation_failed' where id = $1`, NEW, 'switch_z03_replacement_draft_required'],
    ['ett meddelande i ett annat ärende', `update public.ediel_messages set switch_request_id = null where id = $1`, NEW, 'switch_z03_replacement_draft_required'],
    ['ett meddelande som redan är länkat till ett utskick', `update public.ediel_messages set outbound_request_id = '${REQUEST}' where id = $1`, NEW, 'switch_z03_replacement_request_required'],
  ])('%s ersätter ingenting', async (_, change, target, code) => {
    await draft()
    await tamper(change, [target])
    const before = await snapshot()
    expect((await replace(byNew)).error?.message).toBe(code)
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['inget utskick', null],
    ['ett utskick utan id', { ...REQUESTED, id: undefined }],
    ['ett utskick för en annan kund', { ...REQUESTED, customer_id: B.customer }],
    ['ett utskick för en annan miljö', { ...REQUESTED, payload: { environment: 'production' } }],
    ['ett utskick utan miljö', { ...REQUESTED, payload: {} }],
  ])('%s ersätter ingenting', async (_, outbound) => {
    await draft()
    const before = await snapshot()
    expect((await replace({ ...byNew, p_outbound_request: outbound })).error?.message).toBe('switch_z03_replacement_request_required')
    expect(await snapshot()).toEqual(before)
  })

  it('ett Z03 som avbröts tidigare men blev kvar i ärendet går att ersätta', async () => {
    await tamper(`update public.ediel_messages set status = 'cancelled' where id = $1`, [OLD])
    expect(await release()).toMatchObject({ status: 'released', cancelledMessageIds: [] })
    expect(await statuses()).toEqual(RELEASED)
    // Samma anrop igen ändrar inget, och ärendet är fortfarande fritt.
    const before = await snapshot()
    expect(await release()).toMatchObject({ status: 'released', cancelledMessageIds: [] })
    expect(await snapshot()).toEqual(before)
  })

  it('ett ärende utan Z03 är första försöket', async () => {
    await tamper(`update public.supplier_switch_requests set outbound_z03_message_id = null where id = $1`, [SWITCH])
    await tamper(`delete from public.ediel_messages where id = $1`, [OLD])
    expect(await release()).toMatchObject({ status: 'none' })
    expect(await statuses()).toMatchObject({ prod_message: 'queued', prod_request: 'waiting_attention', prod_outbox: 'queued' })
  })

  it('ärendets Z03 i den andra miljön lämnas även när dess utskick inte längre är öppet', async () => {
    await tamper(`update public.outbound_requests set status = 'cancelled' where id = $1`, [REQUEST])
    const before = await snapshot()
    expect(await must(replace({ p_environment: 'production' }))).toEqual({ status: 'kept', reason: 'other_environment' })
    expect(await snapshot()).toEqual(before)
  })

  it('ett öppet utskick i den andra miljön stoppar försöket även när ärendet saknar Z03', async () => {
    await tamper(`update public.supplier_switch_requests set outbound_z03_message_id = null where id = $1`, [SWITCH])
    await tamper(`update public.outbound_requests set status = case when id = $1 then 'cancelled' else 'queued' end where source_id = $2`, [REQUEST, SWITCH])
    const before = await snapshot()
    expect(await must(replace())).toEqual({ status: 'kept', reason: 'other_environment' })
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['skickat', `update public.ediel_messages set status = 'sent' where id = $1`, OLD],
    ['hämtat av sändaren', `update public.ediel_outbox set locked_by = 'worker' where id = $1`, OUTBOX],
    ['provat att skickas', `update public.ediel_outbox set attempts = 1 where id = $1`, OUTBOX],
    ['besvarat', `update public.supplier_switch_requests set inbound_z04_message_id = '${id(70)}' where id = $1`, SWITCH],
    ['accepterat', `update public.supplier_switch_requests set status = 'accepted' where id = $1`, SWITCH],
    ['en rättad omsändning', `update gridex_received_sources.switch_originals set recovery_operation_id = '${id(71)}' where message_id = $1`, OLD],
    ['i ett påbörjat transportförsök', `insert into gridex_ediel_transport.attempts(id, message_id, company_id, environment, actor_user_id, owner, binding) values (gen_random_uuid(), $1, '${A.company}', 'test', '${A.registrar}', '{}', '{}')`, OLD],
    ['i ett påbörjat sändningsförsök', `insert into gridex_outbound_dispatch.attempts(id, message_id, company_id, environment, actor_user_id, owner, binding) values (gen_random_uuid(), $1, '${A.company}', 'test', '${A.registrar}', '{}', '{}')`, OLD],
    ['i en påbörjad sändningshändelse', `insert into gridex_outbound_dispatch.events(message_id, attempt_id, company_id, environment, kind, facts) values ($1, gen_random_uuid(), '${A.company}', 'test', 'prepared', '{}')`, OLD],
  ])('ett Z03 som är %s lämnas orört', async (_, change, target) => {
    await tamper(change, [target])
    const before = await snapshot()
    expect(await must(replace())).toEqual({ status: 'kept', reason: 'in_transport' })
    expect(await snapshot()).toEqual(before)
    // Samma gäller själva bytet, när ett utkast redan finns.
    await draft()
    const drafted = await snapshot()
    expect(await must(replace(byNew))).toEqual({ status: 'kept', reason: 'in_transport' })
    expect(await snapshot()).toEqual(drafted)
  })

  it.each([
    ['ett annat bolag', { p_company_id: B.company, p_actor_user_id: B.registrar }, 'switch_z03_release_scope_required'],
    ['ett annat bolags handläggare', { p_actor_user_id: B.registrar }, 'switch_z03_release_actor_required'],
    ['ingen handläggare', { p_actor_user_id: null }, 'switch_z03_release_actor_required'],
    ['okänd miljö', { p_environment: 'annan' }, 'switch_z03_release_environment_required'],
    ['ingen miljö', { p_environment: null }, 'switch_z03_release_environment_required'],
  ])('%s nekas', async (_, changes, code) => {
    await db.exec('savepoint attempt')
    expect((await replace(changes)).error?.message).toBe(code)
    await db.exec('rollback to savepoint attempt')
    expect(await statuses()).toMatchObject({ message: 'queued', pointer: OLD })
  })

  it('en avstängd handläggare nekas', async () => {
    await tamper(`update public.company_memberships set status = 'suspended' where user_id = $1`, [A.registrar])
    expect((await replace()).error?.message).toBe('switch_z03_release_actor_required')
  })

  it.each([['anon', 'anon'], ['inloggad', { user: A.registrar }]] as const)('en %s klient får inte köra det', async (_, caller) => {
    expect((await call(db, caller, 'ediel_replace_unsent_switch_z03_v1', scope)).error?.message).toContain('permission denied')
  })
})
