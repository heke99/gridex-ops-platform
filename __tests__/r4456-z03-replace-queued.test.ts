// r4456: PB.03, NY.53, NY.63, SV.07
// "Förbered Z03" när ärendet redan har ett Z03 i kö. Knappens åtgärd körs mot hela databasen i PGlite:
// stoppas underlaget ändras ingenting, och ett godkänt försök tar bara bort det gamla i samma miljö.
// Att det nya Z03:t går att köa och sända prövas i det nativa provet. Inget sänds här.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { A, B, call, createRegisteredSupplyDatabase, must, sha256 } from './helpers/registeredSupplyBasisFixture'

const id = (n: number) => `26800000-0000-4000-8000-0000000${String(n).padStart(5, '0')}`
const SWITCH = id(1), OLD = id(2), REQUEST = id(3), OUTBOX = id(4), INTENT = id(5), PROD = id(12), PROD_REQUEST = id(13), PROD_OUTBOX = id(14), NEW = id(90)
const io = vi.hoisted(() => ({ rpc: vi.fn(), context: vi.fn(), brp: vi.fn(), gateway: vi.fn(), create: vi.fn(), cancel: vi.fn(), intents: [] as { idempotencyKey?: string }[], portal: false, environment: 'test', switchRow: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/lib/admin/guards', async original => ({ ...await original<Record<string, unknown>>(), requireAdminActionAccess: async () => ({ companyId: A.company, userId: A.registrar, permissions: ['communication.write'] }) }))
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
vi.mock('@/lib/ediel/intent/switchRenderGateway', () => ({ renderAndQueueNormalSwitch: io.gateway }))
vi.mock('@/lib/ediel/intent/intentEngine', async original => ({ ...await original<Record<string, unknown>>(), createEdielMessageIntent: async (input: { idempotencyKey?: string }) => { io.intents.push(input); return { id: id(91), validationStatus: 'validated' } } }))
vi.mock('@/lib/ediel/core/productionGuards', async original => ({ ...await original<Record<string, unknown>>(), isEdielPortalParty: () => io.portal }))
vi.mock('@/lib/ediel/flows/routeDecisionContext', () => ({ resolveDecisionBackedOutboundContext: async () => ({ environment: io.environment, senderEdielId: '40001', receiverEdielId: '54321', route: { id: id(11) }, routeDecision: { edielRouteProfileId: id(10) } }) }))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry', async original => ({ ...await original<Record<string, unknown>>(), resolveCanonicalRulePack: async () => ({ originalVersion: '26.A:r3', unhAssociationCode: 'E2SE6A', fieldMatrixVersion: '26.A', rulePackId: id(20), messageProfileId: id(21), profileKey: 'key' }) }))

import { prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'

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
  io.create.mockResolvedValue({ id: id(50) })
  io.gateway.mockResolvedValue({ message: { id: NEW }, queuedFromDraft: false })
  io.rpc.mockImplementation(async (name: string, params: Record<string, unknown>) => name === 'ediel_release_unsent_switch_z03_v1' ? call(db, 'service_role', name, params) : { data: { ok: true }, error: null })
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
const release = (changes: Record<string, unknown> = {}) => call<{ status: string; reason?: string }>(db, 'service_role', 'ediel_release_unsent_switch_z03_v1', { p_company_id: A.company, p_switch_id: SWITCH, p_environment: 'test', p_actor_user_id: A.registrar, ...changes })
const RELEASED = { message: 'cancelled', request: 'cancelled', outbox: 'superseded', prod_message: 'queued', prod_request: 'waiting_attention', prod_outbox: 'queued', pointer: null, switch: 'draft', li: null }

describe('knappen Förbered Z03 när ett Z03 redan är köat', () => {
  it.each([
    ['balansansvarig', () => io.brp.mockResolvedValue({ status: 'held', missing: ['registered_brp_not_approved'] }), 'Balansansvarig är registrerad men inte godkänd.'],
    ['kundens uppgifter', () => io.context.mockRejectedValue(Error('customer_masterdata_source_held:registered_masterdata_revoked')), 'Kunduppgifterna ur avtalet är återkallade.'],
  ])('saknas %s visas skälet och ingenting ändras', async (_, stop, text) => {
    stop()
    const before = await snapshot()
    expect((await press())?.error).toContain(text)
    expect(await snapshot()).toEqual(before)
    for (const write of [io.create, io.cancel, io.gateway]) expect(write).not.toHaveBeenCalled()
    expect(io.rpc).not.toHaveBeenCalledWith('ediel_release_unsent_switch_z03_v1', expect.anything())
  })

  it.each([false, true])('ett godkänt försök ersätter bara det köade i samma miljö och får en egen referens (portal: %s)', async portal => {
    io.portal = portal
    expect(await press()).toBeNull()
    expect(await statuses()).toEqual(RELEASED)
    expect(io.gateway).toHaveBeenCalledOnce()
    expect(io.create).toHaveBeenCalledOnce()
    expect(io.intents).toHaveLength(1)
    const { externalReference } = io.create.mock.calls[0][0] as { externalReference: string }
    expect(externalReference).toMatch(portal ? /^\S+$/ : new RegExp(`^SWITCH-${SWITCH}-\\d{17}$`))
    expect(externalReference).not.toBe(`SWITCH-${SWITCH}`)
    // Avsiktens nyckel bär den nya referensen, så att det avbrutna försökets avsikt inte återanvänds.
    expect(io.intents[0].idempotencyKey).toContain(externalReference)
  })

  it('ett försök i den andra miljön stoppas med skäl och ändrar ingenting', async () => {
    const before = await snapshot()
    expect(await press('production')).toEqual({ error: 'Ärendet har redan ett Z03 i den andra miljön. Det är orört, och inget nytt har skapats.' })
    expect(await snapshot()).toEqual(before)
    expect(io.create).not.toHaveBeenCalled()
  })

  it('har sändningen börjat stoppas försöket med skäl och ingenting ändras', async () => {
    await tamper(`update public.ediel_outbox set status = 'sending' where id = $1`, [OUTBOX])
    const before = await snapshot()
    expect(await press()).toEqual({ error: 'Ärendets Z03 är redan skickat eller håller på att skickas. Inget nytt har skapats.' })
    expect(await snapshot()).toEqual(before)
    expect(io.create).not.toHaveBeenCalled()
  })

  it('ett oväntat svar från databasen skapar inget nytt', async () => {
    io.rpc.mockResolvedValue({ data: null, error: null })
    expect((await press())?.error).toContain('kunde inte förberedas')
    expect(io.create).not.toHaveBeenCalled()
  })
})

describe('kommandot som tar bort ett osänt Z03 ur ärendet', () => {
  it('ett Z03 som avbröts tidigare men blev kvar i ärendet går att ersätta', async () => {
    await tamper(`update public.ediel_messages set status = 'cancelled' where id = $1`, [OLD])
    expect(await must(release())).toMatchObject({ status: 'released', cancelledMessageIds: [] })
    expect(await statuses()).toEqual(RELEASED)
    // Samma anrop igen ändrar inget, och ärendet är fortfarande fritt.
    const before = await snapshot()
    expect(await must(release())).toMatchObject({ status: 'released', cancelledMessageIds: [] })
    expect(await snapshot()).toEqual(before)
  })

  it('ett ärende utan Z03 är första försöket', async () => {
    await tamper(`update public.supplier_switch_requests set outbound_z03_message_id = null where id = $1`, [SWITCH])
    await tamper(`delete from public.ediel_messages where id = $1`, [OLD])
    expect(await must(release())).toMatchObject({ status: 'none' })
    expect(await statuses()).toMatchObject({ prod_message: 'queued', prod_request: 'waiting_attention', prod_outbox: 'queued' })
  })

  it('ärendets Z03 i den andra miljön lämnas även när dess utskick inte längre är öppet', async () => {
    await tamper(`update public.outbound_requests set status = 'cancelled' where id = $1`, [REQUEST])
    const before = await snapshot()
    expect(await must(release({ p_environment: 'production' }))).toEqual({ status: 'kept', reason: 'other_environment' })
    expect(await snapshot()).toEqual(before)
  })

  it('ett öppet utskick i den andra miljön stoppar försöket även när ärendet saknar Z03', async () => {
    await tamper(`update public.supplier_switch_requests set outbound_z03_message_id = null where id = $1`, [SWITCH])
    await tamper(`update public.outbound_requests set status = case when id = $1 then 'cancelled' else 'queued' end where source_id = $2`, [REQUEST, SWITCH])
    const before = await snapshot()
    expect(await must(release())).toEqual({ status: 'kept', reason: 'other_environment' })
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
    expect(await must(release())).toEqual({ status: 'kept', reason: 'in_transport' })
    expect(await snapshot()).toEqual(before)
  })

  it.each([
    ['ett annat bolag', { p_company_id: B.company, p_actor_user_id: B.registrar }, 'switch_z03_release_scope_required'],
    ['ett annat bolags handläggare', { p_actor_user_id: B.registrar }, 'switch_z03_release_actor_required'],
    ['ingen handläggare', { p_actor_user_id: null }, 'switch_z03_release_actor_required'],
    ['okänd miljö', { p_environment: 'annan' }, 'switch_z03_release_environment_required'],
    ['ingen miljö', { p_environment: null }, 'switch_z03_release_environment_required'],
  ])('%s nekas', async (_, changes, code) => {
    await db.exec('savepoint attempt')
    expect((await release(changes)).error?.message).toBe(code)
    await db.exec('rollback to savepoint attempt')
    expect(await statuses()).toMatchObject({ message: 'queued', pointer: OLD })
  })

  it('en avstängd handläggare nekas', async () => {
    await tamper(`update public.company_memberships set status = 'suspended' where user_id = $1`, [A.registrar])
    expect((await release()).error?.message).toBe('switch_z03_release_actor_required')
  })

  it.each([['anon', 'anon'], ['inloggad', { user: A.registrar }]] as const)('en %s klient får inte köra det', async (_, caller) => {
    expect((await call(db, caller, 'ediel_release_unsent_switch_z03_v1', { p_company_id: A.company, p_switch_id: SWITCH, p_environment: 'test', p_actor_user_id: A.registrar })).error?.message).toContain('permission denied')
  })
})
