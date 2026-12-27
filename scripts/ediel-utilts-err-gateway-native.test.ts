import { s01L359AggregateWire } from './helpers/utiltsS01AggregateFixture'
import { processInboundEdielMessage } from '@/lib/ediel/flows/inboundProcessing'
import { requireEdielInboundLegalContext } from '@/lib/ediel/tenant/sourceLegalContext'
import {readCanonicalPeriodicReasonAuthority,readCanonicalUtiltsIssuerIdentityAuthority} from '@/lib/ediel/core/runtimeDecision'
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { utiltsErrGatewayFixture, type UtiltsAckFixtureTransaction } from '../__tests__/helpers/utiltsErrGatewayFixture'
import { utiltsNativeSourceFixture, utiltsRecountUnt } from '../__tests__/helpers/utiltsNativeSourceFixture'
import { seedOriginalMailboxNative, recordOriginalMailboxNativeReception } from './helpers/originalMailboxNative'
import { decisionUser } from './helpers/ediel-decision-original-native-fixture'
import { processInboundUtiltsMessage } from '@/lib/ediel/flows/utiltsDataRequest'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { createCanonicalAckMessage } from '@/lib/ediel/core/kernel'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { assertUtiltsPositiveAckAuthorityForSend } from '@/lib/ediel/utilts/positiveAckAuthority'
import * as database from '@/lib/ediel/db'
import * as atomicAck from '@/lib/ediel/core/atomicAckPersistence'
import {initialCanonicalUtiltsDecision,recordFinalCanonicalUtiltsDecision} from '@/lib/ediel/flows/utiltsCanonicalValidation'
import {qualifyReceivedUtiltsStructure} from '@/lib/ediel/utilts/qualifyReceivedStructure'
import {prepareUtiltsConsumptionContracts} from '@/lib/ediel/utilts/consumptionPreparation'
import {buildUtiltsTransactionPersistencePayload,persistUtiltsTransactionResults} from '@/lib/ediel/utilts/transactionPersistence'
import { supabaseService } from '@/lib/supabase/service'
import { recordUtiltsTechnicalReception, registerUtiltsIssuer, seedSentE73ForUtiltsConsumption, seedUtiltsIssuerHistoryGround } from './helpers/utiltsConsumptionParties'
import type { EdielMessageRow } from '@/lib/ediel/types'

// Real local DB, source ownership, matching, canonical dispatcher, reservations,
// ACK gateway/validator/writer and finalizer. No transport worker is invoked.
// Only final metering/billing/completion writes are observed: rejected IDEs
// must never reach them. ACK/persistence adapters are real; only the explicit
// interruption case throws before its second ERR writer call, then restores it.
const sinks = vi.hoisted(() => ({ meter: vi.fn(), bill: vi.fn(), complete: vi.fn() }))
vi.mock('@/lib/metering/normalizeMeteringValues', () => ({ normalizeAndStoreMeteringValue: sinks.meter }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: vi.fn() }))
vi.mock('@/lib/cis/db', async original => ({ ...await original<Record<string, unknown>>(),
  ingestBillingUnderlay: sinks.bill, syncGridOwnerDataRequestReceivedFromEdiel: sinks.complete }))

const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const literal = (value: unknown) => "'" + String(typeof value === 'object' ? JSON.stringify(value) : value).replaceAll("'", "''") + "'"
function sql<T>(statement: string): T {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('local_native_only')
  const result = execFileSync('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    { input: statement, encoding: 'utf8', timeout: 10000, maxBuffer: 2_000_000 }).trim()
  return result ? JSON.parse(result) as T : undefined as T
}
beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  sinks.meter.mockResolvedValue({ status: 'stored', meteringValue: { id: 'observed-native-meter' } })
  sinks.bill.mockResolvedValue({ id: 'observed-native-underlay' })
  sinks.complete.mockResolvedValue(null)
})

async function seed(requestedEdielId: string, transactions: UtiltsAckFixtureTransaction[], linkPendingRequest = false) {
  // A retained native database keeps earlier fixture identities: take the
  // requested id when free, otherwise the next free one in the same range.
  const actorEdielId = sql<string>(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('native_utilts_err_gateway_identity',0));
    SELECT to_jsonb(min(n)::text) FROM generate_series(${Number(requestedEdielId)},54999) n
     WHERE NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=n::text)
      AND NOT EXISTS(SELECT FROM public.ediel_actor_settings x WHERE x.environment='test' AND x.ediel_id=n::text); COMMIT;`)
  // Field 203/505 are unique per issuer over time: every seed owns a fresh
  // synthetic grid-owner issuer (as in the consumption suite), never 91100.
  const issuer = sql<string>(`BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('native_utilts_consumption_issuer',0));
    SELECT to_jsonb(min(n)::text) FROM generate_series(80000,89999) n WHERE NOT EXISTS(SELECT FROM gridex_utilts_issuer.namespaces x WHERE x.registry_actor_key='SYNTHETIC-NATIVE-ISSUER:'||n::text)
     AND NOT EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.identifier_type='EdielId' AND i.identifier_value=n::text); COMMIT;`)
  vi.stubEnv('EDIEL_SMTP_FROM','native-err@example.invalid');vi.stubEnv('EDIEL_SMTP_USER','native-err@example.invalid');vi.stubEnv('EDIEL_SMTP_PASS','synthetic-only');vi.stubEnv('EDIEL_SMTP_HOST','smtp.example.invalid');vi.stubEnv('EDIEL_SMTP_PORT','587');vi.stubEnv('EDIEL_EMAIL_PROVIDER','strato')
  const ids = { company: randomUUID(), actor: randomUUID(), route: randomUUID(), profile: randomUUID(),
    customer: randomUUID(), site: randomUUID(), point: randomUUID(), grid: randomUUID(), request: randomUUID() }
  sql(`INSERT INTO public.companies(id,name,status) VALUES(${literal(ids.company)},'Synthetic native ERR gateway','active');
    INSERT INTO auth.users(id,aud,role,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
      VALUES(${literal(ids.actor)},'authenticated','authenticated',${literal(`err-${ids.actor}@example.invalid`)},now(),'{}','{}',now(),now(),false,false);
    INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES(${literal(ids.actor)},${literal(`err-${ids.actor}@example.invalid`)},'Synthetic ERR actor','active') ON CONFLICT(id) DO UPDATE SET user_status='active';
    INSERT INTO public.company_memberships(company_id,user_id,membership_role,status,accepted_at,metadata,role,is_active,joined_at,role_key) VALUES(${literal(ids.company)},${literal(ids.actor)},'operations','active',now(),'{}','member',true,now(),'operations');
    INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active) SELECT ${literal(ids.actor)},${literal(ids.company)},id,key,'allow','active',true FROM public.permissions WHERE key IN('communication.write','metering.write') AND is_active;
    INSERT INTO public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
      VALUES(${literal(ids.company)},'test','electricity',true,clock_timestamp()-interval '1 day');
    INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      VALUES(${literal(ids.company)},'test',${literal(ids.actor)},'EdielId',${literal(actorEdielId)},clock_timestamp()-interval '1 day');
    INSERT INTO public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
      VALUES(${literal(ids.company)},'test',${literal(ids.actor)},'electricity_supplier',clock_timestamp()-interval '1 day');
    INSERT INTO public.ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id)
      VALUES(${literal(ids.company)},'test','Synthetic native legal supplier',${literal(actorEdielId)},${literal(actorEdielId)});
    INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,environment_type,target_system,is_active,target_email)
      VALUES(${literal(ids.route)},${literal(ids.company)},'Native ERR ACK route','ediel_ack','bilateral_test','ediel',true,'counterparty@example.invalid');
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,payload_format,sender_ediel_id,receiver_ediel_id,application_reference,is_enabled,is_active,mailbox,smtp_host,smtp_port)
      VALUES(${literal(ids.profile)},${literal(ids.company)},${literal(ids.route)},'Native ERR ACK profile','test','edifact','edifact',${literal(actorEdielId)},${literal(issuer)},'23-DDQ-E66-T',true,true,'native-err@example.invalid','smtp.example.invalid',587);
    INSERT INTO public.customers(id,company_id,customer_number,name,customer_type) VALUES(${literal(ids.customer)},${literal(ids.company)},${literal(ids.customer)},'Synthetic','private');
    INSERT INTO public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code) VALUES(${literal(ids.grid)},${literal(ids.company)},${literal(ids.grid)},${literal(issuer)},'test',true,'active',${literal(issuer)});
    INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,site_type,status,country,facility_id,grid_owner_id)
      VALUES(${literal(ids.site)},${literal(ids.company)},${literal(ids.customer)},'Synthetic','consumption','active','SE','735999260731000007',${literal(ids.grid)});
    INSERT INTO public.metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,meter_point_id,grid_owner_id)
      VALUES(${literal(ids.point)},${literal(ids.company)},${literal(ids.customer)},${literal(ids.site)},${literal(ids.site)},'735999260731000007','735999260731000007',${literal(ids.grid)});`)
  if (linkPendingRequest) seedBillingRequest(ids)
  registerUtiltsIssuer(sql, literal, issuer, ids.actor)
  // Transport reception has its own canonical SEND actor; the original
  // business consumer retains its WRITE-only permission boundary.
  const receptionActor = await decisionUser(ids.company, ['communication.send'], randomUUID() + 'Aa1!')
  const insertSource = async (ownTransactions: UtiltsAckFixtureTransaction[], transformRaw?: (raw: string) => string) => {
    const fixture = utiltsErrGatewayFixture({ company: ids.company, receiver: actorEdielId, issuer, transactions: ownTransactions })
    // Field 203 is unique per issuer over time: each source has its own document number.
    const physical = fixture.raw_payload!.replaceAll('GRIDEX2607E66MSG001', `D${randomUUID().replaceAll('-', '').slice(0, 16)}`)
    const { id, raw, parsed } = utiltsNativeSourceFixture(transformRaw ? transformRaw(physical) : physical, randomUUID())
    const mail = await seedOriginalMailboxNative(sql, literal, { companyId: ids.company, environment: 'test', raw, parsed,
      receivedAt: '2026-10-15T20:00:00Z', smtpFrom: 'native-err@example.invalid', senderEmail: 'counterparty@example.invalid' })
    // Let the real trigger capture the unique family/date-qualified source
    // evidence; prefilled rule-pack columns would bypass that boundary.
    sql(`INSERT INTO public.ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,validation_report,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id)
      VALUES(${literal(id)},${literal(ids.company)},${literal(ids.customer)},${literal(ids.site)},${literal(ids.point)},${literal(ids.grid)},${linkPendingRequest ? literal(ids.request) : 'NULL'},'test','inbound','edifact','UTILTS','E66','received',${literal(raw)},'{}','{}','2026-10-15T20:00:00Z','{}',${literal(parsed.applicationReference)},${literal(issuer)},${literal(actorEdielId)},${literal(parsed.interchangeReference)},${literal(mail.inboundEmailMessageId)},${literal(mail.inboundEmailMessageId)});`)
    const { data, error } = await supabaseService.from('ediel_messages').select('*').eq('id', id).single()
    expect(error).toBeNull()
    expect(data?.rule_pack_snapshot).toMatchObject({ authority: 'gridex_bind_inbound_ediel_rule_pack_evidence',
      databaseRole: 'evidence_only', family: 'UTILTS', code: 'E66', effectiveDate: '2026-10-15' })
    await recordOriginalMailboxNativeReception({ ...mail, companyId: ids.company, sourceMessageId: id, actorUserId: receptionActor.id })
    // Production reception records the technical syntax decision before any
    // application response; every business reply reads that protected basis.
    await recordUtiltsTechnicalReception(data as EdielMessageRow, ids.actor)
    // The seed's own issuer has its synthetic approved issuer/mandate and a
    // reviewed history ground bound to this source (as in the consumption suite).
    seedUtiltsIssuerHistoryGround(sql, literal, id, ids.actor)
    return data as EdielMessageRow
  }
  const source = await insertSource(transactions)
  return { ids, source, insertSource, consume: (ownSource = source) => processInboundUtiltsMessage({ actorUserId: ids.actor, edielMessageId: ownSource.id }) }
}

function seedBillingRequest(ids: { request: string; company: string; customer: string; site: string; point: string; grid: string }) {
  sql(`INSERT INTO public.grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope)
    VALUES(${literal(ids.request)},${literal(ids.company)},${literal(ids.customer)},${literal(ids.site)},${literal(ids.point)},${literal(ids.grid)},'billing_underlay');`)
}

type Snapshot = {
  acks: { id: string; family: string; outcome: string; scope: string; reference: string; wire: string; process: string; company: string; operation: string; policy: Record<string, unknown>; createdAt: string; updatedAt: string }[]
  reservations: { transaction: string; disposition: string; plan: string; final: string | null; ack: string | null; series: string | null; row: Record<string, unknown> }[]
  receipts: unknown[]
  series: { transaction: string; kind: string }[]
  outbox: unknown[]
  contracts: unknown[]
}
function snapshot(source: string): Snapshot {
  return sql(`SELECT jsonb_build_object(
    'acks',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'family',message_family,'outcome',ack_outcome,'scope',parsed_payload->>'ackScope','reference',parsed_payload->>'relatedTransactionReference','wire',raw_payload,'process',process_type,'company',company_id,'operation',source_operation_id,'policy',rule_pack_snapshot,'createdAt',created_at,'updatedAt',updated_at) ORDER BY id),'[]') FROM public.ediel_messages WHERE related_message_id=${literal(source)}),
    'reservations',(SELECT coalesce(jsonb_agg(jsonb_build_object('transaction',source_transaction_id,'disposition',disposition,'plan',planned_response_type,'final',final_response_type,'ack',response_message_id,'series',persisted_series_id,'row',to_jsonb(a)) ORDER BY source_transaction_id),'[]') FROM public.ediel_ack_transaction_results a WHERE source_message_id=${literal(source)}),
    'receipts',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.source_message_id),'[]') FROM gridex_utilts_binding.receipts r WHERE source_message_id=${literal(source)}),
    'series',(SELECT coalesce(jsonb_agg(jsonb_build_object('transaction',source_transaction_reference,'kind',series_kind) ORDER BY source_transaction_reference),'[]') FROM public.meter_reading_series WHERE source_ediel_message_id=${literal(source)}),
    'outbox',(SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.id),'[]') FROM public.ediel_outbox o WHERE source_message_id=${literal(source)}),
    'contracts',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.transaction_id),'[]') FROM gridex_utilts_binding.contracts c WHERE source_message_id=${literal(source)}))`)
}
/** This direct route never stores the accepted values of a mixed file. The positive APERAK is
 * therefore withheld and a case is opened. The durable mail steps store each series and send
 * every reply, which __tests__/r4456-e66-serier.test.ts proves. */
function assertPositiveWithheld(f: Awaited<ReturnType<typeof seed>>, state: Snapshot, reference: string) {
  expect(state.acks.filter(row => row.outcome === 'positive' && row.family !== 'CONTRL')).toEqual([])
  expect(state.reservations.find(row => row.transaction === reference)).toMatchObject({ disposition: 'accepted', final: null, ack: null })
  expect(sql<unknown>(`SELECT coalesce(jsonb_agg(jsonb_build_object('company',company_id,'status',status)),'[]') FROM public.ediel_unresolved_items
    WHERE source_message_id=${literal(f.source.id)}`)).toEqual([{ company: f.ids.company, status: 'open' }])
}
function assertErrs(f: Awaited<ReturnType<typeof seed>>, state: Snapshot, references: string[]) {
  const errs = state.acks.filter(row => row.family === 'UTILTS_ERR')
  expect(errs).toHaveLength(references.length)
  expect(new Set(errs.map(row => row.id)).size).toBe(references.length)
  for (const reference of references) {
    const ack = errs.find(row => row.reference === reference)!
    expect(ack).toBeDefined()
    expect(ack.wire).toContain(`RFF+TN:${reference}'`)
    expect(ack.wire).toContain('STS+E01::260+41+E87::260')
    expect(ack.process).toBe('functional_rejection')
    expect(ack.company).toBe(f.ids.company)
    expect(ack.operation).toBe(`ediel_ack:${f.source.id}:UTILTS_ERR:${reference}`)
    expect(ack.policy).toMatchObject({ authority: 'resolveCanonicalEdielPolicy', inheritedFromSourceMessage: true, sourceMessageId: f.source.id })
    expect(state.reservations.find(row => row.transaction === reference)).toMatchObject({ disposition: 'processability_rejected', plan: 'utilts_err', final: 'utilts_err', ack: ack.id, series: null })
  }
}

it('actual canonical consumer persists two independent same-code E87 ERRs, no forbidden effects, stable retry and positive control', async () => {
  const references = ['ERR-NATIVE-SHARED-PREFIX-IDE-A', 'ERR-NATIVE-SHARED-PREFIX-IDE-B']
  const f = await seed('54340', references.map(reference => ({ reference, outcome: 'processability_rejected' })))
  expect(runUtiltsRuntimeForMessage(f.source).ackPlan.utiltsErrDetails.map(row => row.code)).toEqual(['E87', 'E87'])
  await f.consume()
  const first = snapshot(f.source.id)
  expect(first.receipts).toHaveLength(1)
  assertErrs(f, first, references)
  expect(first.acks.filter(row => row.family === 'APERAK')).toEqual([])
  expect(first.series).toEqual([])
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
  await f.consume()
  expect(snapshot(f.source.id)).toEqual(first)
  const positive = await f.insertSource([{ reference: 'ERR-NATIVE-POSITIVE', outcome: 'accepted' }])
  await f.consume(positive)
  const positiveState = snapshot(positive.id)
  expect(positiveState.reservations).toMatchObject([{ transaction: 'ERR-NATIVE-POSITIVE', disposition: 'accepted', final: 'positive_aperak' }])
  expect(positiveState.series).toHaveLength(1)
  expect(positiveState.acks.filter(row => row.family === 'UTILTS_ERR')).toEqual([])
  expect(positiveState.acks.filter(row => row.family === 'APERAK')).toMatchObject([{ outcome: 'positive', reference: 'ERR-NATIVE-POSITIVE' }])
  // U-14/ACK-03: actual committed storage/final reservation + actual renderer
  // own DM. DOC belongs to source BGM; DM must never be mistaken for source.
  const positiveAckId = positiveState.acks.find(row => row.family === 'APERAK')!.id
  const savedAck = await database.getEdielMessageById(positiveAckId)
  expect(savedAck).not.toBeNull()
  const sourceWire = tokenizeEdifact(positive.raw_payload!), ackWire = tokenizeEdifact(savedAck!.raw_payload!)
  const document = segmentComposite(sourceWire.segments.find(t => t.tag === 'BGM'), 2, sourceWire.una)[0]
  const dm = ackWire.segments.filter(t => t.tag === 'RFF').map(t => segmentComposite(t, 1, ackWire.una)).find(c => c[0] === 'DM')![1]
  expect(dm).toBeTruthy(); expect(dm).not.toBe(document)
  expect(segmentComposite(ackWire.segments.find(t => t.tag === 'DOC'), 2, ackWire.una)[0]).toBe(document)
  await expect(assertUtiltsPositiveAckAuthorityForSend(savedAck!)).resolves.toBeUndefined()
  // A caller cannot mutate the saved immutable final ACK into another wire.
  await expect(assertUtiltsPositiveAckAuthorityForSend({ ...savedAck!, raw_payload: savedAck!.raw_payload!.replace(`DM:${dm}`, `DM:${document}`) }))
    .rejects.toThrow('utilts_positive_ack_storage_unavailable')

  expect(sinks.meter).toHaveBeenCalledWith(expect.objectContaining({ companyId: f.ids.company, quantityKwh: '500' }))
})

it('SC-047 real inbound admission rejects a foreign-only object with E10 on its TN and accepts the own-tenant contrast without creating master data', async () => {
  // Removing the company filter, bypassing legal receiver/role admission or
  // creating a replacement customer/point must break this joined oracle.
  const foreign = await seed('54349', [{ reference: 'SC047-FOREIGN-SEED', outcome: 'accepted' }])
  const own = await seed('54348', [{ reference: 'SC047-OWN-SEED', outcome: 'accepted' }])
  const foreignIdentifier = '735999260731000007', ownIdentifier = '735999260731000014'
  // Prepare the two tenants before receiving either source under test. Only
  // the foreign tenant keeps the physical LOC+172 used by the rejected IDE.
  sql(`UPDATE public.metering_points SET metering_point_id=${literal(ownIdentifier)},meter_point_id=${literal(ownIdentifier)} WHERE id=${literal(own.ids.point)} AND company_id=${literal(own.ids.company)};
    UPDATE public.customer_sites SET facility_id=${literal(ownIdentifier)} WHERE id=${literal(own.ids.site)} AND company_id=${literal(own.ids.company)};`)
  const unknown = await own.insertSource([{ reference: 'SC047-FOREIGN-ONLY', outcome: 'accepted' }])
  const positive = await own.insertSource([{ reference: 'SC047-OWN-POSITIVE', outcome: 'accepted' }], raw => raw.replaceAll(foreignIdentifier, ownIdentifier))
  const masterData = () => sql(`SELECT jsonb_build_object(
    'customers',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]') FROM public.customers c WHERE c.company_id IN(${literal(own.ids.company)},${literal(foreign.ids.company)})),
    'sites',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') FROM public.customer_sites s WHERE s.company_id IN(${literal(own.ids.company)},${literal(foreign.ids.company)})),
    'points',(SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]') FROM public.metering_points p WHERE p.company_id IN(${literal(own.ids.company)},${literal(foreign.ids.company)})))`)
  const before = masterData(), foreignBefore = snapshot(foreign.source.id)
  expect(sql(`SELECT jsonb_build_object('own',(SELECT count(*) FROM public.metering_points WHERE company_id=${literal(own.ids.company)} AND metering_point_id=${literal(foreignIdentifier)}),
    'foreign',(SELECT count(*) FROM public.metering_points WHERE company_id=${literal(foreign.ids.company)} AND metering_point_id=${literal(foreignIdentifier)}))`)).toEqual({ own: 0, foreign: 1 })

  for (const source of [unknown, positive]) {
    expect(validateEdifactSyntax(source).ok).toBe(true)
    await processInboundEdielMessage({ actorUserId: own.ids.actor, edielMessageId: source.id })
    const saved = await database.getEdielMessageById(source.id)
    expect(saved).toMatchObject({ company_id: own.ids.company, tenant_resolution_status: 'tenant_resolved',
      parsed_payload: { tenantResolution: { status: 'resolved', companyId: own.ids.company, source: 'verified_legal_identity',
        evidence: expect.arrayContaining([expect.objectContaining({ companyId: own.ids.company, source: 'verified_legal_identity',
          details: expect.objectContaining({ legalActorId: own.ids.actor, legalEdielId: source.receiver_ediel_id,
            transportEdielId: source.receiver_ediel_id, roleCodes: expect.arrayContaining(['electricity_supplier']) }) })]) } } })
    await expect(requireEdielInboundLegalContext(own.ids.company, source.id)).resolves.toMatchObject({
      companyId: own.ids.company, environment: 'test', direction: 'inbound', legalActorId: own.ids.actor,
      legalEdielId: source.receiver_ediel_id, actorRole: 'electricity_supplier', transportEdielId: source.receiver_ediel_id })
    expect(saved?.validation_report).toMatchObject({ utiltsRuntime: { validation: { syntaxOk: true } } })
    const state = snapshot(source.id)
    if (source.id === unknown.id) {
      // Passing technical syntax alone is insufficient: the national guide
      // must have no blocking findings before this object's functional E10.
      expect(sql(`SELECT to_jsonb(count(*)) FROM public.ediel_messages m CROSS JOIN LATERAL jsonb_array_elements(m.validation_report#>'{utiltsRuntime,validation,issues}') issue
        WHERE m.id=${literal(source.id)} AND issue->>'severity'='error' AND issue->>'kind'<>'functional'`)).toBe(0)
      expect(saved?.validation_report).toMatchObject({ utiltsRuntime: { validation: {
        classification: 'functional_rejected', issues: expect.arrayContaining([expect.objectContaining({ kind: 'functional', utiltsErrCode: 'E10' })]) } } })
      const errs = state.acks.filter(row => row.family === 'UTILTS_ERR')
      expect(errs).toHaveLength(1)
      expect(errs[0]).toMatchObject({ company: own.ids.company, outcome: 'negative', reference: 'SC047-FOREIGN-ONLY', process: 'functional_rejection' })
      const wire = tokenizeEdifact(errs[0].wire)
      expect(wire.segments.filter(row => row.tag === 'STS' && segmentComposite(row, 1, wire.una)[0] === 'E01').map(row => segmentComposite(row, 3, wire.una)[0])).toEqual(['E10'])
      expect(wire.segments.filter(row => row.tag === 'STS' && segmentComposite(row, 1, wire.una)[0] === '7').map(row => segmentComposite(row, 3, wire.una)[0])).toEqual(['E88'])
      expect(wire.segments.filter(row => row.tag === 'RFF').map(row => segmentComposite(row, 1, wire.una)).filter(row => row[0] === 'TN')).toEqual([['TN', 'SC047-FOREIGN-ONLY']])
      expect(state.reservations).toMatchObject([{ transaction: 'SC047-FOREIGN-ONLY', disposition: 'processability_rejected', plan: 'utilts_err', final: 'utilts_err', ack: errs[0].id, series: null }])
      expect(state.series).toEqual([]); expect(state.contracts).toEqual([])
      expect(state.acks.filter(row => row.family === 'APERAK')).toEqual([])
      expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
    } else {
      expect(saved?.validation_report).toMatchObject({ utiltsRuntime: { validation: { classification: 'accepted', functionalOk: true } } })
      expect(state.acks.filter(row => row.family === 'UTILTS_ERR')).toEqual([])
      expect(state.acks.filter(row => row.family === 'APERAK')).toMatchObject([{ company: own.ids.company, outcome: 'positive', reference: 'SC047-OWN-POSITIVE' }])
      expect(state.reservations).toMatchObject([{ transaction: 'SC047-OWN-POSITIVE', disposition: 'accepted', final: 'positive_aperak' }])
      expect(state.series).toEqual([{ transaction: 'SC047-OWN-POSITIVE', kind: 'actual' }])
      expect(state.contracts).toMatchObject([{ company_id: own.ids.company }])
    }
    expect(state.acks.filter(row => row.family === 'CONTRL')).toMatchObject([{ company: own.ids.company, outcome: 'positive' }])
    expect(state.acks.every(row => row.company === own.ids.company)).toBe(true)
    expect(masterData()).toEqual(before); expect(snapshot(foreign.source.id)).toEqual(foreignBefore)
    await processInboundEdielMessage({ actorUserId: own.ids.actor, edielMessageId: source.id })
    expect(snapshot(source.id)).toEqual(state)
    expect(masterData()).toEqual(before); expect(snapshot(foreign.source.id)).toEqual(foreignBefore)
  }
})

it('actual mixed consumer keeps guide-negative and two E87 ERR ACK wire scopes separate and withholds the positive reply for values it has not stored', async () => {
  const transactions: UtiltsAckFixtureTransaction[] = [
    { reference: 'MIX-NATIVE-OK', outcome: 'accepted' }, { reference: 'MIX-NATIVE-GUIDE', outcome: 'guide_rejected' },
    { reference: 'MIX-NATIVE-ERR-A', outcome: 'processability_rejected' }, { reference: 'MIX-NATIVE-ERR-B', outcome: 'processability_rejected' },
  ]
  const f = await seed('54341', transactions)
  expect(runUtiltsRuntimeForMessage(f.source).transactionDispositions.map(row => row.disposition)).toEqual(transactions.map(row => row.outcome))
  await f.consume()
  const first = snapshot(f.source.id)
  assertErrs(f, first, ['MIX-NATIVE-ERR-A', 'MIX-NATIVE-ERR-B'])
  const aperaks = first.acks.filter(row => row.family === 'APERAK')
  expect(aperaks).toHaveLength(1)
  assertPositiveWithheld(f, first, 'MIX-NATIVE-OK')
  for (const [reference, outcome, bgm] of [['MIX-NATIVE-GUIDE', 'negative', '313']]) {
    const ack = aperaks.find(row => row.reference === reference)!
    expect(ack.outcome).toBe(outcome)
    expect(ack.wire).toContain(`BGM+${bgm}`)
    expect(ack.wire).toContain(`RFF+ACW:${reference}'`)
    expect(first.reservations.find(row => row.transaction === reference)?.ack).toBe(ack.id)
  }
  expect(first.series).toEqual([{ transaction: 'MIX-NATIVE-OK', kind: 'actual' }])
  // The existing mixed-functional consumer holds metering/billing consumption;
  // this bounded test verifies ACK separation, not full SC-044 acceptance.
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
  await f.consume()
  expect(snapshot(f.source.id)).toEqual(first)
})

it('SC-044 exact three-IDE consumer keeps only accepted data, finalizes independent guide-negative and functional responses and withholds the positive one on stable retry', async () => {
  const transactions: UtiltsAckFixtureTransaction[] = [
    { reference: 'SC044-IDE-1', outcome: 'accepted' },
    { reference: 'SC044-IDE-2', outcome: 'guide_rejected' },
    { reference: 'SC044-IDE-3', outcome: 'processability_rejected' },
  ]
  const f = await seed('54344', transactions), runtime = runUtiltsRuntimeForMessage(f.source)
  expect(runtime.validation.syntaxOk).toBe(true)
  expect(runtime.validation.issues.filter(issue => issue.kind === 'application' && !issue.lineItemReference && !issue.referenceNumber)).toEqual([])
  expect(runtime.transactionDispositions.map(row => ({ transaction: row.transactionId, disposition: row.disposition })))
    .toEqual(transactions.map(row => ({ transaction: row.reference, disposition: row.outcome })))
  await f.consume()
  const first = snapshot(f.source.id)
  expect(first.receipts).toHaveLength(1); expect(first.reservations).toHaveLength(3)
  expect(first.receipts[0]).toMatchObject({ company_id: f.ids.company, environment: 'test',
    source_message_id: f.source.id, message_code: 'E66', raw_hash: createHash('sha256').update(f.source.raw_payload!).digest('hex') })
  assertErrs(f, first, ['SC044-IDE-3'])
  const application = first.acks.filter(row => row.family === 'APERAK' || row.family === 'UTILTS_ERR')
  expect(application).toHaveLength(2); expect(new Set(application.map(row => row.id)).size).toBe(2)
  expect(application.map(row => row.reference).sort()).toEqual(['SC044-IDE-2', 'SC044-IDE-3'])
  assertPositiveWithheld(f, first, 'SC044-IDE-1')
  expect([...application.find(row => row.family === 'UTILTS_ERR')!.wire.matchAll(/RFF\+TN:([^']+)'/g)].map(match => match[1])).toEqual(['SC044-IDE-3'])
  for (const [reference, outcome, disposition, bgm] of [
    ['SC044-IDE-2', 'negative', 'guide_rejected', '313'],
  ]) {
    const ack = application.find(row => row.family === 'APERAK' && row.reference === reference)!
    expect(ack).toBeDefined(); expect(ack.outcome).toBe(outcome)
    expect(ack.wire).toContain(`BGM+${bgm}`); expect(ack.wire).toContain(`RFF+ACW:${reference}'`)
    expect([...ack.wire.matchAll(/RFF\+ACW:([^']+)'/g)].map(match => match[1])).toEqual([reference])
    expect(ack.company).toBe(f.ids.company); expect(ack.operation).toBe(`ediel_ack:${f.source.id}:APERAK:${reference}`)
    expect(ack.policy).toMatchObject({ authority: 'resolveCanonicalEdielPolicy', inheritedFromSourceMessage: true, sourceMessageId: f.source.id })
    expect(first.reservations.find(row => row.transaction === reference)).toMatchObject({
      disposition, plan: `${outcome}_aperak`, final: `${outcome}_aperak`, ack: ack.id })
  }
  const guide = application.find(row => row.reference === 'SC044-IDE-2')!
  expect(guide.wire).toContain('ERC+42::260'); expect(guide.wire).toContain('FTX+AAO++209::260')
  expect(first.reservations.find(row => row.transaction === 'SC044-IDE-2')?.series).toBeNull()
  expect(first.series).toEqual([{ transaction: 'SC044-IDE-1', kind: 'actual' }])
  const stored = () => sql<{ series: Record<string, unknown>[]; values: Record<string, unknown>[]; contracts: Record<string, unknown>[]; immutable: boolean }>(`SELECT jsonb_build_object(
    'series',(SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.id),'[]') FROM public.meter_reading_series s WHERE s.source_ediel_message_id=${literal(f.source.id)}),
    'values',(SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.source_order),'[]') FROM public.meter_reading_values v JOIN public.meter_reading_series s ON s.id=v.series_id WHERE s.source_ediel_message_id=${literal(f.source.id)}),
    'contracts',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.transaction_id),'[]') FROM gridex_utilts_binding.contracts c WHERE c.source_message_id=${literal(f.source.id)}),
    'immutable',(SELECT bool_and(s.immutable_hash=encode(extensions.digest(convert_to(s.raw_transaction::text,'UTF8'),'sha256'),'hex')) FROM public.meter_reading_series s WHERE s.source_ediel_message_id=${literal(f.source.id)}))`)
  const data = stored()
  expect(data.series).toHaveLength(1); expect(data.values).toHaveLength(1); expect(data.contracts).toHaveLength(1)
  expect(data.series[0]).toMatchObject({ company_id: f.ids.company, source_ediel_message_id: f.source.id,
    source_transaction_reference: 'SC044-IDE-1', series_kind: 'actual', external_metering_point_id: '735999260731000007',
    raw_transaction: { transactionId: 'SC044-IDE-1', disposition: 'accepted', externalMeteringPointId: '735999260731000007' } })
  expect(data.immutable).toBe(true)
  expect(data.values[0]).toMatchObject({ series_id: data.series[0].id, qualifier: '136', quantity: 500 })
  expect(data.contracts[0]).toMatchObject({ series_id: data.series[0].id, company_id: f.ids.company,
    source_message_id: f.source.id, transaction_id: 'SC044-IDE-1', contract: {
      companyId: f.ids.company, environment: 'test', messageCode: 'E66', transactionId: 'SC044-IDE-1', seriesKind: 'actual' } })
  expect(first.reservations.find(row => row.transaction === 'SC044-IDE-1')?.series).toBe(data.series[0].id)
  // SC-044 requires accepted storage and scoped responses; the positive one is proven through the durable steps. The existing mixed
  // functional hold of downstream metering/billing is outside this contract.
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
  await f.consume(); expect(snapshot(f.source.id)).toEqual(first); expect(stored()).toEqual(data)
})

for (const [actor, fault, transform] of [
  ['54345', 'UNT count', (raw: string) => raw.replace(/UNT\+\d+\+1'/, "UNT+999+1'")],
  ['54346', 'UNH/UNT reference', (raw: string) => raw.replace(/(UNT\+\d+\+)1'/, "$1OTHER'")],
] as const) it(`actual direct consumer refuses ${fault} before application responses or accepted storage on stable retry`, async () => {
  const transactions: UtiltsAckFixtureTransaction[] = [{ reference: `SYNTAX-${actor}-IDE`, outcome: 'accepted' }]
  const f = await seed(actor, transactions)
  expect(validateEdifactSyntax(f.source).ok).toBe(true)
  await f.consume()
  const control = snapshot(f.source.id)
  expect(control.series).toHaveLength(1)
  expect(control.acks.filter(row => row.family === 'APERAK')).toMatchObject([{ outcome: 'positive', reference: transactions[0].reference }])
  sinks.meter.mockClear(); sinks.bill.mockClear(); sinks.complete.mockClear()

  // Alter only the trailer after the valid fixture calculated its count. The
  // native helper changes UNB/UNZ references only; it does not repair this fault.
  // Give the new source its own physical IDE so the previously committed
  // control series cannot satisfy or obscure this syntax-refusal oracle.
  const ownTransactions: UtiltsAckFixtureTransaction[] = [{ reference: `SYNTAX-${actor}-NEW`, outcome: 'accepted' }]
  const unprocessedControl = await f.insertSource(ownTransactions)
  expect(validateEdifactSyntax(unprocessedControl).ok).toBe(true)
  expect(snapshot(unprocessedControl.id)).toMatchObject({ series: [], contracts: [], reservations: [] })
  const malformed = await f.insertSource(ownTransactions, transform)
  expect(validateEdifactSyntax(malformed).ok).toBe(false)
  expect(snapshot(malformed.id).series).toEqual([])
  // The direct business dispatcher refuses a syntax-rejected source outright;
  // production reception owns its only reply, the negative CONTRL.
  await expect(f.consume(malformed)).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  await processInboundEdielMessage({ actorUserId: f.ids.actor, edielMessageId: malformed.id })
  const first = snapshot(malformed.id)
  await processInboundEdielMessage({ actorUserId: f.ids.actor, edielMessageId: malformed.id })
  await expect(f.consume(malformed)).rejects.toThrow('utilts_initial_canonical_owner_context_mismatch')
  expect(snapshot(malformed.id)).toEqual(first)
  expect(first, 'direct syntax rejection must precede persistent accepted effects').toMatchObject({ series: [], contracts: [] })
  expect(first.outbox, 'only the negative technical CONTRL is queued').toMatchObject([{ message_family: 'CONTRL', ack_outcome: 'negative', company_id: f.ids.company }])
  expect(first.reservations.filter(row => row.disposition === 'accepted')).toEqual([])
  expect(first.acks.filter(row => row.family === 'APERAK' || row.family === 'UTILTS_ERR')).toEqual([])
  expect(first.acks.filter(row => row.family === 'CONTRL')).toMatchObject([{ outcome: 'negative', company: f.ids.company }])
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
})

it('SC-045 actual header rejection emits one message-scope U-APERAK without invented ACW or later functional effects and retries stably', async () => {
  const transactions: UtiltsAckFixtureTransaction[] = [
    { reference: 'SC045-IDE-1', outcome: 'accepted' },
    { reference: 'SC045-IDE-2', outcome: 'processability_rejected' },
  ]
  const f = await seed('54347', transactions)
  const controlRuntime = runUtiltsRuntimeForMessage(f.source)
  expect(controlRuntime.transactionDispositions.map(row => row.disposition)).toEqual(['accepted', 'processability_rejected'])
  await f.consume()
  const control = snapshot(f.source.id)
  expect(control.series).toEqual([{ transaction: 'SC045-IDE-1', kind: 'actual' }])
  assertErrs(f, control, ['SC045-IDE-2'])

  const missingTimezone = await f.insertSource(transactions, raw => {
    const headerRemoved = raw.replace(/^DTM\+735:[^\n]*\n/m, '')
    expect(headerRemoved).not.toBe(raw)
    const segments = tokenizeEdifact(headerRemoved).segments
    const count = segments.findIndex(row => row.tag === 'UNT') - segments.findIndex(row => row.tag === 'UNH') + 1
    return headerRemoved.replace(/UNT\+\d+\+1'/, `UNT+${count}+1'`)
  })
  expect(validateEdifactSyntax(missingTimezone).ok).toBe(true)
  const runtime = runUtiltsRuntimeForMessage(missingTimezone)
  expect(runtime.validation.issues.filter(issue => issue.kind === 'functional')).toEqual([])
  expect(runtime.ackPlan.aperakApplicationErrors).toMatchObject([{ ercCode: '41', fieldCode: '206' }])
  sinks.meter.mockClear(); sinks.bill.mockClear(); sinks.complete.mockClear()
  await f.consume(missingTimezone)
  const first = snapshot(missingTimezone.id)
  await f.consume(missingTimezone)
  expect(snapshot(missingTimezone.id)).toEqual(first)
  expect(first).toMatchObject({ series: [], contracts: [] })
  expect(first.reservations.filter(row => row.disposition === 'accepted')).toEqual([])
  expect(first.acks.filter(row => row.family === 'UTILTS_ERR')).toEqual([])
  const application = first.acks.filter(row => row.family === 'APERAK')
  expect(application, 'one header outcome must not become per-IDE negative APERAKs').toHaveLength(1)
  expect(application[0]).toMatchObject({ outcome: 'negative', scope: null, reference: null, company: f.ids.company,
    policy: { authority: 'resolveCanonicalEdielPolicy', inheritedFromSourceMessage: true, sourceMessageId: missingTimezone.id } })
  const technical = first.acks.filter(row => row.family === 'CONTRL')
  expect(technical).toHaveLength(1)
  expect(first.acks).toHaveLength(2)
  const queueScope = { company_id: f.ids.company, environment: 'test', source_message_id: missingTimezone.id,
    status: 'queued', attempts: 0, sent_at: null }
  expect(first.outbox).toHaveLength(2)
  expect(first.outbox).toEqual(expect.arrayContaining([
    expect.objectContaining({ ...queueScope, ediel_message_id: application[0].id, message_family: 'APERAK', ack_outcome: 'negative' }),
    expect.objectContaining({ ...queueScope, ediel_message_id: technical[0].id, message_family: 'CONTRL', ack_outcome: 'positive' }),
  ]))
  expect(application[0].wire).toContain('BGM+313'); expect(application[0].wire).toContain('ERC+41::260')
  expect(application[0].wire).toContain('FTX+AAO++206::260'); expect(application[0].wire).not.toContain('RFF+ACW:')
  expect(application[0].wire).toContain('APERAK:D:04A:UN:E5SE5A')
  const sourceDocument = segmentComposite(tokenizeEdifact(missingTimezone.raw_payload!).segments.find(t => t.tag === 'BGM'), 2, tokenizeEdifact(missingTimezone.raw_payload!).una)[0]
  expect(application[0].wire).toContain(`DOC+E66::260+${sourceDocument}'`)
  const currentReferences = [...application[0].wire.matchAll(/RFF\+DM:([^']+)'/g)].map(match => match[1])
  expect(currentReferences).toHaveLength(1); expect(currentReferences[0]).toBeTruthy()
  // Internal finalization is an implementation requirement for the same source
  // header outcome; it does not invent an original physical ACW on the wire.
  expect(first.reservations).toHaveLength(transactions.length)
  for (const reservation of first.reservations) {
    expect(reservation).toMatchObject({ disposition: 'guide_rejected', final: 'negative_aperak', ack: application[0].id, series: null })
    expect(reservation.row.finalized_at).toBeTruthy()
  }
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
})

it('committed first ERR and reservation survive an interruption before second ACK, then converge without rewriting', async () => {
  const references = ['RETRY-NATIVE-ERR-A', 'RETRY-NATIVE-ERR-B']
  const f = await seed('54342', references.map(reference => ({ reference, outcome: 'processability_rejected' })))
  const create = atomicAck.persistAtomicOutboundAck
  const interruption = vi.spyOn(atomicAck, 'persistAtomicOutboundAck').mockImplementation(async (input,authority) => {
    if (input.messageFamily === 'UTILTS_ERR' && input.parsedPayload?.relatedTransactionReference === references[1]) {
      throw Error('synthetic_interruption_before_second_err_insert')
    }
    return create(input,authority)
  })
  await expect(f.consume()).rejects.toThrow('synthetic_interruption_before_second_err_insert')
  const interrupted = snapshot(f.source.id)
  assertErrs(f, interrupted, [references[0]])
  expect(interrupted.reservations.find(row => row.transaction === references[1])).toMatchObject({ final: null, ack: null, series: null })
  expect(interrupted.series).toEqual([])
  interruption.mockRestore()
  await f.consume()
  const completed = snapshot(f.source.id)
  assertErrs(f, completed, references)
  const committed = interrupted.acks.find(row => row.family === 'UTILTS_ERR')!
  expect(completed.acks.find(row => row.id === committed.id)).toEqual(committed)
  expect(completed.reservations.find(row => row.transaction === references[0])).toEqual(interrupted.reservations.find(row => row.transaction === references[0]))
  await f.consume()
  expect(snapshot(f.source.id)).toEqual(completed)
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled(); expect(sinks.complete).not.toHaveBeenCalled()
})

it('actual canonical functional owner and native reservations qualify same/different IDE races atomically without business storage', async () => {
  const references = ['DIRECT-NATIVE-SHARED-IDE-A', 'DIRECT-NATIVE-SHARED-IDE-B']
  // The linked business object makes the real atomic owner write its reference.
  const f = await seed('54343', references.map(reference => ({ reference, outcome: 'processability_rejected' })), true)
  // Preserve the real initial owner object and its current registered witness.
  // Final native facets and reservation are produced by the actual pipeline
  // services below; no private receipt or accepted/approved row is seeded.
  const initial=await initialCanonicalUtiltsDecision(f.source)
  const issuerIdentityAuthority=readCanonicalUtiltsIssuerIdentityAuthority({decision:initial,message:f.source})??undefined,periodicReasonAuthority=readCanonicalPeriodicReasonAuthority({decision:initial,message:f.source})??undefined
  const qualified=await qualifyReceivedUtiltsStructure({message:f.source,canonicalPolicy:initial.policy,issuerIdentityAuthority,periodicReasonAuthority,runtime:runUtiltsRuntimeForMessage(f.source,{canonicalPolicy:initial.policy,issuerIdentityAuthority,periodicReasonAuthority})})
  expect(qualified.runtime.transactionDispositions.map(x=>[x.transactionId,x.disposition,x.responseType])).toEqual(references.map(id=>[id,'processability_rejected','utilts_err']))
  await recordFinalCanonicalUtiltsDecision({original:f.source,validated:f.source,initialDecision:initial,runtime:qualified.runtime})
  const contracts=await prepareUtiltsConsumptionContracts({message:f.source,runtime:qualified.runtime,policy:initial.policy,matches:[],dataRequest:null,fallback:{customerId:null,siteId:null,meteringPointId:null,gridOwnerId:null},allowConsumption:false})
  const reserved=await persistUtiltsTransactionResults({actorUserId:f.ids.actor,companyId:f.ids.company,environment:'test',sourceMessageId:f.source.id,messageCode:'E66',rawPayload:f.source.raw_payload!,contracts,transactions:buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:qualified.runtime.facts.transactions,rawSegments:qualified.runtime.facts.rawSegments,dispositions:qualified.runtime.transactionDispositions,matches:[]})})
  expect(reserved.map(x=>[x.transactionId,x.disposition,x.persistenceStatus])).toEqual(references.map(id=>[id,'processability_rejected','not_applicable']))
  const before=snapshot(f.source.id);expect(before.acks).toEqual([]);expect(before.series).toEqual([]);expect(before.contracts).toEqual([])
  expect(before.reservations.map(x=>[x.transaction,x.plan,x.final,x.series])).toEqual(references.map(id=>[id,'utilts_err',null,null]))
  const countEffects=()=>sql<{witness:number;consumption:number;created:number;atomic:number;namespace:number;series:number;attempts:number}>(`SELECT jsonb_build_object('witness',(SELECT count(*) FROM gridex_ediel_outbound_owner.witnesses WHERE company_id=${literal(f.ids.company)}),'consumption',(SELECT count(*) FROM gridex_ediel_outbound_owner.consumptions WHERE company_id=${literal(f.ids.company)}),'created',(SELECT count(*) FROM public.ediel_message_events WHERE company_id=${literal(f.ids.company)} AND event_type='created'),'atomic',(SELECT count(*) FROM gridex_ediel_ack_replay.creation_receipts WHERE company_id=${literal(f.ids.company)}),'namespace',(SELECT count(*) FROM gridex_ediel_wire_namespace.coverage WHERE company_id=${literal(f.ids.company)}),'series',(SELECT count(*) FROM public.meter_reading_series WHERE source_ediel_message_id=${literal(f.source.id)}),'attempts',(SELECT count(*) FROM gridex_ediel_transport.attempts WHERE company_id=${literal(f.ids.company)}))`)
  const effectsBefore=countEffects()
  const create = async (reference: string,outcome:'positive'|'negative'='negative') => {
    const draft = buildUtiltsErrDraft({ actorUserId: f.ids.actor, sourceMessage: f.source, messageText: 'E87', relatedTransactionReference: reference })
    return createCanonicalAckMessage({ actorUserId: f.ids.actor, sourceMessage: f.source, ackFamily: 'UTILTS_ERR', outcome, draft })
  }
  // Independent late-write failures exercise the genuine ordinary witness,
  // actual source/namespace capture and inherited native business references.
  // Source reservation stays committed; all attempted response effects roll back.
  const fault='ediel_err_atomic_fault_'+f.source.id.replaceAll('-','')
  for(const table of ['ediel_business_references','ediel_message_events']){
    sql(`CREATE FUNCTION public.${fault}()RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.company_id=${literal(f.ids.company)}::uuid THEN RAISE EXCEPTION 'native_err_atomic_late_write_failure';END IF;RETURN NEW;END$$;CREATE TRIGGER ${fault} BEFORE INSERT ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.${fault}()`)
    try{
      await expect(create(references[0])).rejects.toMatchObject({message:expect.stringContaining('native_err_atomic_late_write_failure')})
      expect(countEffects()).toEqual(effectsBefore);expect(snapshot(f.source.id)).toEqual(before)
    }finally{sql(`DROP TRIGGER ${fault} ON public.${table};DROP FUNCTION public.${fault}()`)}
  }
  const result=await Promise.all([create(references[0]),create(references[0]),create(references[1]),create(references[1])])
  expect(result[0].id).toBe(result[1].id);expect(result[2].id).toBe(result[3].id);expect(result[0].id).not.toBe(result[2].id)
  expect(result[0].raw_payload).toContain(`RFF+TN:${references[0]}'`);expect(result[2].raw_payload).toContain(`RFF+TN:${references[1]}'`)
  expect(result.every(row=>row.ack_outcome==='negative')).toBe(true)
  const after=countEffects();expect(after.witness).toBe(effectsBefore.witness+2);expect(after.consumption).toBe(effectsBefore.consumption+2);expect(after.created).toBe(effectsBefore.created+2);expect(after.atomic).toBe(effectsBefore.atomic+2);expect(after.namespace).toBe(effectsBefore.namespace+2);expect(after.series).toBe(0);expect(after.attempts).toBe(effectsBefore.attempts)
  await expect(create(references[0],'positive')).rejects.toThrow('canonical_ack_draft_physical_outcome_mismatch')
  expect((await create(references[0])).id).toBe(result[0].id);expect((await create(references[1])).id).toBe(result[2].id);expect(countEffects()).toEqual(after)
  expect(snapshot(f.source.id).acks).toHaveLength(2);expect(snapshot(f.source.id).series).toEqual([])
  sql(`UPDATE public.tenant_actor_roles SET valid_to=now() WHERE company_id=${literal(f.ids.company)} AND actor_id=${literal(f.ids.actor)}`)
  await expect(create(references[0])).rejects.toThrow();expect(countEffects()).toEqual(after)
  expect(sinks.meter).not.toHaveBeenCalled();expect(sinks.bill).not.toHaveBeenCalled();expect(sinks.complete).not.toHaveBeenCalled()
})

type Sc046Shape = 'E66-512' | 'S01-532'
// Stage attribution preserves the original native error and SQLSTATE as cause.
// The first F E66 failure did not expose its phase; no phase is inferred here.
async function sc046Consume<T>(shape: Sc046Shape, stage: string, consume: () => Promise<T>): Promise<T> {
  try { return await consume() } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String((cause as { message?: unknown })?.message ?? cause)
    const error = new Error(`SC046 ${shape} stage=${stage}: ${detail}`, { cause })
    Object.assign(error, { code: (cause as { code?: unknown })?.code })
    throw error
  }
}
function sc046MeterProjection(company: string) {
  return sql<{ normalized: Record<string, unknown>[]; links: Record<string, unknown>[] }>(`SELECT jsonb_build_object(
    'normalized',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY id),'[]') FROM public.normalized_metering_values n WHERE company_id=${literal(company)}),
    'links',(SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY id),'[]') FROM public.metering_value_sources l WHERE company_id=${literal(company)}))`)
}
async function sc046DirectMeter(company: string, actor: string, source: EdielMessageRow, reference: string, override?: Record<string, unknown>) {
  const contract = sql<Record<string, unknown>>(`SELECT contract FROM gridex_utilts_binding.contracts WHERE company_id=${literal(company)} AND source_message_id=${literal(source.id)} AND transaction_id=${literal(reference)}`)
  expect(contract).toBeTruthy()
  return supabaseService.rpc('gridex_consume_utilts_metering_v1', { p_company_id: company, p_source_message_id: source.id,
    p_transaction_id: reference, p_observation_ordinal: 0, p_actor_id: actor, p_expected_contract: override ?? contract })
}
type Sc046BusinessRows = { meter: Record<string, unknown>[]; billing: Record<string, unknown>[]; requestPayload: unknown }
function sc046BusinessRows(company: string, request: string): Sc046BusinessRows {
  return sql(`SELECT jsonb_build_object(
    'meter',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY id),'[]') FROM public.metering_values m WHERE company_id=${literal(company)}),
    'billing',(SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY id),'[]') FROM public.billing_underlays b WHERE company_id=${literal(company)}),
    'requestPayload',(SELECT response_payload FROM public.grid_owner_data_requests WHERE id=${literal(request)} AND company_id=${literal(company)}))`)
}
const sc046LiveUnderlays = (company: string) => sql<{ id: string; kwh: number }[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'kwh',total_kwh) ORDER BY id),'[]')
  FROM public.billing_underlays WHERE company_id=${literal(company)} AND status IN ('pending','received','validated','exported')`)
/** A second database session that keeps its transaction open for a while. */
function sc046Session(statement: string) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('local_native_only')
  return new Promise<{ error: string | null }>(resolve => {
    const child = execFile('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { timeout: 20000 }, (error, _out, stderr) => resolve({ error: error ? stderr : null }))
    child.stdin!.end(statement)
  })
}
async function sc046RealSinks() {
  const meter = await vi.importActual<typeof import('@/lib/metering/normalizeMeteringValues')>('@/lib/metering/normalizeMeteringValues')
  const billing = await vi.importActual<typeof import('@/lib/cis/db-data')>('@/lib/cis/db-data')
  sinks.meter.mockImplementation(meter.normalizeAndStoreMeteringValue)
  sinks.bill.mockImplementation(billing.ingestBillingUnderlay)
}
// New sources use the existing ordinary in-repo admission and mailbox surface.
// No accepted series, reservation, contract or versionState is fixture-inserted.
// E66 owns field512; S01 owns field532 and deliberately has no individual sink.
async function seedSc046(shape: Sc046Shape) {
  const f = await seed(shape === 'E66-512' ? '54352' : '54353', [{ reference: `SC046-${shape}-SEED`, outcome: 'accepted' }])
  const code = shape === 'E66-512' ? 'E66' : 'S01', receiver = f.source.receiver_ediel_id!, issuer = f.source.sender_ediel_id!
  const receptionActor = await decisionUser(f.ids.company,
    shape === 'E66-512' ? ['communication.send', 'communication.write'] : ['communication.send'], randomUUID() + 'Aa1!')
  let requestReference: string | undefined
  if (shape === 'E66-512') {
    // Only this case expects billing. Its inbound originals must refer to
    // the same accepted E73 and cover the exact independently sent period.
    seedBillingRequest(f.ids)
    sql(`INSERT INTO public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      SELECT ${literal(f.ids.actor)},${literal(f.ids.company)},id,key,'allow','active',true
      FROM public.permissions WHERE key='communication.send' AND is_active;`)
    requestReference = await seedSentE73ForUtiltsConsumption(sql, literal, {
      ...f.ids, actor: receptionActor.id, ediel: receiver, issuer,
      requestedPeriod: { from: '202606302300', until: '202606302315' },
    })
    const sentPeriod = sql<{ requestedFrom: string; requestedUntil: string }>(`SET ROLE service_role;
      SELECT coalesce(public.gridex_read_sent_e73_period_v1(${literal(f.ids.company)},${literal(f.ids.request)},'test',${literal(f.ids.actor)}),'null'::jsonb);
      RESET ROLE;`)
    expect(sentPeriod).not.toBeNull()
    expect(new Date(sentPeriod.requestedFrom).toISOString()).toBe('2026-06-30T22:00:00.000Z')
    expect(new Date(sentPeriod.requestedUntil).toISOString()).toBe('2026-06-30T22:15:00.000Z')
  } else {
    // Keep the supplier role backing the active operational profile. The
    // immutable S01 context must independently select the BRP role below.
    sql(`INSERT INTO public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from)
     SELECT ${literal(f.ids.company)},e,${literal(f.ids.actor)},'balance_responsible',clock_timestamp() FROM unnest(ARRAY['test','production']) e;`)
    sql(`UPDATE public.ediel_route_profiles SET application_reference='23-DDK-S01-S' WHERE id=${literal(f.ids.profile)} AND company_id=${literal(f.ids.company)}`)
  }
  const insert = async (label: 'NEWER' | 'OLDER' | 'NEWEST' | 'EQUAL' | 'LATEST', versionTime: string, quantity: string) => {
    const reference = `SC046-${shape}-${label}`
    const receivedAt = `2026-10-15T20:${label === 'NEWER' ? '00' : label === 'OLDER' ? '01' : label === 'NEWEST' ? '02' : '03'}:00Z`
    const template = utiltsErrGatewayFixture({ company: f.ids.company, receiver, issuer, transactions: [{ reference, outcome: 'accepted' }] })
    let raw = template.raw_payload!
      .replaceAll('GRIDEX2607E66MSG001', `D${randomUUID().replaceAll('-', '').slice(0, 16)}`)
      .replace('DTM+597:202607010020:203', `DTM+${shape === 'E66-512' ? '597' : '368'}:${versionTime}:203`)
      .replace('QTY+136:500', `QTY+136:${quantity}`)
    if (shape === 'S01-532') {
      raw = s01L359AggregateWire(raw, [{ transactionId: reference, latestUpdateDate: versionTime, quantity }])
    }
    if (requestReference) raw = raw.replace('\nIDE+', `\nRFF+ACW:${requestReference}'\nIDE+`)
    const physical = utiltsNativeSourceFixture(utiltsRecountUnt(raw), randomUUID())
    const mail = await seedOriginalMailboxNative(sql, literal, { companyId: f.ids.company, environment: 'test', raw: physical.raw,
      parsed: physical.parsed, receivedAt, smtpFrom: 'native-err@example.invalid', senderEmail: 'counterparty@example.invalid' })
    const individual = (value: string) => shape === 'E66-512' ? literal(value) : 'NULL'
    sql(`INSERT INTO public.ediel_messages(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,environment,direction,message_standard,message_family,message_code,status,raw_payload,parsed_payload,validation_report,message_received_at,execution_context_snapshot,application_reference,sender_ediel_id,receiver_ediel_id,interchange_reference,inbound_email_message_id,mailbox_message_id)
      VALUES(${literal(physical.id)},${literal(f.ids.company)},${individual(f.ids.customer)},${individual(f.ids.site)},${individual(f.ids.point)},${individual(f.ids.grid)},'test','inbound','edifact','UTILTS',${literal(code)},'received',${literal(physical.raw)},'{}','{}',${literal(receivedAt)},'{}',${literal(physical.parsed.applicationReference)},${literal(issuer)},${literal(receiver)},${literal(physical.parsed.interchangeReference)},${literal(mail.inboundEmailMessageId)},${literal(mail.inboundEmailMessageId)});`)
    const { data, error } = await supabaseService.from('ediel_messages').select('*').eq('id', physical.id).single()
    expect(error).toBeNull()
    expect(data?.rule_pack_snapshot).toMatchObject({ authority: 'gridex_bind_inbound_ediel_rule_pack_evidence',
      databaseRole: 'evidence_only', family: 'UTILTS', code, effectiveDate: '2026-10-15' })
    const source = data as EdielMessageRow
    await recordOriginalMailboxNativeReception({ ...mail, companyId: f.ids.company, sourceMessageId: physical.id, actorUserId: receptionActor.id })
    await recordUtiltsTechnicalReception(source, f.ids.actor)
    seedUtiltsIssuerHistoryGround(sql, literal, physical.id, f.ids.actor)
    return { source, reference }
  }
  return { ...f, insert }
}
async function assertSc046Positive(source: EdielMessageRow, reference: string, company: string) {
  const state = snapshot(source.id), own = state.acks.filter(row => row.family === 'APERAK' && row.reference === reference)
  expect(own).toHaveLength(1)
  expect(state.acks.filter(row => row.family === 'UTILTS_ERR')).toEqual([])
  expect(own[0]).toMatchObject({ outcome: 'positive', scope: 'transaction', company,
    operation: `ediel_ack:${source.id}:APERAK:${reference}`,
    policy: { authority: 'resolveCanonicalEdielPolicy', inheritedFromSourceMessage: true, sourceMessageId: source.id } })
  expect(own[0].wire).toContain('BGM+312')
  expect(own[0].wire).toContain(`RFF+ACW:${reference}'`)
  expect(state.reservations).toMatchObject([{ transaction: reference, disposition: 'accepted', plan: 'positive_aperak', final: 'positive_aperak', ack: own[0].id }])
  expect(state.reservations).toHaveLength(1); expect(state.contracts).toHaveLength(1)
  expect(state.reservations[0].row).toMatchObject({ company_id: company, environment: 'test', source_message_id: source.id,
    persistence_status: 'persisted', persistence_error: null, issue_codes: [] })
  expect(state.reservations[0].series).toBe((state.contracts[0] as { series_id: string }).series_id)
  expect(state.reservations[0].series).toEqual(expect.any(String))
  const saved = await database.getEdielMessageById(own[0].id)
  expect(saved).not.toBeNull(); expect(saved?.environment).toBe(source.environment)
  const originalWire = tokenizeEdifact(source.raw_payload!), ackWire = tokenizeEdifact(saved!.raw_payload!)
  const document = segmentComposite(originalWire.segments.find(segment => segment.tag === 'BGM'), 2, originalWire.una)[0]
  expect(segmentComposite(ackWire.segments.find(segment => segment.tag === 'DOC'), 2, ackWire.una)[0]).toBe(document)
  const dm = ackWire.segments.filter(segment => segment.tag === 'RFF').map(segment => segmentComposite(segment, 1, ackWire.una)).find(c => c[0] === 'DM')![1]
  expect(dm).toBeTruthy(); expect(dm).not.toBe(document)
  await expect(assertUtiltsPositiveAckAuthorityForSend(saved!)).resolves.toBeUndefined()
  expect(state.outbox.some(row => JSON.stringify(row).includes('UTILTS_ERR'))).toBe(false)
  return state
}
it.each(['E66-512', 'S01-532'] as const)('SC046 %s older-last keeps newer data, stores its positive ACK without ERR and retries without rebilling', async shape => {
  const f = await seedSc046(shape)
  await sc046RealSinks()
  const newer = await f.insert('NEWER', '202607010040', '500')
  const first = await sc046Consume(shape, 'NEWER', () => f.consume(newer.source))
  await assertSc046Positive(newer.source, newer.reference, f.ids.company)
  const businessBefore = sc046BusinessRows(f.ids.company, f.ids.request)
  if (shape === 'E66-512') {
    expect(businessBefore.meter).toHaveLength(1); expect(businessBefore.billing).toHaveLength(1)
    expect(first.matchedDataRequest?.id).toBe(f.ids.request)
    expect(first.ingestedMeterValueIds).toHaveLength(1)
    expect(businessBefore.meter[0]).toMatchObject({ id: first.ingestedMeterValueIds?.[0], value_kwh: 500,
      company_id: f.ids.company, customer_id: f.ids.customer, site_id: f.ids.site, metering_point_id: f.ids.point, grid_owner_id: f.ids.grid })
    expect(businessBefore.billing[0]).toMatchObject({ id: first.billingUnderlayId, total_kwh: 500, company_id: f.ids.company })
  } else {
    await expect(requireEdielInboundLegalContext(f.ids.company, newer.source.id)).resolves.toMatchObject({
      companyId: f.ids.company, environment: 'test', direction: 'inbound', legalActorId: f.ids.actor,
      legalEdielId: newer.source.receiver_ediel_id, actorRole: 'balance_responsible',
    })
    expect(businessBefore.meter).toEqual([]); expect(businessBefore.billing).toEqual([])
    expect(first.ingestedMeterValueIds ?? []).toEqual([]); expect(first.billingUnderlayId ?? null).toBeNull()
  }
  const newerSeriesBefore = sql<Record<string, unknown>>(`SELECT to_jsonb(s) FROM public.meter_reading_series s WHERE source_ediel_message_id=${literal(newer.source.id)} AND company_id=${literal(f.ids.company)}`)
  expect(newerSeriesBefore).toMatchObject({ is_current: true, series_kind: shape === 'E66-512' ? 'actual' : 'aggregate' })
  sinks.meter.mockClear(); sinks.bill.mockClear()
  // Older512/532 is still after its own quarter/month delivery-period end. Arrival order is
  // the only difference from an otherwise accepted version, not a guide fault.
  const older = await f.insert('OLDER', '202607010020', '7')
  expect(Date.parse(older.source.message_received_at ?? '')).toBeGreaterThan(Date.parse(newer.source.message_received_at ?? ''))
  await sc046Consume(shape, 'OLDER', () => f.consume(older.source))
  const oldState = await assertSc046Positive(older.source, older.reference, f.ids.company)
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled()
  expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(businessBefore)
  expect(sql(`SELECT to_jsonb(s) FROM public.meter_reading_series s WHERE source_ediel_message_id=${literal(newer.source.id)} AND company_id=${literal(f.ids.company)}`)).toEqual(newerSeriesBefore)
  const versions = () => sql<{ transaction: string; current: boolean; registrationAbsent: boolean; latestAbsent: boolean; ownTime: boolean; value: string }[]>(`SELECT jsonb_agg(jsonb_build_object(
    'transaction',s.source_transaction_reference,'current',s.is_current,'registrationAbsent',s.registration_date IS NULL,'latestAbsent',s.latest_update_date IS NULL,
    'ownTime',coalesce(s.latest_update_date,s.registration_date)=CASE WHEN s.source_transaction_reference=${literal(newer.reference)} THEN ${literal(shape === 'S01-532' ? '2026-06-30T23:40:00Z' : '2026-06-30T22:40:00Z')}::timestamptz WHEN s.source_transaction_reference=${literal(older.reference)} THEN ${literal(shape === 'S01-532' ? '2026-06-30T23:20:00Z' : '2026-06-30T22:20:00Z')}::timestamptz ELSE ${literal(shape === 'S01-532' ? '2026-07-01T00:00:00Z' : '2026-06-30T23:00:00Z')}::timestamptz END,
    'value',(SELECT v.quantity::text FROM public.meter_reading_values v WHERE v.series_id=s.id ORDER BY source_order LIMIT 1)) ORDER BY s.source_transaction_reference)
    FROM public.meter_reading_series s WHERE s.company_id=${literal(f.ids.company)}`)
  expect(versions()).toEqual(expect.arrayContaining([
    { transaction: newer.reference, current: true, registrationAbsent: shape === 'S01-532', latestAbsent: shape === 'E66-512', ownTime: true, value: '500' },
    { transaction: older.reference, current: false, registrationAbsent: shape === 'S01-532', latestAbsent: shape === 'E66-512', ownTime: true, value: '7' },
  ]))
  expect(versions()).toHaveLength(2)
  expect(sql(`SELECT parsed_payload#>'{normalizedMeteringPayload,utiltsTransactionPersistenceResults}' FROM public.ediel_messages WHERE id=${literal(older.source.id)}`))
    .toMatchObject([{ transactionId: older.reference, disposition: 'accepted', responseType: 'positive_aperak', persistenceStatus: 'persisted', versionState: 'late_older_history' }])
  await sc046Consume(shape, 'OLDER_RETRY', () => f.consume(older.source))
  expect(await assertSc046Positive(older.source, older.reference, f.ids.company)).toEqual(oldState)
  expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(businessBefore)
  expect(versions()).toHaveLength(2)
  expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled()
  // A genuinely newer correction remains applicable: this is not a blanket
  // no-op for every source that happens to arrive after the first one.
  const newest = await f.insert('NEWEST', '202607010100', '11')
  expect(Date.parse(newest.source.message_received_at ?? '')).toBeGreaterThan(Date.parse(older.source.message_received_at ?? ''))
  if (shape === 'E66-512') {
    // Catch a blanket bypass of old content guards: persist the genuine newest
    // head through the real processor, but a corrupted old business row must
    // refuse correction without meter/normalized/billing/lineage side effects.
    sql(`UPDATE public.metering_values SET value_kwh=501 WHERE company_id=${literal(f.ids.company)} AND is_current`)
    const corrupt = sc046BusinessRows(f.ids.company, f.ids.request), projection = sc046MeterProjection(f.ids.company)
    try {
      await expect(sc046Consume(shape, 'NEWEST_OLD_METER_CORRUPT', () => f.consume(newest.source)))
        .rejects.toThrow(/stage=NEWEST_OLD_METER_CORRUPT: .*utilts_consumption_existing_metering_conflict/)
      expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrupt)
      expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    } finally { sql(`UPDATE public.metering_values SET value_kwh=500 WHERE company_id=${literal(f.ids.company)} AND is_current`) }
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(businessBefore)
    // The committed protected head above can retry; a tampered normalized old
    // row must still pass its OWN checker before the quantity-changing branch.
    sql(`UPDATE public.normalized_metering_values SET quantity_kwh=501 WHERE company_id=${literal(f.ids.company)} AND revision_status='current'`)
    const normalizedCorrupt = sc046MeterProjection(f.ids.company)
    try {
      const refused = await sc046DirectMeter(f.ids.company, f.ids.actor, newest.source, newest.reference)
      expect(refused.error?.message).toContain('utilts_consumption_existing_normalized_conflict')
      expect(sc046MeterProjection(f.ids.company)).toEqual(normalizedCorrupt)
      expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(businessBefore)
    } finally { sql(`UPDATE public.normalized_metering_values SET quantity_kwh=500 WHERE company_id=${literal(f.ids.company)} AND revision_status='current'`) }
  }
  const newestResult = await sc046Consume(shape, 'NEWEST', () => f.consume(newest.source))
  await assertSc046Positive(newest.source, newest.reference, f.ids.company)
  expect(versions().filter(row => row.current).map(row => row.transaction)).toEqual([newest.reference])
  expect(versions()).toHaveLength(3)
  expect(versions().find(row => row.transaction === newest.reference)).toMatchObject({ current: true, ownTime: true, value: '11' })
  expect(snapshot(older.source.id)).toEqual(oldState)
  if (shape === 'S01-532') {
    expect(sc046BusinessRows(f.ids.company, f.ids.request).meter).toEqual([])
    expect(sc046BusinessRows(f.ids.company, f.ids.request).billing).toEqual([])
    expect(sinks.meter).not.toHaveBeenCalled(); expect(sinks.bill).not.toHaveBeenCalled()
  } else {
    expect(sinks.meter).toHaveBeenCalled(); expect(sinks.bill).toHaveBeenCalled()
    // Genuine atomic revision and projection effects, not merely sink calls.
    const corrected = sc046BusinessRows(f.ids.company, f.ids.request), projection = sc046MeterProjection(f.ids.company)
    const current = corrected.meter.filter(row => row.is_current)
    expect(corrected.meter).toHaveLength(2); expect(current).toHaveLength(1)
    expect(current[0]).toMatchObject({ id: newestResult.ingestedMeterValueIds?.[0], value_kwh: 11, company_id: f.ids.company,
      previous_value_id: businessBefore.meter[0].id, revision_number: 2, source_ediel_message_id: newest.source.id,
      source_transaction_reference: newest.reference, revision_status: 'current', value_status: 'current' })
    expect(corrected.meter.find(row => row.id === businessBefore.meter[0].id)).toMatchObject({ value_kwh: 500,
      is_current: false, revision_status: 'replaced', value_status: 'replaced', replaced_by_value_id: current[0].id })
    expect(projection.normalized).toHaveLength(2)
    expect(projection.normalized.filter(row => row.revision_status === 'current')).toMatchObject([{ quantity_kwh: 11,
      source_metering_value_id: current[0].id, source_message_id: newest.source.id, company_id: f.ids.company,
      previous_value_id: businessBefore.meter[0].id, revision_number: 2 }])
    expect(projection.normalized.find(row => row.source_metering_value_id === businessBefore.meter[0].id))
      .toMatchObject({ quantity_kwh: 500, revision_status: 'replaced', replaced_by_value_id: current[0].id })
    expect(projection.links).toHaveLength(2)
    expect(projection.links).toEqual(expect.arrayContaining([expect.objectContaining({ metering_value_id: current[0].id,
      source_ediel_message_id: newest.source.id, source_transaction_reference: newest.reference, company_id: f.ids.company })]))
    expect(corrected.billing).toHaveLength(2)
    expect(corrected.billing.find(row => row.id === newestResult.billingUnderlayId)).toMatchObject({ total_kwh: 11, company_id: f.ids.company })
    // Exactly one live underlay for the days: the corrected quantity. The first
    // one is kept as history and names its replacement.
    expect(sc046LiveUnderlays(f.ids.company)).toEqual([{ id: newestResult.billingUnderlayId, kwh: 11 }])
    expect(corrected.billing.find(row => row.id === businessBefore.billing[0].id)).toMatchObject({ total_kwh: 500, status: 'failed',
      billing_block_reason: 'billing_underlay_replaced', metadata: { billing_replacement: { state: 'replaced', byUnderlayId: newestResult.billingUnderlayId, reason: 'newer_metering_values' } } })
    const newestState = await assertSc046Positive(newest.source, newest.reference, f.ids.company)
    await sc046Consume(shape, 'NEWEST_RETRY', () => f.consume(newest.source))
    expect(await assertSc046Positive(newest.source, newest.reference, f.ids.company)).toEqual(newestState)
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    // The same qualified source uses one current revision under concurrent
    // direct retries; the incumbent native cohort owns these local RPCs.
    const concurrentRetries = await Promise.all([0, 1].map(() =>
      sc046DirectMeter(f.ids.company, f.ids.actor, newest.source, newest.reference)))
    expect(concurrentRetries.map(result => result.error)).toEqual([null, null])
    expect(concurrentRetries.map(result => (result.data as { id: string }).id)).toEqual([current[0].id, current[0].id])
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    // Late history was never applied. An already applied source can replay
    // its immutable receipt as replaced history without adding lineage.
    const late = await sc046DirectMeter(f.ids.company, f.ids.actor, older.source, older.reference)
    expect(late.error?.message).toContain('utilts_consumption_late_history')
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    const applied = await sc046DirectMeter(f.ids.company, f.ids.actor, newer.source, newer.reference)
    expect(applied.error).toBeNull()
    expect(applied.data).toMatchObject({
      id: businessBefore.meter[0].id, value_kwh: 500, source_ediel_message_id: newer.source.id,
      source_transaction_reference: newer.reference, is_current: false,
      revision_status: 'replaced', replaced_by_value_id: current[0].id,
    })
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    // Flipping the late row's mutable flag cannot mint current birth.
    sql(`UPDATE public.meter_reading_series SET is_current=true WHERE source_ediel_message_id=${literal(older.source.id)} AND company_id=${literal(f.ids.company)}`)
    try {
      expect((await sc046DirectMeter(f.ids.company, f.ids.actor, older.source, older.reference)).error?.message).toContain('utilts_consumption_late_history')
      expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
      expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    } finally { sql(`UPDATE public.meter_reading_series SET is_current=false WHERE source_ediel_message_id=${literal(older.source.id)} AND company_id=${literal(f.ids.company)}`) }
    // Caller-supplied foreign attribution is never protected correction input.
    const ownContract = sql<Record<string, unknown>>(`SELECT contract FROM gridex_utilts_binding.contracts WHERE source_message_id=${literal(newest.source.id)} AND transaction_id=${literal(newest.reference)}`)
    expect((await sc046DirectMeter(f.ids.company, f.ids.actor, newest.source, newest.reference,
      { ...ownContract, companyId: randomUUID() })).error?.message).toContain('utilts_consumption_returned_contract_changed')
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
    // Equal own version time with different quantity must refuse, even though
    // canonical persistence accepts that source and exposes a current series.
    const equal = await f.insert('EQUAL', '202607010100', '13')
    await expect(sc046Consume(shape, 'EQUAL_TIME_DIFFERENT_QUANTITY', () => f.consume(equal.source)))
      .rejects.toThrow(/stage=EQUAL_TIME_DIFFERENT_QUANTITY: .*utilts_consumption_correction_not_newer/)
    expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(corrected)
    expect(sc046MeterProjection(f.ids.company)).toEqual(projection)
  }
})

// r443: concurrent corrections and exports of one billing underlay. Every message is received,
// validated and metered by the real processor first; only the billing steps overlap.
async function sc046Received(f: Awaited<ReturnType<typeof seedSc046>>, label: 'NEWER' | 'NEWEST' | 'LATEST', versionTime: string, quantity: string) {
  const message = await f.insert(label, versionTime, quantity)
  sinks.bill.mockResolvedValueOnce(null)
  await sc046Consume('E66-512', label, () => f.consume(message.source))
  const contract = sql<Record<string, unknown>>(`SELECT contract FROM gridex_utilts_binding.contracts WHERE company_id=${literal(f.ids.company)} AND source_message_id=${literal(message.source.id)}`)
  return { ...message, contract, bill: () => supabaseService.rpc('gridex_consume_utilts_billing_v1', { p_company_id: f.ids.company,
    p_source_message_id: message.source.id, p_actor_id: f.ids.actor, p_expected_contracts: [contract] } as never) as unknown as PromiseLike<{ data: { id: string; status: string } | null; error: { message: string } | null }> }
}
const sc046Tasks = (company: string) => sql<{ reason: string; was: number; now: number }[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('reason',metadata->>'reason','was',metadata->'existingKwh','now',metadata->'correctedKwh')),'[]')
  FROM public.customer_operation_tasks WHERE company_id=${literal(company)} AND task_type='billing_underlay_correction_review'`)

/** A whole-month underlay registered by a person before the grid owner's reading arrives. */
function sc046Import(f: Awaited<ReturnType<typeof seedSc046>>) {
  const id = randomUUID()
  sql(`INSERT INTO public.billing_underlays(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,grid_owner_id,underlay_year,underlay_month,status,total_kwh,source_system)
    VALUES(${literal(id)},${literal(f.ids.company)},${literal(f.ids.customer)},${literal(f.ids.site)},${literal(f.ids.site)},${literal(f.ids.point)},${literal(f.ids.grid)},2026,7,'validated',500,'manual')`)
  return id
}

it('SC046 a reading for an exported underlay is stored with its positive APERAK, the underlay keeps its quantity and status but is held from a second export, and a person gets one task', async () => {
  const f = await seedSc046('E66-512')
  await sc046RealSinks()
  const exported = sc046Import(f)
  sql(`INSERT INTO public.partner_exports(company_id,customer_id,site_id,metering_point_id,billing_underlay_id,export_kind,target_system,adapter_key,payload_version)
    VALUES(${literal(f.ids.company)},${literal(f.ids.customer)},${literal(f.ids.site)},${literal(f.ids.point)},${literal(exported)},'billing_underlay','billing_partner','gridex_billing_partner_v1','billing_export_item_v4c')`)
  const exportedRow = () => sql<Record<string, unknown>>(`SELECT to_jsonb(b) FROM public.billing_underlays b WHERE id=${literal(exported)}`)
  const before = exportedRow()
  const newer = await f.insert('NEWER', '202607010040', '11')
  const result = await sc046Consume('E66-512', 'NEWER_AFTER_EXPORT', () => f.consume(newer.source))
  const state = await assertSc046Positive(newer.source, newer.reference, f.ids.company)
  const rows = sc046BusinessRows(f.ids.company, f.ids.request)
  expect(rows.meter).toMatchObject([{ value_kwh: 11, is_current: true }])
  expect(rows.billing.find(row => row.id === result.billingUnderlayId)).toMatchObject({ total_kwh: 11, status: 'failed', billing_block_reason: 'billing_underlay_awaiting_month' })
  // Only the hold is new: the old quantity may not be exported again if this export is cancelled.
  const held = exportedRow()
  expect(held).toEqual({ ...before, billing_block_reason: 'billing_underlay_correction_review_required', readiness_status: 'blocked', updated_at: expect.any(String),
    metadata: { billing_correction_review: { underlayId: result.billingUnderlayId, previousStatus: 'validated', previousReadiness: 'not_checked', at: expect.any(String) } } })
  expect(sc046LiveUnderlays(f.ids.company)).toEqual([{ id: exported, kwh: 500 }])
  expect(sc046Tasks(f.ids.company)).toEqual([{ reason: 'exported', was: 500, now: 11 }])
  await sc046Consume('E66-512', 'NEWER_AFTER_EXPORT_RETRY', () => f.consume(newer.source))
  expect(await assertSc046Positive(newer.source, newer.reference, f.ids.company)).toEqual(state)
  expect(sc046BusinessRows(f.ids.company, f.ids.request).billing).toEqual(rows.billing)
  expect(exportedRow()).toEqual(held)
  expect(sc046Tasks(f.ids.company)).toHaveLength(1)
})

it('SC046 two newer corrections billed at once leave one live underlay with the newest quantity', async () => {
  const f = await seedSc046('E66-512')
  await sc046RealSinks()
  const newer = await f.insert('NEWER', '202607010040', '500')
  await sc046Consume('E66-512', 'NEWER', () => f.consume(newer.source))
  const newest = await sc046Received(f, 'NEWEST', '202607010100', '11')
  const latest = await sc046Received(f, 'LATEST', '202607010120', '12')
  const results = await Promise.all([newest.bill(), latest.bill(), newest.bill(), latest.bill()])
  expect(results.map(result => result.error)).toEqual([null, null, null, null])
  expect(results[0].data!.id).toBe(results[2].data!.id); expect(results[1].data!.id).toBe(results[3].data!.id)
  expect(sc046LiveUnderlays(f.ids.company)).toEqual([{ id: results[1].data!.id, kwh: 12 }])
  expect(sc046BusinessRows(f.ids.company, f.ids.request).billing).toHaveLength(3)
  expect(sc046Tasks(f.ids.company)).toEqual([])
})

it.each(['export first', 'correction first'] as const)('SC046 a correction during an export, %s: the days are billed once and the message is kept', async order => {
  const f = await seedSc046('E66-512')
  await sc046RealSinks()
  const imported = sc046Import(f)
  // The whole-month import is only partly covered by the received quarter, so
  // without an export it leaves the ready ones; with one it keeps its status and quantity. Both are held.
  const newer = await sc046Received(f, 'NEWER', '202607010040', '11')
  const exporting = `INSERT INTO public.partner_exports(company_id,customer_id,site_id,metering_point_id,billing_underlay_id,export_kind,target_system,adapter_key,payload_version)
    VALUES(${literal(f.ids.company)},${literal(f.ids.customer)},${literal(f.ids.site)},${literal(f.ids.point)},${literal(imported)},'billing_underlay','billing_partner','gridex_billing_partner_v1','billing_export_item_v4c');`
  const pause = () => new Promise(resolve => setTimeout(resolve, 500))
  if (order === 'export first') {
    const session = sc046Session(`BEGIN;${exporting}SELECT pg_sleep(2);COMMIT;`)
    await pause()
    const result = await newer.bill()
    expect((await session).error).toBeNull(); expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ status: 'failed' })
    expect(sql(`SELECT to_jsonb(b) FROM public.billing_underlays b WHERE id=${literal(imported)}`)).toMatchObject({ status: 'validated', total_kwh: 500, billing_block_reason: 'billing_underlay_correction_review_required' })
    expect(sc046Tasks(f.ids.company)).toEqual([{ reason: 'exported', was: 500, now: 11 }])
  } else {
    const session = sc046Session(`BEGIN;SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);SET LOCAL ROLE service_role;
      SELECT (public.gridex_consume_utilts_billing_v1(${literal(f.ids.company)},${literal(newer.source.id)},${literal(f.ids.actor)},${literal([newer.contract])})).id;SELECT pg_sleep(2);COMMIT;`)
    await pause()
    const exported = await sc046Session(exporting)
    expect((await session).error).toBeNull()
    expect(exported.error).toContain('billing_underlay_correction_review_required')
    expect(sc046Tasks(f.ids.company)).toEqual([{ reason: 'partial', was: 500, now: 11 }])
  }
  // One live underlay for the days in both orders, and a retry changes nothing.
  expect(sc046LiveUnderlays(f.ids.company)).toEqual([{ id: imported, kwh: 500 }])
  const before = sc046BusinessRows(f.ids.company, f.ids.request)
  expect((await newer.bill()).error).toBeNull()
  expect(sc046BusinessRows(f.ids.company, f.ids.request)).toEqual(before)
  expect(sc046Tasks(f.ids.company)).toHaveLength(1)
})
