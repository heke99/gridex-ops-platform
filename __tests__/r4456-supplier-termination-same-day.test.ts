// r4456: SV.07, NY.47, J03, R5.02, T26, NY.13, T17, PM.11, NY.15
// Bolaget häver ett uttagsavtal: Z08H samma dag, aldrig efter hävningsdagen, och dagen efter bara med en
// skriven orsak. Proven går mot hela databasen i PGlite med appens roller och en ställd klocka. Inget sänds.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A, approvedBrp, archiveContractSource, archiveRescission, B, call, createRegisteredSupplyDatabase, GRID, marketMidnight, masterdataClaims, must, registerTermination, reviewContractSource,
  reviewRescission, SAME_DAY_MIGRATION, seedRunningSupply, sha256, type Tenant,
} from './helpers/registeredSupplyBasisFixture'
import { selectedInvoiceeFact } from './fixtures/prodat-ud'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, send: vi.fn(), writes: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const service = (await import('./helpers/registeredSupplyBasisFixture')).serviceBridge(() => io.db, true, () => io.writes)
  // Motpartens beredskap (väg och certifikat) har egna prov.
  const ready = { select: () => ready, eq: () => ready, limit: async () => ({ data: [{ can_use_for_prodat: true }], error: null }) }
  return { supabaseService: { ...service, from: (table: string) => table === 'actor_readiness_status' ? ready : service.from(table) } }
})
// Utskicket går genom den riktiga utkorgen och spärren före sändning. Bara SMTP och kontrollerna av väg, takt och bolagsläge är ersatta.
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.send }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/ediel/transport/smtpThrottle', () => ({ takeEdielSmtpToken: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ ok: true, fingerprint: 'syntetisk' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
// Behörigheten i appen, bolagets avsändaridentitet och kundläsningen har egna prov.
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<typeof import('@/lib/ediel/tenant/tenantEdielIdentity')>(), resolveCanonicalTenantEdielIdentity: async () => ({ legalEdielId: A.supplier, transportEdielId: A.supplier }) }))
vi.mock('@/lib/ediel/production/contractInvoicee', () => ({ readContractInvoicee: async () => ({ invoicee: null, fact: selectedInvoiceeFact(A.pointId, A.company, '9', '199001011234', ['Provgatan 1'], 'SE2', '12345', 'Provstad') }) }))
vi.mock('@/lib/cis/db-shared', async original => ({
  ...await original<typeof import('@/lib/cis/db-shared')>(),
  getCustomerExportContext: async (params: { companyId: string; customerId: string; actorUserId: string; asOf: string; environment: 'test' }) => {
    const { prepareCustomerMasterdataSource } = await import('@/lib/ediel/production/customerMasterdataSource')
    return {
      companyId: A.company, tenantIssues: [], contacts: [], contract: null, customerLifeEvent: null,
      customer: { id: A.customer, company_id: A.company, personal_number: '199001011234', full_name: 'Syntetisk Kund' },
      site: { id: A.site, company_id: A.company, customer_id: A.customer, facility_id: A.pointId, street: 'Provgatan 1', postal_code: '12345', city: 'Provstad', country: 'SE' },
      meteringPoint: { id: A.point, company_id: A.company, customer_id: A.customer, site_id: A.site, ediel_metering_point_id: A.pointId, meter_point_id: A.pointId, grid_area_code: GRID.area, grid_owner_ediel_id: GRID.ediel },
      customerMasterdata: await prepareCustomerMasterdataSource(params),
    }
  },
}))

import { correctSupplierTerminationKind, registerSupplierTerminationWithdrawal, type SupplierTerminationFacts } from '@/lib/customer-contracts/terminationGridNotice'
import { complaintBlockRule } from '@/lib/customer-legal/complaintBlock'
import { mandateActionDay, rescissionActionDay } from '@/lib/customer-legal/complaintReviewDay'
import { recordDisconnectionReview, type DisconnectionReviewInput } from '@/lib/customer-legal/disconnectionReview'
import { readSupplyRescissionMandate } from '@/lib/ediel/production/supplyRescissionOperation'
import { evaluateOwnSendWindow } from '@/lib/ediel/rulebook/ownSendWindow'

const TERMINATED = '2027-01-05T16:20:00+01:00', LAST_DAY = '2027-01-20', GROUND = 'Väsentligt kontraktsbrott', SOURCE = 'Nätföretagets besked'
const OWNER = '26700000-0000-4000-8000-000000000030', PROFILE = '26700000-0000-4000-8000-000000000031'
let db: PGlite
const rows = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const at = (time: string) => vi.setSystemTime(new Date(time))
/** Börjar om provet med databasens klocka på en annan tid. */
const restart = async (time: string) => { await db.exec('rollback'); at(time); await db.exec('begin') }
async function asOwner(work: () => Promise<unknown>) {
  await db.exec('set local session_replication_role = replica')
  await work()
  await db.exec('set local session_replication_role = origin')
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(TERMINATED) })
  db = await createRegisteredSupplyDatabase(); io.db = db
  // Schemafångsten saknar de interna utlösarna. Sändningsstoppets två läses ur sina migreringar, så att de är på som i drift.
  for (const file of ['20260903160000_ediel_send_lock_state_convergence.sql', '20260903161000_ediel_send_lock_release_requeues_outbox.sql']) {
    await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8').match(/^create or replace function private\.[\s\S]*?^\$\$;$/m)![0])
  }
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into public.grid_owners(id, name, owner_code, ediel_id) values ($1, 'Syntetiskt nät', 'SYN', $2)`, [OWNER, GRID.ediel])
  await db.query(`update public.metering_points set grid_owner_id = $1, product_direction = 'consumption'`, [OWNER])
  await db.query(`update public.customer_contracts set energy_direction = 'consumption'`)
  await db.exec('set session_replication_role = origin')
  await Promise.all([import('@/lib/ediel/production/supplyRescissionOperation'), import('@/lib/ediel/intent/renderers/supplyRescission')])
}, 300_000)
afterAll(async () => { await db?.close(); vi.useRealTimers() })
beforeEach(async () => { at(TERMINATED); await db.exec('begin') })
afterEach(async () => { io.writes = false; await db.exec('rollback') })

const RESCISSION: SupplierTerminationFacts = { kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false }
/** Prövningen av klagomål och tvist, registrerad som handläggaren gör det. Den görs på uppsägningsdagen och gäller åtgärdsdagen. */
const complaintReview = (actionOn: string, assessedOn: string, t = A, changes: Partial<DisconnectionReviewInput> = {}) => recordDisconnectionReview({
  companyId: t.company, customerId: t.customer, contractId: t.contract, meteringPointId: t.point, actorUserId: t.registrar, matter: GROUND, municipalityCode: '0180', actionOn, assessedOn,
  source: 'Syntetisk prövning', applicableLawReviewed: true, complaint: 'none', resolution: 'none', cause: 'other', material: true, requestedOn: '2026-11-01', remedyBy: '2026-11-20',
  individualPeriodVerified: true, remedied: false, seriousHarmRisk: false, firstWarning: true, decision: 'proceed', ...changes })
/** Bolaget säger upp avtalet genom den riktiga registreringen, med en enda prövning av klagomål och tvist. */
async function terminate(facts: Partial<SupplierTerminationFacts> = {}, options: { tenant?: Tenant; terminatedAt?: string; registeredAt?: string; actor?: string; review?: { actionOn?: string; assessedOn?: string } | null } = {}) {
  const t = options.tenant ?? A, terminatedAt = options.terminatedAt ?? TERMINATED, all = { ...RESCISSION, ...facts }, day = terminatedAt.slice(0, 10)
  if (options.review !== null) await complaintReview(options.review?.actionOn ?? (all.kind === 'other' ? day : rescissionActionDay(all.supplyEndOn) ?? day), options.review?.assessedOn ?? day, t)
  return registerSupplierTerminationWithdrawal({ companyId: t.company, customerContractId: t.contract, customerId: t.customer, terminatedAt, registeredAt: options.registeredAt ?? terminatedAt, ground: GROUND, actorUserId: options.actor ?? t.registrar, ...all })
}
/** Samma prövning som köningen och sändningen gör, med den riktiga spärren för klagomål och tvist. */
const legalGate = async (mandateId: string) => { const basis = await readSupplyRescissionMandate({ companyId: A.company, actorUserId: A.registrar, mandateId }); return basis.status === 'held' ? basis.missing : [] }
type Task = { id: string; title: string; status: string; due: string; metadata: Record<string, unknown> }
const task = async (t = A) => (await rows<Task>(`select id, title, status, due_at::text as due, metadata from public.customer_operation_tasks where company_id = $1 and task_type = 'grid_termination_notice'`, [t.company]))[0]
const eventCount = async () => (await rows<{ n: number }>(`select count(*)::int as n from public.customer_contract_events where event_type = 'supplier_termination_withdrawal'`))[0].n

async function archived(lastDay = LAST_DAY) {
  const supply = await seedRunningSupply(db, A)
  await approvedBrp(db, A)
  return must(archiveRescission(db, A, supply, lastDay))
}
async function approved(lastDay = LAST_DAY) {
  const artifact = await archived(lastDay)
  return { artifact, review: await must(reviewRescission(db, A, artifact)) }
}
const mandate = (mandateId: string) => must(call<{ effectiveAt: string } | null>(db, 'service_role', 'ediel_read_supply_rescission_mandate_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_mandate_id: mandateId }))
const readArtifact = (artifactId: string, t = A) => call<{ status: string; missing: string[]; sendBlock: string | null }>(db, { user: t.registrar }, 'ediel_read_supply_rescission_artifact_v1', { p_company_id: t.company, p_actor_user_id: t.registrar, p_artifact_id: artifactId })
const approveLate = (artifactId: string, reason: string, t = A, actor = t.registrar) => call(db, 'service_role', 'ediel_approve_late_supply_rescission_v1', { p_company_id: t.company, p_actor_user_id: actor, p_artifact_id: artifactId, p_reason: reason })
const correct = (facts: Partial<SupplierTerminationFacts>, reason = 'Fel val i formuläret', actor = A.registrar, t = A) =>
  correctSupplierTerminationKind({ companyId: t.company, customerContractId: A.contract, customerId: A.customer, reason, actorUserId: actor, ...RESCISSION, ...facts })
const settle = (time = new Date().toISOString()) => must(call<{ completed: number; failed: number }>(db, 'service_role', 'gridex_settle_rescission_notices_v1', { p_checked_at: time, p_limit: 100 }))
const alarms = () => rows<{ event_key: string; kind: string }>(`select event_key, kind from public.gridex_ops_alarm_mail_queue_v1() where company_id = $1 and kind like 'termination%'`, [A.company])

let sequence = 0
const messageId = () => `26700000-0000-4000-8000-${String(900000 + ++sequence).padStart(12, '0')}`
/** Z08H har gått ut och nätföretaget har svarat. Själva sändningen och kopplingen av svaret har egna prov. */
async function sent(mandateId: string, options: { sentAt?: string; aperak?: 'positive' | 'negative'; z05l?: boolean; environment?: string; unsent?: boolean } = {}) {
  const z08h = messageId(), z05l = messageId(), environment = options.environment ?? 'test', time = options.sentAt ?? new Date().toISOString()
  await asOwner(async () => {
    const message = (id: string, direction: string, family: string, code: string) => db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, immutable_payload_hash, rule_profile_version_id, rule_pack_checksum, receiver_ediel_id, status, message_sent_at, message_received_at) values ($1, $2, $3, $4, $5, $6, 'syntetiskt', $7, $8, $7, $9, 'queued', $10, $11)`,
      [id, A.company, direction, family, code, environment, sha256('syntetiskt'), PROFILE, GRID.ediel, direction === 'outbound' && !options.unsent ? time : null, direction === 'inbound' ? time : null])
    await message(z08h, 'outbound', 'PRODAT', 'Z08')
    await db.query(`insert into gridex_supply_rescission.outbound_operations(message_id, company_id, environment, actor_user_id, mandate_id, payload_hash, capability, creation_txid) values ($1, $2, $3, $4, $5, $6, '{}', 1)`, [z08h, A.company, environment, A.registrar, mandateId, sha256('syntetiskt')])
    if (options.z05l) {
      await message(z05l, 'inbound', 'PRODAT', 'Z05')
      await db.query(`insert into gridex_supply_rescission.end_receipts(source_message_id, mandate_id, company_id, environment, source_payload_hash, original_message_id, original_payload_hash, period_id, source_object, transition_hash)
        values ($1, $2, $3, $4, $5, $6, $5, $1, '{}', $5)`, [z05l, mandateId, A.company, environment, sha256('syntetiskt'), z08h])
    }
  })
  return { z08h, z05l, aperak: options.aperak ? await answered(z08h, options.aperak, environment) : null }
}
async function answered(z08h: string, outcome: 'positive' | 'negative', environment = 'test') {
  const aperak = messageId()
  await asOwner(async () => {
    await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, message_received_at) values ($1, $2, 'inbound', 'APERAK', 'APERAK', $3, 'syntetiskt', $4)`, [aperak, A.company, environment, new Date().toISOString()])
    await db.query(`insert into gridex_ack_authority.source_correlations(ack_message_id, source_message_id, company_id, environment, ack_payload_hash, source_payload_hash, canonical_assessment_id, ack_family, ack_outcome, ack_scope, acknowledged_references, scope_outcomes, actor_user_id)
        values ($1, $2, $3, $4, $5, $5, $1, 'APERAK', $6, 'message', '[]', '[]', $7)`, [aperak, z08h, A.company, environment, sha256('syntetiskt'), outcome, A.registrar])
  })
  return aperak
}

/** Z08H så som den skapas från mandatet, med kundens och anläggningens uppgifter. */
async function z08hDraft(mandateId: string) {
  await must(reviewContractSource(db, A, await must(archiveContractSource(db, A, 'masterdata_declaration', masterdataClaims))))
  const basis = await readSupplyRescissionMandate({ companyId: A.company, actorUserId: A.registrar, mandateId })
  if (basis.status !== 'authorized') throw Error(basis.missing.join())
  const { buildSupplyRescissionDraft } = await import('@/lib/ediel/intent/renderers/supplyRescission')
  const { draft } = await buildSupplyRescissionDraft({
    actorUserId: A.registrar, basis, outboundRequestId: 'request',
    routeContext: {
      companyId: A.company, environment: 'test', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', receiverMessageSubAddress: null, applicationReference: '23-DDQ-PRODAT', defaultMessageVersion: null,
      route: { id: 'route' }, routeRuntime: { route_profile_id: 'profile' }, actor: { tenantIdentity: { legalActorId: A.legalActor }, legalActorEdielId: A.supplier, marketRoles: ['electricity_supplier'] },
    },
    intent: {
      id: 'intent', companyId: A.company, environment: 'test', operationId: basis.mandateId, payload: { transactionSubtype: 'H', supplyRescissionMandateId: basis.mandateId, actorRole: 'supplier' }, transactionReference: basis.lineItemReference,
      market: 'electricity', direction: 'outbound', messageFamily: 'PRODAT', messageCode: 'Z08', businessProcess: 'supplier_switch', customerId: A.customer, customerSiteId: A.site, meteringPointId: A.point, gridAreaCode: GRID.area,
      communicationRouteId: 'route', routeProfileId: 'profile', applicationReference: '23-DDQ-PRODAT', senderEdielId: A.supplier, receiverEdielId: GRID.ediel, senderSubaddress: 'DDQ', receiverSubaddress: 'DDQ', interchangeReference: 'I1', messageReference: '1',
    },
  } as unknown as Parameters<typeof buildSupplyRescissionDraft>[0])
  return { draft, window: evaluateOwnSendWindow('Z08H-SANDFONSTER', basis.effectiveAt) }
}

describe('hävning ger Z08H samma dag', () => {
  it('uppsagt 5 januari 16.20 med slutdag 20 januari: person två godkänner 17.00 och Z08H får slutdatum 2027-01-21 00.00', async () => {
    expect(await terminate()).toMatchObject({ result: 'created', taskId: expect.any(String) })
    expect(await task()).toMatchObject({
      title: 'Hävning: granska och sänd Z08H i dag', status: 'open', due: '2027-01-05 22:59:59.999+00',
      metadata: { termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false, externalCode: 'Z08H', channelStatus: 'not_applicable' },
    })
    at('2027-01-05T17:00:00+01:00')
    const { review } = await approved()
    expect(review).toMatchObject({ status: 'authorized', missing: [] })

    const { draft, window } = await z08hDraft(review.mandateId!)
    expect(window).toMatchObject({ ok: true, date: LAST_DAY, sendDay: '2027-01-05' })
    expect(draft).toMatchObject({ messageCode: 'Z08', environment: 'test' })
    expect(draft.rawPayload).toContain('202701210000:203')
  })

  it('dagen efter sänds inget av sig självt, och först en skriven orsak från en behörig person öppnar', async () => {
    await terminate()
    const { artifact, review } = await approved()
    expect(await mandate(review.mandateId!)).not.toBeNull()
    expect((await approveLate(artifact.artifactId, 'Sen')).error?.message).toBe('late_supply_rescission_not_applicable:not_late')

    at('2027-01-06T08:00:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect((await must(readArtifact(artifact.artifactId)))).toMatchObject({ status: 'held', missing: ['z08h_late_send_requires_reason'], sendBlock: 'z08h_late_send_requires_reason' })
    expect((await approveLate(artifact.artifactId, '  ')).error?.message).toBe('late_supply_rescission_reason_required')
    expect((await approveLate(artifact.artifactId, 'Orsak', A, B.registrar)).error?.message).toBe('late_supply_rescission_forbidden')
    expect((await approveLate(artifact.artifactId, 'Orsak', B)).error?.message).toBe('supply_rescission_artifact_unavailable')
    expect(await mandate(review.mandateId!)).toBeNull()

    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    expect(await mandate(review.mandateId!)).toMatchObject({ effectiveAt: expect.stringContaining('2027-01-20T23:00:00') })
    expect(await rows(`select actor_user_id, company_id, new_values ->> 'reason' as reason from public.audit_logs where action = 'ediel.supply_rescission.late_send_approved'`))
      .toEqual([{ actor_user_id: A.registrar, company_id: A.company, reason: 'Granskaren var sjuk' }])
    expect((await task()).status).toBe('open')

    at('2027-01-21T00:30:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect((await must(readArtifact(artifact.artifactId))).missing).toEqual(['national_z08h_effective_calendar_day_cutoff_passed'])
    expect((await approveLate(artifact.artifactId, 'Ännu senare')).error?.message).toBe('late_supply_rescission_not_applicable:national_z08h_effective_calendar_day_cutoff_passed')
  })

  it('en granskning dagen efter ger inget mandat', async () => {
    await terminate()
    const artifact = await archived()
    at('2027-01-06T00:01:00+01:00')
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: ['z08h_late_send_requires_reason'] })
    // Med en skriven orsak kan den andra personen granska på nytt, och först då finns ett mandat.
    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    expect(await must(readArtifact(artifact.artifactId))).toMatchObject({ status: 'held', missing: ['registered_rescission_separate_review'], sendBlock: null })
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'authorized' })
  })

  it('hävning med omedelbar verkan sänds samma dag men inte dagen efter', async () => {
    await terminate({ supplyEndOn: '2027-01-05' })
    const { review } = await approved('2027-01-05')
    expect(review.status).toBe('authorized')
    const end = (await mandate(review.mandateId!))!.effectiveAt
    at('2027-01-06T00:01:00+01:00')
    expect(await mandate(review.mandateId!)).toBeNull()
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', end).ok).toBe(false)
  })

  it('en uppsägning den 31 december 2026 följer inte kravet på samma dag', async () => {
    await restart('2026-12-31T16:20:00+01:00')
    expect(await terminate({}, { terminatedAt: '2026-12-31T16:20:00+01:00' })).toMatchObject({ result: 'not_applicable', taskId: null })
    expect(await task()).toBeUndefined()
    const { review } = await approved()
    at('2027-01-02T09:00:00+01:00')
    expect(await mandate(review.mandateId!)).not.toBeNull()
  })

  it('utan registrerad uppsägning går samma dag inte att visa, så Z08H stoppas från 2027', async () => {
    const artifact = await archived()
    const block = async (day: string) => (await rows<{ block: string | null }>(`select gridex_supply_rescission.send_day_block_v1(a, $2::timestamptz) as block from gridex_supply_rescission.artifacts a where a.id = $1`, [artifact.artifactId, day]))[0].block
    expect(await block('2026-12-31T12:00:00+01:00')).toBeNull()
    expect(await block('2027-01-01T00:00:00+01:00')).toBe('registered_rescission_termination_missing')
  })

  it.each([
    ['vinter, sista minuten på hävningsdagen', '2027-01-20T23:00:00Z', '2027-01-20T22:59:00Z', true],
    ['vinter, dygnet efter', '2027-01-20T23:00:00Z', '2027-01-20T23:00:00Z', false],
    ['sommar, 23.30 svensk tid på hävningsdagen', '2027-07-10T23:00:00Z', '2027-07-10T21:30:00Z', true],
    ['sommar, 00.30 svensk tid dygnet efter men samma dygn i UTC+1', '2027-07-10T23:00:00Z', '2027-07-10T22:30:00Z', false],
    ['hävning mitt på dagen', '2027-01-20T11:30:00Z', '2027-01-20T20:00:00Z', true],
  ])('hävningsdagens gräns är samma i appen och databasen: %s', async (_name, end, now, ok) => {
    expect(evaluateOwnSendWindow('Z08H-SANDFONSTER', end, new Date(now)).ok).toBe(ok)
    expect(await rows('select gridex_supply_rescission.calendar_cutoff_v1($1, $2) as ok', [end, now])).toEqual([{ ok }])
  })
})

describe('en prövning av klagomål och tvist räcker hela vägen samma dag', () => {
  it('hävd 5 januari med slutdag 20 januari och godkänd 17.00: ingen ny prövning behövs för köning och sändning', async () => {
    await terminate()
    expect((await rows<{ metadata: Record<string, unknown> }>(`select metadata from public.customer_contract_events where event_type = 'supplier_termination_withdrawal'`))[0].metadata)
      .toMatchObject({ complaintActionOn: '2027-01-21', complaintRule: 'C05', complaintReviewId: expect.any(String) })
    at('2027-01-05T17:00:00+01:00')
    const { review } = await approved()
    expect(await legalGate(review.mandateId!)).toEqual([])
    expect(await rows('select count(*)::int as n from public.customer_disconnection_reviews')).toEqual([{ n: 1 }])
  })

  it.each<[string, () => Promise<unknown>, string]>([
    ['ett nytt klagomål', () => asOwner(() => db.query(`insert into public.customer_cases(company_id, customer_id, title, status, created_at, updated_at) values ($1, $2, 'Klagomål', 'open', clock_timestamp(), clock_timestamp())`, [A.company, A.customer])), 'kundarende_efter_provning'],
    ['en ny prövning med obesvarat klagomål', () => complaintReview('2027-01-21', '2027-01-05', A, { complaint: 'unanswered' }), 'C05_klagomal_obesvarat'],
    ['en ny prövning med pågående tvistlösning', () => complaintReview('2027-01-21', '2027-01-05', A, { resolution: 'pending' }), 'C05_tvistlosning_pagar'],
    ['en ny prövning för en annan dag', () => complaintReview('2027-01-22', '2027-01-05'), 'C05_provning_avser_annan_atgardsdag'],
  ])('%s efter godkännandet stoppar köningen', async (_name, change, gap) => {
    await terminate()
    const { review } = await approved()
    at('2027-01-05T17:30:00+01:00')
    await change()
    expect(await legalGate(review.mandateId!)).toEqual([gap])
  })

  it('dagen efter krävs en ny prövning, även med en skriven orsak', async () => {
    await terminate()
    const { artifact, review } = await approved()
    at('2027-01-06T08:00:00+01:00')
    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    expect(await legalGate(review.mandateId!)).toEqual(['C05_provning_inaktuell'])
    await complaintReview('2027-01-21', '2027-01-06')
    expect(await legalGate(review.mandateId!)).toEqual([])
  })

  it.each([
    ['saknas', null, 'C05_provning_saknas'],
    ['bara gäller uppsägningsdagen', { actionOn: '2027-01-05' }, 'C05_provning_avser_annan_atgardsdag'],
    ['är gjord dagen före uppsägningen', { assessedOn: '2027-01-04' }, 'C05_provning_inaktuell'],
  ])('registreringen stoppas när prövningen %s', async (_name, review, gap) => {
    await expect(terminate({}, { review })).rejects.toThrow(`supplier_termination_blocked:${gap}`)
    expect(await eventCount()).toBe(0)
  })

  it('över årsskiftet gäller den strängare regeln i båda leden', async () => {
    await restart('2026-12-31T10:00:00+01:00')
    const year = { terminatedAt: '2026-12-31T10:00:00+01:00' }
    // Uppsagt under den äldre lagen, men hävningen börjar gälla den 1 januari 2027.
    await expect(terminate({ supplyEndOn: '2026-12-31' }, { ...year, review: { actionOn: '2026-12-31' } })).rejects.toThrow('supplier_termination_blocked:C05_provning_avser_annan_atgardsdag')
    await terminate({ supplyEndOn: '2026-12-31' }, year)
    expect(await rows(`select action_rule as rule from public.customer_disconnection_reviews where superseded_at is null`)).toEqual([{ rule: 'C05' }])
    const { review } = await approved('2026-12-31')
    expect(await legalGate(review.mandateId!)).toEqual([])
    await complaintReview('2027-01-01', '2026-12-31', A, { complaint: 'unanswered' })
    expect(await legalGate(review.mandateId!)).toEqual(['C05_klagomal_obesvarat'])
  })

  it('annan uppsägning prövas för uppsägningsdagen som tidigare', async () => {
    await expect(terminate({ kind: 'other', disconnectionRequested: null }, { review: { actionOn: '2027-01-21' } })).rejects.toThrow('C05_provning_avser_annan_atgardsdag')
    expect(await terminate({ kind: 'other', disconnectionRequested: null })).toMatchObject({ result: 'created' })
  })

  it.each(['2027-01-20', '2027-03-28', '2027-10-31', '2026-12-31'])('åtgärdsdagen är densamma i formuläret, databasen och mandatet (%s)', async lastDay => {
    const actionOn = rescissionActionDay(lastDay)!
    expect(mandateActionDay(marketMidnight(actionOn))).toBe(actionOn)
    expect(await rows('select ($1::date + 1)::text as day', [lastDay])).toEqual([{ day: actionOn }])
    expect(complaintBlockRule(actionOn)).toBe('C05')
  })
})

describe('ett avtal får bara en Z08H', () => {
  const BLOCK = 'z08h_other_original_exists'
  /** Ett andra original för samma avtal och dag. */
  const second = async () => {
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    return must(archiveRescission(db, A, supply, LAST_DAY, undefined, { bytesBase64: Buffer.from('Nytt beslut om hävning. Avtalet hävs på grund av väsentligt kontraktsbrott.').toString('base64') }))
  }
  /** Två godkända underlag, så som de kunde uppstå före spärren. */
  const secondMandate = async (first: string, artifact: { artifactId: string }) => {
    await asOwner(async () => {
      await db.query(`insert into gridex_supply_rescission.reviews(company_id, artifact_id, reviewer_user_id, decision, reason, source_clause_locator, source_clause_quote, missing)
        select r.company_id, $2, r.reviewer_user_id, r.decision, r.reason, r.source_clause_locator, r.source_clause_quote, r.missing from gridex_supply_rescission.reviews r join gridex_supply_rescission.mandates m on m.review_id = r.id where m.id = $1`, [first, artifact.artifactId])
      await db.query(`insert into gridex_supply_rescission.mandates(company_id, environment, artifact_id, review_id, scope, source_hash, registered_termination)
        select m.company_id, m.environment, a.id, r.id, a.scope, a.source_hash, m.registered_termination from gridex_supply_rescission.mandates m, gridex_supply_rescission.artifacts a join gridex_supply_rescission.reviews r on r.artifact_id = a.id where m.id = $1 and a.id = $2`, [first, artifact.artifactId])
    })
    return (await rows<{ id: string }>('select id from gridex_supply_rescission.mandates where artifact_id = $1', [artifact.artifactId]))[0].id
  }
  const outbox = (message: string, status: string) => asOwner(() => db.query(`insert into public.ediel_outbox(company_id, ediel_message_id, status, lock_key) values ($1, $2, $3, $4)`, [A.company, message, status, message]))
  const SCHEMA = { transport: 'gridex_ediel_transport', dispatch: 'gridex_outbound_dispatch' }
  /** Ett försök med det utfall som journalen skriver. */
  const attempt = (message: string, schema: string, outcome = 'entered') => asOwner(async () => {
    const attemptId = messageId(), observed = !['prepared', 'entered', 'released'].includes(outcome), state = outcome === 'released' || outcome === 'prepared' ? outcome : null
    await db.query(`insert into ${schema}.attempts(id, message_id, company_id, environment, actor_user_id, owner, binding) values ($1, $2, $3, 'test', $4, '{}', '{}')`, [attemptId, message, A.company, A.registrar])
    if (schema === SCHEMA.transport) {
      if (!state) await db.query('update gridex_ediel_transport.attempts set entered_at = now(), observed_at = case when $2 then now() end, classification = $3 where id = $1', [attemptId, observed, observed ? outcome : null])
      await db.query('insert into gridex_ediel_transport.reservations(message_id, attempt_id, state) values ($1, $2, $3) on conflict (message_id) do update set attempt_id = excluded.attempt_id, state = excluded.state', [message, attemptId, state ?? (observed ? 'observed' : 'entered')])
      return
    }
    const event = (kind: string, facts: unknown) => db.query(`insert into gridex_outbound_dispatch.events(message_id, attempt_id, company_id, environment, kind, facts) values ($1, $2, $3, 'test', $4, $5)`, [message, attemptId, A.company, kind, JSON.stringify(facts)])
    await event('prepared', {})
    if (!state) await event('provider_call_entered', {})
    if (outcome === 'released') await event('released', { proof: 'entry_never_committed' })
    if (observed) await event('provider_result', { classification: outcome === 'unknown' ? 'uncertain' : outcome })
  })
  const tried = (journal: 'transport' | 'dispatch', outcome: string, status = 'failed') => async (message: string) => { await asOwner(() => db.query('delete from public.ediel_outbox where ediel_message_id = $1', [message])); await outbox(message, status); await attempt(message, SCHEMA[journal], outcome) }
  /** Ändrar läget i utkorgen med alla tabellens utlösare på, som när någon försöker igen. */
  const requeue = (message: string, status: string) => db.query('update public.ediel_outbox set status = $2 where ediel_message_id = $1', [message, status])
  const waiting = async () => (await must(call<Array<{ artifactId: string }>>(db, 'service_role', 'ediel_list_waiting_supply_rescissions_v1', { p_company_id: A.company, p_actor_user_id: A.reviewer }))).map(item => item.artifactId)

  it.each(['före', 'efter'])('ett andra underlag, arkiverat %s det positiva svaret, kan inte godkännas och väntar inte på granskning', async when => {
    await terminate()
    const { review } = await approved()
    const early = when === 'före' ? await second() : null
    await sent(review.mandateId!, { aperak: 'positive' })
    expect(await settle()).toEqual({ completed: 1, failed: 0 })
    const other = early ?? await second()
    expect(await waiting()).toEqual([])
    expect((await must(readArtifact(other.artifactId))).sendBlock).toBe(BLOCK)
    expect(await must(reviewRescission(db, A, other))).toMatchObject({ status: 'held', missing: [BLOCK] })
    expect(await rows('select count(*)::int as n from gridex_supply_rescission.mandates')).toEqual([{ n: 1 }])
  })

  it.each<[string, (message: string) => Promise<unknown>, boolean]>([
    ['köad', message => outbox(message, 'queued'), true],
    ['väntande på bolagets status', message => outbox(message, 'blocked_tenant_state'), true],
    ['osäkert levererad', message => outbox(message, 'delivery_uncertain'), true],
    ['misslyckad efter ett försök', async message => { await outbox(message, 'failed'); await attempt(message, 'gridex_ediel_transport') }, true],
    ['stoppad efter ett försök i utskicket', async message => { await outbox(message, 'blocked'); await attempt(message, 'gridex_outbound_dispatch') }, true],
    ['skapad utan plats i utkorgen', async () => undefined, true],
    ['stoppad utan något försök', message => outbox(message, 'blocked'), false],
    ...(['transport', 'dispatch'] as const).flatMap(journal => ([
      ...(['accepted', 'partial', 'unknown', 'prepared', 'entered'] as const).map(outcome => [`${outcome} i ${journal}`, tried(journal, outcome), true]),
      ...(['explicit_negative', 'all_rejected', 'pre_connect_negative', 'released'] as const).map(outcome => [`${outcome} i ${journal}`, tried(journal, outcome), false]),
      [`tillfälligt nekad i ${journal} och väntar på nästa försök`, tried(journal, 'explicit_negative', 'queued'), true],
      [`nekad i ${journal} efter ett osäkert försök`, async message => { await tried(journal, 'unknown')(message); await attempt(message, SCHEMA[journal], 'explicit_negative') }, true],
      [`osäker i ${journal} efter ett nekat försök`, async message => { await tried(journal, 'explicit_negative')(message); await attempt(message, SCHEMA[journal], 'unknown') }, true],
      [`nekad i ${journal} med osäkert läge i utkorgen`, tried(journal, 'all_rejected', 'delivery_uncertain'), false],
    ] as Array<[string, (message: string) => Promise<unknown>, boolean]>)),
    ['nekad i den ena journalen och osäker i den andra', async message => { await tried('transport', 'explicit_negative')(message); await attempt(message, SCHEMA.dispatch, 'unknown') }, true],
  ])('en Z08H som är %s', async (_name, prepare, stops) => {
    await terminate()
    const { review } = await approved()
    await prepare((await sent(review.mandateId!, { unsent: true })).z08h)
    const other = await second()
    expect(await waiting()).toEqual(stops ? [] : [other.artifactId])
    expect(await must(reviewRescission(db, A, other))).toMatchObject(stops ? { status: 'held', missing: [BLOCK] } : { status: 'authorized' })
  })

  it.each<[string, (message: string) => Promise<unknown>, boolean]>([
    ['osäkert försök', tried('transport', 'unknown'), true], ['osäkert försök i utskicket', tried('dispatch', 'unknown'), true],
    ['tillfälligt nekat försök som väntar', tried('transport', 'explicit_negative', 'queued'), true],
    ['nekat försök', tried('transport', 'explicit_negative'), false], ['släppt försök i utskicket', tried('dispatch', 'released'), false],
  ])('%s: rättelsen av uppsägningen följer samma regel', async (_name, prepare, stops) => {
    await terminate()
    const { review } = await approved()
    await prepare((await sent(review.mandateId!, { unsent: true })).z08h)
    if (stops) await expect(correct({ supplyEndOn: '2027-01-25' })).rejects.toThrow('supplier_termination_z08h_sent')
    else { await correct({ supplyEndOn: '2027-01-25' }); expect(await mandate(review.mandateId!)).toBeNull() }
  })

  it.each([['utan plats i utkorgen', null], ['i kön', 'queued']])('ett osänt original %s räknas inte när mandatet har slutat gälla', async (_name, status) => {
    await terminate()
    const { review } = await approved()
    const { z08h } = await sent(review.mandateId!, { unsent: true })
    if (status) await outbox(z08h, status)
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    await correct({ supplyEndOn: '2027-01-25' })
    expect(await must(reviewRescission(db, A, await must(archiveRescission(db, A, supply, '2027-01-25'))))).toMatchObject({ status: 'authorized' })
  })

  it('ett nekat original går inte att sända när ett nytt har skapats, även om det köas igen och det nya är nekat eller avvisat', async () => {
    await terminate()
    const { review } = await approved(), first = review.mandateId!
    const one = await sent(first, { unsent: true })
    await tried('transport', 'explicit_negative')(one.z08h)
    // Innan det nya originalet finns går det gamla att sända, och då stoppas det nya.
    const next = await must(reviewRescission(db, A, await second()))
    expect(await mandate(first)).not.toBeNull()
    expect(await mandate(next.mandateId!)).not.toBeNull()
    await requeue(one.z08h, 'queued')
    expect(await mandate(next.mandateId!)).toBeNull()
    await requeue(one.z08h, 'failed')
    const two = await sent(next.mandateId!, { unsent: true })
    expect(await mandate(first)).toBeNull(); expect(await mandate(next.mandateId!)).not.toBeNull()
    await requeue(one.z08h, 'queued')
    // Det gamla kan inte börja ett nytt försök, så det hindrar inte det nya ens medan det ligger i kön.
    expect(await mandate(first)).toBeNull(); expect(await mandate(next.mandateId!)).not.toBeNull()
    await requeue(one.z08h, 'delivery_uncertain')
    expect(await mandate(next.mandateId!)).not.toBeNull()
    await tried('transport', 'explicit_negative')(two.z08h)
    expect(await mandate(first)).toBeNull()
    await answered(two.z08h, 'negative')
    await requeue(one.z08h, 'queued')
    expect(await mandate(first)).toBeNull()
  })

  it('ett godkänt underlag som inte är köat stoppar nästa, tills uppsägningen har rättats', async () => {
    await terminate()
    const { review } = await approved(), other = await second()
    expect(await must(reviewRescission(db, A, other))).toMatchObject({ status: 'held', missing: [BLOCK] })
    expect(await mandate(review.mandateId!)).not.toBeNull()
    await correct({ supplyEndOn: '2027-01-25' })
    expect(await mandate(review.mandateId!)).toBeNull()
    expect((await must(readArtifact(other.artifactId))).sendBlock).toBeNull()
  })

  it('efter ett negativt svar går ett nytt underlag att godkänna', async () => {
    await terminate()
    const { review } = await approved()
    await sent(review.mandateId!, { aperak: 'negative' })
    expect(await must(reviewRescission(db, A, await second()))).toMatchObject({ status: 'authorized' })
  })

  it('av två godkända stoppas den som inte är köad, och finns två original går bara det senaste', async () => {
    await terminate()
    const { review } = await approved(), first = review.mandateId!
    const other = await secondMandate(first, await second())
    expect(await mandate(first)).not.toBeNull(); expect(await mandate(other)).not.toBeNull()
    const one = await sent(first, { unsent: true })
    await outbox(one.z08h, 'queued')
    expect(await mandate(first)).not.toBeNull(); expect(await mandate(other)).toBeNull()
    // Finns två original går bara det senaste, aldrig båda. Har det första ett påbörjat försök går inget av dem.
    const two = await sent(other, { unsent: true })
    await outbox(two.z08h, 'queued')
    expect(await mandate(first)).toBeNull(); expect(await mandate(other)).not.toBeNull()
    await attempt(one.z08h, 'gridex_ediel_transport')
    expect(await mandate(first)).toBeNull(); expect(await mandate(other)).toBeNull()
  })

  describe('bolagets sändningsstopp', () => {
    const LOCK = 'active_ediel_send_lock'
    const queue = async () => Object.fromEntries((await rows<{ m: string; status: string; error: string | null }>('select ediel_message_id as m, status, last_error as error from public.ediel_outbox')).map(row => [row.m, [row.status, row.error]]))
    /** En ersatt Z08H, dess ersättare och en orelaterad Z03, alla stoppade av bolagets sändningsstopp. */
    const stopped = async (environment = 'test') => {
      await terminate()
      const { review } = await approved(), a = await sent(review.mandateId!, { unsent: true })
      await outbox(a.z08h, 'blocked')
      const next = await must(reviewRescission(db, A, await second()))
      const b = await sent(next.mandateId!, { unsent: true }), z03 = messageId()
      await outbox(b.z08h, 'blocked')
      await asOwner(async () => {
        await db.query(`insert into public.ediel_messages(id, company_id, direction, message_family, message_code, environment, raw_payload, immutable_payload_hash, rule_profile_version_id, rule_pack_checksum, receiver_ediel_id, status) values ($1, $2, 'outbound', 'PRODAT', 'Z03', 'test', 'syntetisk Z03', $3, $4, $3, $5, 'queued')`, [z03, A.company, sha256('syntetisk Z03'), PROFILE, GRID.ediel])
        await db.query(`insert into public.ediel_production_state(company_id, state) values ($1, 'live') on conflict (company_id) do update set state = 'live'`, [A.company])
      })
      await outbox(z03, 'blocked')
      await asOwner(async () => {
        await db.query('update public.ediel_outbox set last_error = $1', [LOCK])
        if (environment === 'production') for (const table of ['public.ediel_messages', 'public.ediel_outbox', 'gridex_supply_rescission.outbound_operations', 'gridex_supply_rescission.mandates', 'gridex_supply_rescission.artifacts']) await db.query(`update ${table} set environment = 'production' where company_id = $1`, [A.company])
      })
      return { a: a.z08h, b: b.z08h, z03, mandateA: review.mandateId!, mandateB: next.mandateId! }
    }
    const lock = (locked: boolean) => db.query(`insert into public.ediel_send_locks(company_id, environment, lock_key, locked, status) values ($1, 'test', 'syntetiskt', $2, $3)
      on conflict (company_id, environment) do update set locked = excluded.locked, status = excluded.status`, [A.company, locked, locked ? 'active' : 'released'])

    it('hävs stoppet går det nya originalet och en orelaterad Z03, och den ersatta stoppas för gott med skäl', async () => {
      const { a, b, z03, mandateA, mandateB } = await stopped()
      await lock(true)
      expect(await queue()).toEqual({ [a]: ['blocked', LOCK], [b]: ['blocked', LOCK], [z03]: ['blocked', LOCK] })
      await lock(false)
      expect(await queue()).toEqual({ [a]: ['queued', null], [b]: ['queued', null], [z03]: ['queued', null] })
      expect(await mandate(mandateA)).toBeNull(); expect(await mandate(mandateB)).not.toBeNull()

      const { claimEdielOutboxItems } = await import('@/lib/ediel/outbox/claimOutboxItems')
      const { sendOutboxItem } = await import('@/lib/ediel/outbox/sendOutboxItem')
      const { REPLACED_RESCISSION_BLOCKER } = await import('@/lib/ediel/outbox/readinessGuard')
      const went: string[] = []
      io.writes = true
      io.send.mockReset().mockImplementation(async (message: { id: string }) => {
        went.push(message.id)
        const dispatchObservedAt = new Date().toISOString()
        await asOwner(() => db.query(`update public.ediel_messages set status = 'sent', message_sent_at = $2 where id = $1`, [message.id, dispatchObservedAt]))
        return { messageId: '<syntetiskt>', dispatchObservedAt, delivery: 'new_acceptance' }
      })
      const round = async () => {
        const items = await claimEdielOutboxItems({ workerId: 'prov', companyId: A.company, environment: 'test' })
        for (const item of items) await sendOutboxItem({ actorUserId: A.registrar, outboxItemId: item.id, workerId: 'prov', alreadyClaimed: true })
        return items.length
      }
      // Alla tre går till samma motpart, så de hämtas en i taget. Den ersatta håller inte kvar de andra.
      expect([await round(), await round(), await round()]).toEqual([1, 1, 1])
      const after = { [a]: ['blocked', REPLACED_RESCISSION_BLOCKER], [b]: ['sent', null], [z03]: ['sent', null] }
      expect(await queue()).toEqual(after)
      expect(went.sort()).toEqual([b, z03].sort())
      // Läget är slutligt: varken nästa omgång eller ett nytt stopp väcker den.
      expect(await round()).toBe(0)
      await lock(true); await lock(false)
      expect(await queue()).toEqual(after)
      expect(await round()).toBe(0)
    }, 60_000)

    it('avbryts arbetet med den ersatta innan något försök har börjat hindras inte det nya originalet', async () => {
      const { a, mandateA, mandateB } = await stopped()
      await requeue(a, 'delivery_uncertain')
      expect(await mandate(mandateA)).toBeNull(); expect(await mandate(mandateB)).not.toBeNull()
      // Har ett försök däremot börjat kan den ha gått ut, och då går ingen ny.
      await attempt(a, SCHEMA.transport, 'unknown')
      expect(await mandate(mandateB)).toBeNull()
    })

    it('återgång till live släpper hela bolagets kö även när en ersatt Z08H är med', async () => {
      const { a, b, z03 } = await stopped('production'), check = messageId(), dry = messageId(), snapshot = messageId()
      await asOwner(async () => {
        await db.query(`update public.companies set status = 'active' where id = $1`, [A.company])
        await db.query(`insert into public.ediel_configuration_snapshots(id, company_id, snapshot_version, payload, configuration_hash, reason) values ($1, $2, 1, '{}', 'syntetisk', 'prov')`, [snapshot, A.company])
        await db.query(`update public.ediel_production_state set state = 'paused', state_version = 1, configuration_snapshot_id = $2 where company_id = $1`, [A.company, snapshot])
        await db.query(`insert into public.ediel_production_readiness_checks(id, company_id, status, configuration_snapshot_id) values ($1, $2, 'ready', $3)`, [check, A.company, snapshot])
        await db.query(`insert into public.ediel_go_live_events(id, company_id, event_type, to_status, configuration_snapshot_id, created_at) values ($1, $2, 'production_dry_run', 'allowed', $3, now())`, [dry, A.company, snapshot])
        await db.query(`insert into public.ediel_send_locks(company_id, environment, lock_key, locked, status) values ($1, 'production', 'syntetiskt', true, 'active')`, [A.company])
      })
      const goLive = () => rows<{ result: { state: string; changed: boolean } }>(`select public.canonical_transition_ediel_production_v1_unchecked($1, 'live', 1, $2, $3, $4, 'Syntetisk återgång', $5, 'prov-live') as result`, [A.company, snapshot, check, dry, A.registrar])
      // Direkt går det inte. Bara den prövade funktionen (20261231883000) öppnar för sitt bolag, och den har egna prov.
      await db.exec('savepoint direct_live')
      await expect(goLive()).rejects.toThrow('ediel_production_live_requires_approval')
      await db.exec('rollback to savepoint direct_live')
      await db.query(`select set_config('gridex.ediel_production_going_live', $1, true)`, [A.company])
      const [{ result }] = await goLive()
      expect(result).toMatchObject({ changed: true, state: 'live' })
      expect(await rows('select state from public.ediel_production_state where company_id = $1', [A.company])).toEqual([{ state: 'live' }])
      expect(await rows(`select locked, status from public.ediel_send_locks where company_id = $1 and environment = 'production'`, [A.company])).toEqual([{ locked: false, status: 'released' }])
      expect(await queue()).toEqual({ [a]: ['queued', null], [b]: ['queued', null], [z03]: ['queued', null] })
      const replaced = (message: string, company = A.company) => must(call<boolean>(db, 'service_role', 'ediel_supply_rescission_replaced_v1', { p_company_id: company, p_message_id: message }))
      expect([await replaced(a), await replaced(b), await replaced(z03), await replaced(a, B.company)]).toEqual([true, false, false, false])
    })

    it('ett bolag som inte får sända kan parkera hela omgången, med den ersatta Z08H i den', async () => {
      const { a, b, z03 } = await stopped()
      await lock(true); await lock(false)
      const claim = async () => (await must(call<{ items: Array<{ id: string }> }>(db, 'service_role', 'gridex_claim_ediel_outbox_progress_v1', { p_environment: 'test', p_company_id: A.company, p_limit: 25, p_worker_id: 'prov' }))).items
      // En i taget till samma motpart. En parkerad rad släpper fram nästa, tills kön är tom.
      const parked: string[] = []
      for (let items = await claim(); items.length; items = await claim()) for (const item of items) {
        parked.push(item.id)
        expect(await must(call(db, 'service_role', 'canonical_block_claimed_ediel_outbox_item', { p_outbox_item_id: item.id, p_worker_id: 'prov', p_reason: 'syntetiskt' }))).toBe('blocked_tenant_state')
      }
      expect(new Set(parked).size).toBe(3); expect(parked).toHaveLength(3)
      expect((await rows<{ m: string; status: string }>('select ediel_message_id as m, status from public.ediel_outbox')).map(row => [row.m, row.status]).sort()).toEqual([a, b, z03].map(m => [m, 'blocked_tenant_state']).sort())
    })
  })

  it('en avvisad andra Z08H skriver inte över det positiva beviset', async () => {
    await terminate()
    const { review } = await approved()
    const other = await secondMandate(review.mandateId!, await second())
    const proof = await sent(review.mandateId!, { aperak: 'positive' })
    await settle()
    const closed = await task()
    at('2027-01-05T18:00:00+01:00')
    await sent(other, { aperak: 'negative' })
    await settle()
    expect(await task()).toEqual(closed)
    expect(closed).toMatchObject({ status: 'completed', title: 'Hävningen är anmäld med Z08H', metadata: { z08hMessageId: proof.z08h, aperakOutcome: 'positive' } })
  })
})

describe('hävningens ansvariga får godkänna', () => {
  const OTHER = '26700000-0000-4000-8000-000000000040', PLATFORM_MAIL = 'larm@plattform.test'
  const responsible = async () => (await rows<{ assigned_to: string | null; source: string | null; replaced: string | null }>(`select assigned_to, metadata ->> 'responsibleSource' as source, metadata ->> 'responsibleReplacedBy' as replaced from public.customer_operation_tasks where task_type = 'grid_termination_notice'`))[0]
  const queue = () => rows<{ kind: string; to: string; key: string }>(`select kind, recipient_email as "to", event_key as key from public.gridex_ops_alarm_mail_queue_v1() where kind like 'termination%' order by event_key`)
  const people = async () => (await must(call<Array<{ responsible: { id: string; eligible: boolean } | null; candidates: Array<{ id: string }> }>>(db, 'service_role', 'gridex_termination_notice_people_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_task_ids: `{${(await task()).id}}` })))[0]
  const assign = async (user: string) => (await call(db, 'service_role', 'gridex_assign_termination_notice_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_task_id: (await task()).id, p_responsible_user_id: user })).error?.message ?? 'ok'
  const grant = (user: string, keys: string[]) => db.query(`insert into public.user_permissions(user_id, company_id, permission_id, permission_key, effect, status, is_active)
    select $1, $2, p.id, p.key, 'allow', 'active', true from public.permissions p where p.key = any($3::text[])`, [user, A.company, keys])
  const REVIEW = ['communication.read', 'communication.write', 'contracts.read', 'metering.read', 'metering.write', 'ediel.supply_rescission.review']
  /** Bolagets driftkontakt är den som registrerar hävningen. */
  const setUp = (contact = A.registrar) => asOwner(async () => {
    await db.query(`update public.user_profiles set email = case id when $1 then 'registrator@bolag.test' else 'granskare@bolag.test' end where id in ($1, $2)`, [A.registrar, A.reviewer])
    await db.query(`update public.companies set operations_contact = jsonb_build_object('email', case when $2::uuid = $3::uuid then 'registrator@bolag.test' else 'granskare@bolag.test' end) where id = $1`, [A.company, contact, A.registrar])
    await db.query(`insert into public.ops_alarm_mail_settings(recipient_email, sending_company_id, updated_by) values ($1, $2, $3) on conflict do nothing`, [PLATFORM_MAIL, B.company, B.registrar])
    await db.query(`insert into public.permissions(key, name, is_active) select 'masterdata.write', 'Ändra uppgifter', true where not exists (select 1 from public.permissions where key = 'masterdata.write')`)
    await grant(A.registrar, ['masterdata.write'])
  })
  const third = () => asOwner(async () => {
    await db.query(`insert into auth.users(id, email_confirmed_at) values ($1, now())`, [OTHER])
    await db.query(`insert into public.user_profiles(id, user_status, email, full_name) values ($1, 'active', 'tredje@bolag.test', 'Tredje Person')`, [OTHER])
    await db.query(`insert into public.company_memberships(company_id, user_id, membership_role, status, is_active, accepted_at) values ($1, $2, 'admin', 'active', true, now())`, [A.company, OTHER])
    await grant(OTHER, REVIEW)
  })
  const handler = (user: string) => asOwner(() => db.query(`insert into public.customer_cases(company_id, customer_id, customer_contract_id, title, status, assigned_to, created_at, updated_at)
    values ($1, $2, $3, 'Ärende', 'open', $4, now() - interval '3 days', now() - interval '3 days')`, [A.company, A.customer, A.contract, user]))

  it('den som registrerade blir inte ansvarig, även om hen är driftkontakt och har rätten att godkänna', async () => {
    await setUp()
    await terminate()
    expect(await responsible()).toEqual({ assigned_to: null, source: null, replaced: null })
    expect(await queue()).toEqual([
      { kind: 'termination_rescission_unassigned', to: 'registrator@bolag.test', key: expect.stringMatching(/:rescission_unassigned$/) },
      { kind: 'termination_rescission_unassigned', to: PLATFORM_MAIL, key: expect.stringMatching(/:rescission_unassigned:larmadress$/) },
    ])
    expect(await assign(A.registrar)).toBe('termination_notice_responsible_not_allowed')
    expect((await people()).candidates.map(person => person.id)).toEqual([A.reviewer])
    expect(await assign(A.reviewer)).toBe('ok')
    expect(await queue()).toEqual([{ kind: 'termination_rescission_today', to: 'granskare@bolag.test', key: expect.stringMatching(/:rescission_today$/) }])
  })

  it('utan någon som får godkänna larmas både driftkontakten och larmadressen med det beskedet', async () => {
    await setUp()
    await asOwner(() => db.query(`delete from public.user_permissions where user_id = $1 and permission_key = 'ediel.supply_rescission.review'`, [A.reviewer]))
    await terminate()
    expect((await responsible()).assigned_to).toBeNull()
    expect((await people()).candidates).toEqual([])
    const alarmsNow = await queue()
    expect(alarmsNow.map(alarm => [alarm.kind, alarm.to])).toEqual([['termination_rescission_no_approver', 'registrator@bolag.test'], ['termination_rescission_no_approver', PLATFORM_MAIL]])
    const { renderAlarmMail } = await import('@/lib/ediel/operations/alarmMail')
    expect(renderAlarmMail(alarmsNow.map(alarm => ({ event_key: alarm.key, kind: alarm.kind, company_id: A.company, company_name: 'Bolag', environment: null, occurred_at: TERMINATED, due_at: TERMINATED, link_path: '/x', outbox_company_id: null, recipient_email: alarm.to }))).text)
      .toContain('ingen i bolaget får godkänna underlaget')
  })

  it.each(['communication.write', 'contracts.read', 'metering.write'])('utan %s kan granskaren inte godkänna och blir inte ansvarig', async key => {
    await setUp(A.reviewer)
    await asOwner(() => db.query(`delete from public.user_permissions where user_id = $1 and permission_key = $2`, [A.reviewer, key]))
    await terminate()
    expect((await responsible()).assigned_to).toBeNull()
    expect(await assign(A.reviewer)).toBe('termination_notice_responsible_not_allowed')
  })

  it('laddar den ansvariga upp underlaget tar en annan över och får ett eget larm', async () => {
    await setUp(A.reviewer); await third()
    await handler(OTHER)
    await terminate()
    expect(await responsible()).toMatchObject({ assigned_to: OTHER, source: 'contract_case' })
    const supply = await seedRunningSupply(db, A)
    await approvedBrp(db, A)
    const uploaded = await must(archiveRescission(db, { ...A, registrar: OTHER }, supply, LAST_DAY))
    expect(await responsible()).toEqual({ assigned_to: A.reviewer, source: 'operations_contact', replaced: A.reviewer })
    expect(await queue()).toEqual([{ kind: 'termination_rescission_today', to: 'granskare@bolag.test', key: expect.stringMatching(new RegExp(`:rescission_today:${A.reviewer}$`)) }])
    expect(await assign(OTHER)).toBe('termination_notice_responsible_not_allowed')
    expect(await must(reviewRescission(db, A, uploaded))).toMatchObject({ status: 'authorized' })
  })

  it('rättar den ansvariga uppsägningen får någon annan uppgiften, och saknas en sådan står den utan ansvarig', async () => {
    await setUp(A.reviewer)
    await terminate()
    expect((await responsible()).assigned_to).toBe(A.reviewer)
    await correct({ supplyEndOn: '2027-01-25' }, 'Fel slutdag', A.reviewer)
    expect((await responsible()).assigned_to).toBeNull()
    expect((await queue()).map(alarm => [alarm.kind, alarm.to])).toEqual([['termination_rescission_no_approver', 'granskare@bolag.test'], ['termination_rescission_no_approver', PLATFORM_MAIL]])
  })

  it('en ansvarig som förlorar behörigheten byts ut av bevakningen', async () => {
    await setUp(A.reviewer); await third()
    await terminate()
    await asOwner(() => db.query(`delete from public.user_permissions where user_id = $1 and permission_key = 'ediel.supply_rescission.review'`, [A.reviewer]))
    expect((await queue()).map(alarm => alarm.kind)).toEqual(['termination_rescission_unassigned', 'termination_rescission_unassigned'])
    await handler(OTHER)
    await settle()
    expect((await responsible()).assigned_to).toBe(OTHER)
  })
})

describe('underlag som väntar', () => {
  const waiting = (t = A, actor = t.reviewer) => call<Array<{ artifactId: string; status: string; own: boolean }>>(db, 'service_role', 'ediel_list_waiting_supply_rescissions_v1', { p_company_id: t.company, p_actor_user_id: actor })
  it('visas för bolagets granskare tills Z08H är sänd eller hävningsdagen har passerat', async () => {
    await terminate()
    const artifact = await archived()
    expect(await must(waiting())).toEqual([expect.objectContaining({ artifactId: artifact.artifactId, status: 'archived', own: false, reference: 'Hävningsbeslut 1', point: A.pointId })])
    expect((await must(waiting(A, A.registrar)))[0].own).toBe(true)
    expect(await must(waiting(B))).toEqual([])
    expect((await waiting(A, B.reviewer)).error?.message).toBe('supply_rescission_actor_forbidden')
    const review = await must(reviewRescission(db, A, artifact))
    expect((await must(waiting()))[0].status).toBe('approved')
    await db.exec('savepoint day')
    at('2027-01-21T00:30:00+01:00')
    expect(await must(waiting())).toEqual([])
    at(TERMINATED)
    await sent(review.mandateId!)
    expect(await must(waiting())).toEqual([])
  })
  it('ett avslaget underlag visas inte, och en skyddad kunds underlag bara för den som har rätten', async () => {
    await terminate()
    const artifact = await archived()
    await asOwner(() => db.query(`insert into public.customer_protected_identities(company_id, customer_id, evidence_reference, evidence_date, registered_by) values ($1, $2, 'U-1', '2026-12-01', $3)`, [A.company, A.customer, A.registrar]))
    expect(await must(waiting())).toEqual([])
    await asOwner(() => db.query(`delete from public.customer_protected_identities where company_id = $1`, [A.company]))
    expect(await must(reviewRescission(db, A, artifact, A.reviewer, { decision: 'reject' }))).toMatchObject({ status: 'rejected' })
    expect(await must(waiting())).toEqual([])
  })
})

describe('hävning som inte får göras', () => {
  const productionContract = () => asOwner(() => db.query(`update public.customer_contracts set energy_direction = 'production' where id = $1`, [A.contract]))
  const assignedSupply = () => asOwner(() => db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status, source_process) values ($1, $2, $3, '2026-12-01', 'active', 'assigned_supply')`, [A.company, A.customer, A.point]))
  it.each<[string, Partial<SupplierTerminationFacts>, string, (() => Promise<void>)?]>([
    ['utan uppgift om slaget', { kind: null }, 'supplier_termination_kind_required'],
    ['utan hävningsdag', { supplyEndOn: null }, 'supplier_termination_end_required'],
    ['med slutdag i går', { supplyEndOn: '2027-01-04' }, 'supplier_termination_end_in_past'],
    ['utan svar på frågan om frånkoppling', { disconnectionRequested: null }, 'supplier_termination_disconnection_answer_required'],
    ['med begärd frånkoppling utan bekräftad dag', { disconnectionRequested: true, disconnectionSource: SOURCE }, 'supplier_termination_disconnection_day_required'],
    ['med frånkopplingsdag utan källa', { disconnectionRequested: true, disconnectedOn: '2026-01-10', disconnectionSource: ' ' }, 'supplier_termination_disconnection_day_required'],
    ['med frånkopplingsdag i morgon', { disconnectionRequested: true, disconnectedOn: '2027-01-06', disconnectionSource: SOURCE }, 'supplier_termination_disconnection_day_required'],
    ['med nej men en frånkopplingsdag', { disconnectionRequested: false, disconnectedOn: '2026-01-10' }, 'supplier_termination_disconnection_answer_required'],
    ['begärd 5 juli men frånkopplad 5 augusti, hävd 5 januari', { disconnectionRequested: true, disconnectedOn: '2026-08-05', disconnectionSource: SOURCE }, 'NY13_franskoppling_under_sex_manader'],
    ['en dag före sex månader', { disconnectionRequested: true, disconnectedOn: '2026-07-06', disconnectionSource: SOURCE }, 'NY13_franskoppling_under_sex_manader'],
    ['av en anvisad leverans', {}, 'NY13_anvisat_avtal', assignedSupply],
    ['av produktion', {}, 'supplier_termination_requires_withdrawal_contract', productionContract],
  ])('%s stoppas, och inget registreras', async (_name, facts, message, prepare) => {
    await prepare?.()
    await expect(terminate(facts)).rejects.toThrow(message)
    expect(await eventCount()).toBe(0)
    expect(await task()).toBeUndefined()
  })

  it('frånkopplad 5 augusti och hävd 5 februari går bra, med dagen och källan sparade', async () => {
    await restart('2027-02-05T10:00:00+01:00')
    expect(await terminate({ supplyEndOn: '2027-02-20', disconnectionRequested: true, disconnectedOn: '2026-08-05', disconnectionSource: ` ${SOURCE} ` }, { terminatedAt: '2027-02-05T10:00:00+01:00' })).toMatchObject({ result: 'created' })
    expect((await task()).metadata).toMatchObject({ disconnectionRequested: true, disconnectedOn: '2026-08-05', disconnectionSource: SOURCE })
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['en annan uppsägning', { termination_kind: 'other' }, 'registered_rescission_other_termination'],
    ['en uppsägning utan slag', { termination_kind: null }, 'registered_rescission_kind_missing'],
    ['en hävning utan svar om frånkoppling', { disconnectionRequested: null }, 'registered_rescission_kind_missing'],
    ['en hävning fyra månader efter frånkopplingen', { disconnectionRequested: true, disconnectedOn: '2026-09-05' }, 'registered_rescission_disconnection_under_six_months'],
    ['en hävning efter begärd frånkoppling utan bekräftad dag', { disconnectionRequested: true }, 'registered_rescission_disconnection_day_missing'],
  ])('%s i avtalets historik ger inget mandat för Z08H', async (_name, changes, missing) => {
    await registerTermination(db, A, LAST_DAY, changes)
    const artifact = await archived()
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: expect.arrayContaining([missing]) })
    expect(await rows('select 1 from gridex_supply_rescission.mandates')).toEqual([])
  })
})

describe('en anvisad leverans vid en annan tid än uppsägningen', () => {
  const assigned = (start: string) => asOwner(() => db.query(`insert into public.customer_supply_periods(company_id, customer_id, metering_point_id, start_date, status, source_process) values ($1, $2, $3, $4, 'active', 'assigned_supply')`, [A.company, A.customer, A.point, start]))
  const current = async (mandateId: string, fresh: boolean) => (await rows<{ ok: boolean }>('select gridex_supply_rescission.mandate_current_v1($1, $2, $3) as ok', [A.company, mandateId, fresh]))[0].ok
  it('som börjar efter uppsägningen gör inte den sända hävningen ogiltig', async () => {
    await terminate()
    const { review } = await approved()
    await sent(review.mandateId!, { aperak: 'positive' })
    await assigned('2027-01-21')
    expect(await current(review.mandateId!, false)).toBe(true)
  })
  it.each([['2027-01-05', 'NY13_anvisat_avtal'], ['2027-01-06', null]])('som börjar %s', async (start, block) => {
    await assigned(start)
    if (block) await expect(terminate()).rejects.toThrow(block)
    else expect(await terminate()).toMatchObject({ result: 'created' })
  })
})

describe('rättelse av fel vald uppsägning', () => {
  it('ett godkänt mandat slutar gälla när uppsägningen rättas, och rättelsen loggas', async () => {
    await terminate()
    const { review } = await approved()
    await expect(correct({ kind: 'other' }, ' ')).rejects.toThrow('supplier_termination_correction_reason_required')
    await correct({ kind: 'other', disconnectionRequested: null })
    expect(await mandate(review.mandateId!)).toBeNull()
    expect(await task()).toMatchObject({ title: 'Anmäl uppsägningen skriftligt till nätföretaget i dag', metadata: { termination_kind: 'other', externalCode: null, disconnectionRequested: null } })
    expect(await rows(`select actor_user_id, old_values ->> 'termination_kind' as old, new_values ->> 'termination_kind' as new, metadata ->> 'reason' as reason from public.audit_logs where action = 'supplier_termination_kind_corrected'`))
      .toEqual([{ actor_user_id: A.registrar, old: 'rescission', new: 'other', reason: 'Fel val i formuläret' }])
  })

  it('en rättad slutdag efter godkännandet kräver ett nytt underlag och en ny granskning', async () => {
    await terminate()
    const { review } = await approved()
    await correct({ supplyEndOn: '2027-01-25' }, 'Fel slutdag')
    expect(await mandate(review.mandateId!)).toBeNull()
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    const next = await must(reviewRescission(db, A, await must(archiveRescission(db, A, supply, '2027-01-25'))))
    expect(next).toMatchObject({ status: 'authorized', missing: [] })
    expect(await mandate(next.mandateId!)).toMatchObject({ effectiveAt: expect.stringContaining('2027-01-25T23:00:00') })
    expect(await mandate(review.mandateId!)).toBeNull()
  })

  it('den som rättade uppsägningen kan inte själv godkänna Z08H', async () => {
    await terminate({ kind: 'other', disconnectionRequested: null })
    await correct({}, 'Det var en hävning', A.reviewer)
    expect(await must(reviewRescission(db, A, await archived()))).toMatchObject({ status: 'held', missing: ['registered_rescission_separate_reviewer'] })
  })

  it('en sänd Z08H låser uppsägningen, men inte när nätföretaget har avvisat den', async () => {
    await terminate()
    const { review } = await approved()
    const { z08h } = await sent(review.mandateId!)
    await expect(correct({ supplyEndOn: '2027-01-25' })).rejects.toThrow('supplier_termination_z08h_sent')
    await answered(z08h, 'negative')
    await correct({ supplyEndOn: '2027-01-25' })
    expect((await task()).metadata.supplyEndOn).toBe('2027-01-25')
    expect(await mandate(review.mandateId!)).toBeNull()
  })

  it('en rättelse återställer inte rätten att sända för sent', async () => {
    await terminate()
    const { artifact } = await approved()
    at('2027-01-06T08:00:00+01:00')
    await must(approveLate(artifact.artifactId, 'Granskaren var sjuk'))
    await correct({ disconnectionRequested: true, disconnectedOn: '2026-01-10', disconnectionSource: SOURCE })
    expect((await must(readArtifact(artifact.artifactId))).sendBlock).toBe('z08h_late_send_requires_reason')
  })

  it('en upprepad registrering med andra uppgifter ändrar inget och säger att uppsägningen ska rättas', async () => {
    await terminate()
    const again = async (facts: Partial<SupplierTerminationFacts>, changes: { ground?: string; note?: string } = {}) => registerSupplierTerminationWithdrawal({ companyId: A.company, customerContractId: A.contract, customerId: A.customer,
      terminatedAt: TERMINATED, registeredAt: TERMINATED, ground: GROUND, actorUserId: A.registrar, ...RESCISSION, ...facts, ...changes })
    await expect(again({ kind: 'other', disconnectionRequested: null })).rejects.toThrow('supplier_termination_other_kind_recorded')
    for (const facts of [{ supplyEndOn: '2027-01-25' }, { supplyEndOn: null }, { disconnectionRequested: true, disconnectedOn: '2026-01-10', disconnectionSource: SOURCE }]) {
      await expect(again(facts)).rejects.toThrow('supplier_termination_other_facts_recorded')
    }
    for (const changes of [{ ground: 'En annan omständighet' }, { note: 'Ny notering' }]) await expect(again({}, changes)).rejects.toThrow('supplier_termination_ground_or_note_recorded')
    expect(await eventCount()).toBe(1)
    expect((await task()).metadata).toMatchObject({ termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false })
    expect((await again({})).result).toBe('existing')
  })

  /** Uppsägningen som den såg ut innan slaget efterfrågades: varken slag, svar om frånkoppling eller slutdag. */
  const beforeKind = (status = 'open') => asOwner(async () => {
    const strip = `metadata = metadata - array['termination_kind', 'supplyEndOn', 'disconnectionRequested', 'disconnectedOn', 'disconnectionSource', 'terminationKindSetBy', 'terminationKindSetAt']`
    await db.query(`update public.customer_contract_events set ${strip} where event_type = 'supplier_termination_withdrawal'`)
    await db.query(`update public.customer_operation_tasks set ${strip}, title = 'Äldre uppgift', status = $1::text, resolved_at = case when $1::text = 'open' then null else now() end where task_type = 'grid_termination_notice'`, [status])
  })

  it('en äldre uppsägning utan slag och slutdag kompletteras, granskas och blir Z08H', async () => {
    await terminate()
    await beforeKind()
    const artifact = await archived()
    expect(await must(reviewRescission(db, A, artifact))).toMatchObject({ status: 'held', missing: expect.arrayContaining(['registered_rescission_kind_missing']) })
    await expect(correct({ supplyEndOn: null })).rejects.toThrow('supplier_termination_end_required')
    await correct({}, 'Uppgifterna saknades')
    expect(await task()).toMatchObject({ title: 'Hävning: granska och sänd Z08H i dag', metadata: { termination_kind: 'rescission', supplyEndOn: LAST_DAY, disconnectionRequested: false } })
    const review = await must(reviewRescission(db, A, artifact))
    expect(review).toMatchObject({ status: 'authorized', missing: [] })
    expect((await z08hDraft(review.mandateId!)).draft).toMatchObject({ messageCode: 'Z08', rawPayload: expect.stringContaining('202701210000:203') })
    expect(await rows(`select old_values, new_values ->> 'supplyEndOn' as new, metadata ->> 'reason' as reason from public.audit_logs where action = 'supplier_termination_kind_corrected'`))
      .toEqual([{ old_values: { termination_kind: null, supplyEndOn: null, disconnectionRequested: null, disconnectedOn: null, disconnectionSource: null }, new: LAST_DAY, reason: 'Uppgifterna saknades' }])
  })

  it('en äldre uppgift som redan är stängd öppnas igen när det var en hävning, men inte vid annan uppsägning', async () => {
    await terminate()
    await beforeKind('completed')
    await correct({ kind: 'other', supplyEndOn: null, disconnectionRequested: null })
    expect(await task()).toMatchObject({ title: 'Äldre uppgift', status: 'completed', metadata: { termination_kind: 'other' } })
    await expect(correct({})).rejects.toThrow('supplier_termination_task_closed')
    await beforeKind('completed')
    await correct({})
    expect(await task()).toMatchObject({ title: 'Hävning: granska och sänd Z08H i dag', status: 'open', metadata: { termination_kind: 'rescission' } })
  })

  it('utan behörighet i bolaget nekas rättelsen', async () => {
    await terminate()
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', B.registrar)).rejects.toThrow('supplier_termination_correction_forbidden')
    await asOwner(() => db.query(`delete from public.user_permissions where user_id = $1 and permission_key = 'contracts.write'`, [A.reviewer]))
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', A.reviewer)).rejects.toThrow('supplier_termination_correction_forbidden')
    expect((await task()).metadata.termination_kind).toBe('rescission')
    expect(await rows(`select 1 from public.audit_logs where action = 'supplier_termination_kind_corrected'`)).toEqual([])
  })

  it('utan ny slutdag står den registrerade kvar vid annan uppsägning', async () => {
    await terminate()
    await correct({ kind: 'other', supplyEndOn: null, disconnectionRequested: null })
    expect((await task()).metadata.supplyEndOn).toBe(LAST_DAY)
  })
})

describe('uppgiften stängs av bevis', () => {
  it('positivt APERAK stänger uppgiften, och Z05L läggs till som bevis', async () => {
    await terminate()
    const { review } = await approved()
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    const message = await sent(review.mandateId!, { aperak: 'positive', z05l: true })
    expect(await settle()).toEqual({ completed: 1, failed: 0 })
    expect(await task()).toMatchObject({ status: 'completed', metadata: { z08hMessageId: message.z08h, aperakOutcome: 'positive', aperakMessageId: message.aperak, z05lMessageId: message.z05l, onTime: true } })
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    expect(await alarms()).toEqual([])
  })

  it('ett avvisat eller obesvarat Z08H håller uppgiften öppen', async () => {
    await terminate()
    const { review } = await approved()
    const { z08h } = await sent(review.mandateId!)
    await settle()
    expect(await task()).toMatchObject({ status: 'open', title: 'Z08H är sänd – invänta positivt APERAK i dag' })
    expect(await alarms()).toEqual([])
    at('2027-01-05T18:00:00+01:00')
    const rejection = await answered(z08h, 'negative')
    await settle()
    expect(await task()).toMatchObject({ status: 'open', title: 'Nätföretaget har avvisat Z08H', metadata: { aperakOutcome: 'negative' } })
    expect((await alarms()).map(alarm => [alarm.kind, alarm.event_key])).toEqual([['termination_rescission_rejected', `task:${(await task()).id}:rescission_rejected:${rejection}`]])
    at('2027-01-05T19:00:00+01:00')
    // Ett mandat räcker till ett Z08H. En ny sändning kräver ett nytt granskat underlag.
    const [supply] = await rows<{ period: string; rulePack: string }>(`select selector ->> 'supplyPeriodId' as period, selector ->> 'rulePackId' as "rulePack" from gridex_supply_rescission.artifacts`)
    const next = await must(archiveRescission(db, A, supply, LAST_DAY, undefined, { bytesBase64: Buffer.from('Nytt beslut om hävning. Avtalet hävs på grund av väsentligt kontraktsbrott.').toString('base64') }))
    await sent((await must(reviewRescission(db, A, next))).mandateId!)
    await settle()
    expect((await task()).metadata).not.toHaveProperty('aperakOutcome')
  })

  it('ett prov i testmiljön stänger inte uppgiften för ett bolag med skarp Ediel', async () => {
    await terminate()
    const { review } = await approved()
    await sent(review.mandateId!, { aperak: 'positive' })
    await asOwner(() => db.query(`insert into public.tenant_ediel_profiles(id, company_id, environment, market, is_enabled, valid_from) values ($1, $2, 'production', 'electricity', true, now() - interval '1 day')`, [PROFILE, A.company]))
    expect(await settle()).toEqual({ completed: 0, failed: 0 })
    expect((await task()).status).toBe('open')
  })

  it('larmar direkt, igen när dagen har passerat, och när svaret saknas', async () => {
    await terminate()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_unassigned'])
    await restart('2027-01-06T08:00:00+01:00')
    await terminate()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_late'])
    at(TERMINATED)
    const { review } = await approved()
    await sent(review.mandateId!)
    await settle()
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_unanswered'])
  })

  it('efter avvisning och rättelse larmar uppgiften igen, även när dagen har passerat', async () => {
    await terminate()
    const { review } = await approved()
    const { aperak } = await sent(review.mandateId!, { aperak: 'negative' })
    await settle()
    const before = (await alarms()).map(alarm => alarm.event_key)
    await correct({ supplyEndOn: '2027-01-25' })
    await settle()
    expect((await task()).metadata).not.toHaveProperty('aperakOutcome'); expect((await task()).metadata).not.toHaveProperty('z08hSentAt')
    const { id } = await task(), again = await alarms()
    expect(again.map(alarm => alarm.kind)).toEqual(['termination_rescission_unassigned'])
    expect(again[0].event_key).toBe(`task:${id}:rescission_unassigned:${aperak}`); expect(before).not.toContain(again[0].event_key)
    await asOwner(() => db.query(`update public.customer_operation_tasks set due_at = now() - interval '1 second' where id = $1`, [id]))
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_late'])
  })

  it('en sen men godkänd sändning larmar om saknat svar först när sändningsdagen är slut', async () => {
    await restart('2027-01-06T08:00:00+01:00')
    await terminate()
    const { review } = await (async () => { at(TERMINATED); return approved() })()
    await sent(review.mandateId!, { sentAt: '2027-01-06T08:00:00+01:00' })
    await settle()
    expect(await alarms()).toEqual([])
    const [{ metadata, id }] = await rows<Task>(`select id, metadata from public.customer_operation_tasks where task_type = 'grid_termination_notice'`)
    await asOwner(() => db.query(`update public.customer_operation_tasks set metadata = $2::jsonb where id = $1`, [id, JSON.stringify({ ...metadata, z08hSentAt: '2027-01-05T23:59:00+01:00' })]))
    expect((await alarms()).map(alarm => alarm.kind)).toEqual(['termination_rescission_unanswered'])
  })

  it('varken servern eller en inloggad kan stänga, ta bort eller ändra uppgiften vid sidan av beviset', async () => {
    await terminate()
    const { id } = await task()
    for (const sql of [`update public.customer_operation_tasks set status = 'done' where id = $1`, `update public.customer_operation_tasks set status = 'cancelled' where id = $1`,
      `update public.customer_operation_tasks set metadata = metadata || '{"aperakOutcome":"positive"}' where id = $1`, `update public.customer_operation_tasks set due_at = due_at + interval '1 day' where id = $1`, `delete from public.customer_operation_tasks where id = $1`]) {
      await db.exec('savepoint direct')
      await db.exec('set local role service_role')
      await expect(db.query(sql, [id])).rejects.toThrow('termination_notice_requires_evidence')
      await db.exec('rollback to savepoint direct')
    }
    await db.exec('set local role service_role')
    await db.query(`update public.customer_operation_tasks set status = 'in_progress' where id = $1`, [id])
    await db.exec('reset role')
    expect((await task()).status).toBe('in_progress')
  })

  it('ingen klient kan skapa uppgiften eller göra om en annan uppgift till den', async () => {
    await terminate()
    const { metadata } = await task()
    const forged = JSON.stringify({ ...metadata, lateSendApproval: { reason: 'förfalskad' } })
    const insert = (type: string) => db.query<{ id: string }>(`insert into public.customer_operation_tasks(company_id, customer_id, task_type, title, status, metadata) values ($1, $2, $3, 'Prov', 'open', $4::jsonb) returning id`, [A.company, A.customer, type, forged])
    const { rows: [ordinary] } = await insert('manual_review')
    for (const role of ['service_role', 'authenticated']) {
      for (const work of [() => insert('grid_termination_notice'), () => db.query(`update public.customer_operation_tasks set task_type = 'grid_termination_notice' where id = $1`, [ordinary.id])]) {
        await db.exec('savepoint forged')
        await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: A.registrar, role })}', true), set_config('request.jwt.claim.sub', '${A.registrar}', true); set local row_security = on; set local role ${role}`)
        await expect(work()).rejects.toThrow('termination_notice_requires_registration')
        await db.exec('rollback to savepoint forged')
      }
    }
    // En vanlig uppgift går fortfarande att skapa och ändra.
    await db.exec('set local role service_role')
    const { rows: [other] } = await insert('manual_review')
    await db.query(`update public.customer_operation_tasks set task_type = 'follow_up' where id = $1`, [other.id])
    await db.exec('reset role')
    expect(await rows(`select count(*)::int as n from public.customer_operation_tasks where task_type = 'grid_termination_notice'`)).toEqual([{ n: 1 }])
  })

  it('ett annat bolag når inte uppsägningen', async () => {
    await terminate()
    const { artifact } = await approved()
    expect((await readArtifact(artifact.artifactId, B)).error?.message).toBe('supply_rescission_artifact_unavailable')
    expect((await reviewRescission(db, B, artifact)).error).not.toBeNull()
    await expect(correct({ kind: 'other', disconnectionRequested: null }, 'Fel', B.registrar, B)).rejects.toThrow('supplier_termination_contract_not_in_company')
    expect((await task()).metadata.termination_kind).toBe('rescission')
  })
})

describe('larmkön med uppsägningarna ovanpå de äldre källorna', () => {
  const queueSection = () => { const sql = readFileSync(`supabase/migrations/${SAME_DAY_MIGRATION}`, 'utf8'), from = sql.indexOf('-- LARMKÖN:'); return sql.slice(from, sql.indexOf('\n$$;', sql.indexOf('CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1()', from)) + 4) }
  const functions = () => rows<{ name: string; definer: boolean; config: string[] | null; service: boolean; client: boolean; others: boolean; body: string }>(`select p.proname as name, p.prosecdef as definer, p.proconfig as config, has_function_privilege('service_role', p.oid, 'execute') as service,
    has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') as client,
    exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> p.proowner) as others, md5(p.prosrc) as body
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('gridex_ops_alarm_mail_queue_sources_v1', 'gridex_ops_alarm_mail_queue_v1') order by 1`)

  it('ger varje äldre slag, bytets 24 timmar och uppsägningen exakt en gång', async () => {
    await terminate()
    const alarmId = (n: number) => `26700000-0000-4000-8000-${String(800000 + n).padStart(12, '0')}`
    await asOwner(async () => {
      const work = (n: number, type: string, metadata: Record<string, string>) => db.query(`insert into public.customer_operation_tasks(id, company_id, customer_id, task_type, status, priority, title, due_at, metadata) values ($1, $2, $3, $4, 'open', 'critical', 'Syntetisk', now(), $5)`,
        [alarmId(n), A.company, A.customer, type, JSON.stringify({ environment: 'production', eventKey: String(n), lastResortTaskKey: String(n), ...metadata })])
      await work(1, 'ediel_response_risk', { answer: 'APERAK', edielMessageId: alarmId(21) })
      await work(2, 'ediel_response_risk', { answer: 'CONTRL', edielMessageId: alarmId(22) })
      await work(3, 'last_resort_urgent_review', { lastResortCaseId: alarmId(23) })
      await work(4, 'last_resort_notice', { lastResortMessageId: alarmId(24) })
      for (const [n, cause] of [[5, 'party_unclear'], [6, 'mandate_missing']] as const) await db.query(`insert into public.ediel_unresolved_items(id, company_id, issue_type, severity, status, environment, reason, raw_payload, extracted_identifiers)
        values ($1, null, 'ediel_response_risk', 'critical', 'open', 'production', 'Syntetisk', 'x', $2)`, [alarmId(n), JSON.stringify({ responseRisk: { eventKey: alarmId(n), cause } })])
      await db.query(`insert into public.ediel_outbox(id, company_id, ediel_message_id, status, lock_key, environment, current_send_attempt_id) values ($1, $2, $3, 'delivery_uncertain', 'k', 'production', $4)`, [alarmId(7), A.company, alarmId(27), alarmId(37)])
      await db.query(`insert into public.ediel_drift_alarms(id, company_id, environment, alarm_kind, alarm_key, severity, summary) values ($1, $2, 'production', 'ack_deadline_overdue', 'k', 'critical', 'x')`, [alarmId(8), A.company])
      await db.query(`insert into public.ediel_certificates(id, company_id, environment, status, usage, certificate_fingerprint, secret_reference, valid_to, warning_days_before_expiry, critical_days_before_expiry) values ($1, $2, 'production', 'active', 'sender_signing', 'syntetisk', 'syntetisk', now() + interval '5 days', 60, 30)`, [alarmId(9), A.company])
      await db.query(`insert into public.supplier_switch_requests(id, company_id, customer_id, site_id, metering_point_id, incoming_supplier_name) values ($1, $2, $3, $4, $5, 'Syntetiskt')`, [alarmId(10), A.company, A.customer, A.site, A.point])
      await db.query(`insert into public.ediel_rule_reviews(id, company_id, environment, rule_id, subject_type, subject_key, status, input_refs, outcome, rule_edition, review_hash, last_reviewed_at) values ($1, $2, 'production', 'T24', 'supplier_switch', 'syntetisk', 'late', $3, $4, 'syntetisk', $5, now())`,
        [alarmId(11), A.company, JSON.stringify({ switchRequestId: alarmId(10) }), JSON.stringify({ limitAt: '2027-01-05T10:00:00Z', alarm: { step: '15', phase: 'passed' }, alarms: [{ event: '15', step: '15', dueAt: '2027-01-05T10:00:00Z', phase: 'passed' }] }), 'a'.repeat(64)])
    })
    const queue = await rows<{ event_key: string; kind: string }>('select event_key, kind from public.gridex_ops_alarm_mail_queue_v1()')
    // Bytets larm känns igen på nyckeln. Slagets namn säger också om tiden är hotad eller har gått ut.
    expect(queue.map(alarm => alarm.event_key === `switch24h:${alarmId(11)}:15` ? 'switch_24h' : alarm.kind).sort()).toEqual(['ack_overdue', 'certificate_expiring', 'delivery_uncertain', 'last_resort_notice', 'last_resort_urgent_review', 'mandate_missing',
      'party_unclear', 'response_aperak', 'response_contrl', 'switch_24h', 'termination_rescission_unassigned'])
    expect(new Set(queue.map(alarm => alarm.event_key)).size).toBe(queue.length)
  })

  it('behåller SECURITY DEFINER och search_path, och bara ägaren får köra de namnbytta källorna', async () => {
    const config = ['search_path=pg_catalog'], top = 'gridex_ops_alarm_mail_queue_v1', all = await functions()
    expect(all.filter(layer => layer.name === top)).toEqual([expect.objectContaining({ definer: true, config, service: true, client: false })])
    // Senare larm kan ligga ovanpå. Varje lager under det översta är stängt för alla utom ägaren.
    const below = all.filter(layer => layer.name !== top)
    expect(below.map(layer => layer.name)).toContain('gridex_ops_alarm_mail_queue_sources_v1')
    for (const layer of below) expect(layer).toEqual(expect.objectContaining({ definer: true, config, service: false, client: false, others: false }))
  })

  it('en omkörning byter inte namn två gånger', async () => {
    // Senare larmlager lyfts av uppifrån, så att uppsägningens lager prövas.
    for (const layer of ['base', 'before_actor_test']) await db.exec(`do $$ begin if to_regprocedure('public.gridex_ops_alarm_mail_queue_${layer}_v1()') is not null then
      drop function public.gridex_ops_alarm_mail_queue_v1(); alter function public.gridex_ops_alarm_mail_queue_${layer}_v1() rename to gridex_ops_alarm_mail_queue_v1; end if; end $$`)
    const before = await functions()
    await db.exec(queueSection())
    expect(await functions()).toEqual(before)
  })

  it('avbryts med ett tydligt fel när bytets larm saknas i kön, och ändrar då inget', async () => {
    await db.exec(`drop function public.gridex_ops_alarm_mail_queue_v1();
      alter function public.gridex_ops_alarm_mail_queue_sources_v1() rename to gridex_ops_alarm_mail_queue_v1`)
    const older = readFileSync('supabase/migrations/20261223600000_ops_alarm_mail.sql', 'utf8'), from = older.indexOf('CREATE OR REPLACE FUNCTION public.gridex_ops_alarm_mail_queue_v1()')
    await db.exec(older.slice(from, older.indexOf('\n$$;', from) + 4))
    const before = await functions()
    await db.exec('savepoint order_guard')
    await expect(db.exec(queueSection())).rejects.toThrow('supplier_termination_alarm_queue_requires_20261226800000')
    await db.exec('rollback to savepoint order_guard')
    expect(await functions()).toEqual(before)
  })
})

it('ingen klientroll når de nya funktionerna', async () => {
  expect(await rows(`select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(array['anon', 'authenticated']) r
    where (n.nspname = 'public' and p.proname in ('gridex_complaint_block_gaps_v1', 'gridex_complaint_block_gaps_v2', 'gridex_termination_handler_eligible_v1', 'gridex_termination_notice_responsible_v1', 'gridex_set_termination_notice_responsible_v1', 'ediel_list_waiting_supply_rescissions_v1', 'ediel_supply_rescission_replaced_v1', 'gridex_rescission_bars_v1', 'gridex_apply_termination_kind_v1', 'gridex_record_supplier_termination_withdrawal_v3', 'gridex_correct_supplier_termination_kind_v1',
      'ediel_approve_late_supply_rescission_v1', 'gridex_settle_rescission_notices_v1', 'gridex_termination_notice_alarms_v1', 'gridex_ops_alarm_mail_queue_v1', 'gridex_complete_termination_grid_notice_v3')
      or n.nspname = 'gridex_supply_rescission' and p.proname in ('termination_blocks_v1', 'send_day_block_v1', 'other_original_v1', 'original_may_be_sent_v1', 'sent_rescission_v1', 'artifact_responsible_v1')) and has_function_privilege(r, p.oid, 'execute')`)).toEqual([])
  expect(await rows(`select has_function_privilege('service_role', 'public.gridex_record_supplier_termination_withdrawal_v2(uuid,uuid,uuid,timestamptz,timestamptz,timestamptz,text,text,date,text,date,text,text,uuid)', 'execute') as old`)).toEqual([{ old: false }])
})
