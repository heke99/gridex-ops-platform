// masterplan: AT-Z13V-ESCO, AT-Z13VH-ESCO
// Fel i main (påvisat på 509b48072c): varje produktions-Z13 (V och VH) stoppades i renderingen med
// prodat_dependent_condition_undetermined:Z13:321,Z13:323, eftersom förhandskontrollen i send-läge
// krävde F321/F323 innan tråden fanns. De avgörs bara på den renderade tråden mot objektets eget
// underlag. Rättelsen flyttar prövningen dit utan att lätta något villkor: renderaren och
// sändningskontrollen (renderad ögonblicksbild) stoppar fortfarande när underlaget inte bär värdena.
// Samma fixtur som ediel-at-z13-esco-required-fields; databasen är en IO-gräns som aldrig nås.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
import { buildServiceReportingContext } from '@/lib/ediel/services/reporting'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { preflightEdielMessageRow } from '@/lib/ediel/core/messageBuilder/payloadPreflight'
import { validateProdatReportingPermission } from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type { CreateEdielMessageInput, EdielMessageRow } from '@/lib/ediel/types'

type Mode = 'V' | 'VH'
const now = Date.parse('2026-10-05T10:00:00Z')
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function fixture(mode: Mode) {
  const basis: ServicePermissionOriginBasis = {
    status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 1,
    scopeBasisVersion: 1, permissionId: uid(3), permissionStateVersion: 0, code: 'Z13',
    environment: 'test', providerActorId: uid(4), dsoActorId: uid(5), legalSenderId: '21660',
    legalReceiverId: '54321', customerId: uid(6),
    customer: { org_number: '5560360793', company_name: 'Synthetic Customer', country: 'SE', birth_date: '1990-01-01' },
    mode, requestedMethod: 'Z04', agreementReference: 'SOURCE-AGREEMENT', purposeCode: 'B72',
    frequency: 'D', reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: null,
    evidenceId: uid(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'DECLARED-FIXTURE', li: null,
    ...(mode === 'VH' ? { requestTiming: { version: 1, evidenceId: uid(7), sourceHash: 'a'.repeat(64), sourceReference: 'DECLARED-NETWORK',
      sourceVersion: 'DECLARED-HISTORY', networkStart: '2025-01-01', networkEnd: '2027-01-01',
      reviewId: uid(20), reviewerUserId: uid(21), reviewSequence: 1, scopeBasisVersion: 1, requestDay: '2026-10-05' } } : {}),
    objects: [{ point: null, permissionId: null, product: '8716867000030', gridArea: 'TES',
      reportStart: mode === 'V' ? '2026-09-01T00:00:00+01:00' : '2026-06-01T00:00:00+01:00',
      reportEnd: mode === 'V' ? '2027-01-01T00:00:00+01:00' : '2026-09-01T00:00:00+01:00' }],
  }
  const intent: EdielMessageIntent = {
    market: 'electricity', messageFamily: 'PRODAT', businessProcess: 'metering_permission', direction: 'outbound',
    senderEdielId: '99111', receiverEdielId: '54321', idempotencyKey: 'DECLARED-INTENT-' + mode,
    validationStatus: 'validated', renderStatus: 'not_rendered', outboxStatus: 'not_queued',
    id: uid(8), routeProfileId: uid(9), companyId: uid(1), environment: 'test', messageCode: 'Z13',
    transactionReference: 'OWN-Z13-LI', interchangeReference: 'OWN-UNB', messageReference: '1',
    applicationReference: '23-DGI-PRODAT', payload: { externalReference: 'OWN-DOCUMENT', authorizationReference: 'SOURCE-AGREEMENT' },
  }
  const routeContext = {
    companyId: uid(1), environment: 'test', actor: { tenantIdentity: { legalActorId: uid(4) }, legalActorEdielId: '21660' },
    senderEdielId: '99111', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
    receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(10) },
    routeRuntime: { route_profile_id: uid(9) }, mailbox: null, receiverEmail: 'dso@example.invalid',
  } as Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  return { basis, intent, routeContext, actorUserId: uid(11), outboundRequestId: uid(12) }
}
function inEnvironment<T extends ReturnType<typeof fixture>>(f: T, environment: 'test' | 'production'): T {
  f.basis.environment = environment; f.intent.environment = environment
  ;(f.routeContext as unknown as { environment: string }).environment = environment
  return f
}
// The persisted outbound row shape the send preflight and canonical decision read.
function messageRow(d: CreateEdielMessageInput): EdielMessageRow {
  return { id: uid(30), company_id: d.companyId, environment: d.environment ?? null, direction: 'outbound', message_standard: 'edifact',
    message_family: 'PRODAT', message_code: d.messageCode, status: 'queued', raw_payload: d.rawPayload ?? null, parsed_payload: d.parsedPayload ?? {},
    mime_type: d.mimeType ?? null, sender_ediel_id: d.senderEdielId ?? null, receiver_ediel_id: d.receiverEdielId ?? null,
    sender_sub_address: null, receiver_sub_address: null, application_reference: d.applicationReference ?? null,
    transport_type: d.transportType ?? null, mailbox: null, receiver_email: d.receiverEmail ?? null,
    communication_route_id: d.communicationRouteId ?? null, route_profile_id: d.routeProfileId ?? null,
    transaction_reference: d.transactionReference ?? null, created_at: '2026-10-05T10:00:00.000Z' } as unknown as EdielMessageRow
}
async function rendered(mode: Mode, environment: 'test' | 'production' = 'production') {
  const input = inEnvironment(fixture(mode), environment), draft = await buildServicePermissionDraft(input)
  const raw = draft.rawPayload!, wire = tokenizeEdifact(raw)
  const facts = (draft.parsedPayload!.prodatEngine as { registerEvidence: { facts: ProdatDependentConditionFacts } }).registerEvidence.facts
  const context = buildServiceReportingContext(input.basis, input.intent, input.routeContext, input.actorUserId)
  return { input, draft, raw, wire, facts, context, row: messageRow(draft) }
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); vi.clearAllMocks()
  io.rpc.mockImplementation(() => { throw Error('UNEXPECTED_DB') })
  io.from.mockImplementation(() => { throw Error('UNEXPECTED_DB') })
})
afterEach(() => { vi.useRealTimers(); expect(io.rpc).not.toHaveBeenCalled(); expect(io.from).not.toHaveBeenCalled() })

describe.each(['V', 'VH'] as const)('produktions-Z13%s', mode => {
  it('renderas, och F321/F323 avgörs på den renderade tråden innan sändningskontrollen godkänner', async () => {
    const f = await rendered(mode)
    expect(f.draft).toMatchObject({ environment: 'production', status: 'draft', messageCode: 'Z13' })
    const statuses = (f.draft.parsedPayload!.prodatEngine as { dependentConditionStatuses: { id: string, status: string, decisionPhase?: string }[] }).dependentConditionStatuses
    for (const id of ['Z13:321', 'Z13:323']) {
      expect(statuses.find(s => s.id === id)).toMatchObject({ decisionPhase: 'rendered_wire_reporting', status: expect.stringMatching(/^(required|not_required)$/) })
    }
    expect(validateProdatReportingPermission({ code: 'Z13', rawSegments: f.wire.segments.map(s => s.raw), una: f.wire.una, facts: f.facts, reportingContext: f.context })).toEqual([])
    const preflight = preflightEdielMessageRow(f.row, 'send', undefined, f.context)
    expect(preflight.issues.filter(i => i.severity === 'error')).toEqual([]); expect(preflight.ok).toBe(true)
    expect(resolveCanonicalRuntimeDecision(f.row).applicationDecision).toBe('accepted')
  })

  it('utan objektets eget rapporteringsunderlag stoppas produktionsrenderingen fortfarande', async () => {
    const f = inEnvironment(fixture(mode), 'production')
    // Objektets underlag bär en annan fullmaktsreferens (ANJ) än den som renderas: F321/F323 kan inte avgöras på tråden.
    const mismatched = { ...f, intent: { ...f.intent, payload: { ...f.intent.payload, authorizationReference: 'OTHER-AGREEMENT' } } }
    await expect(buildServicePermissionDraft(mismatched)).rejects.toThrow(/^prodat_render_blocked:Z13:.*PRODAT_REPORTING_UNDETERMINED/)
    // Samma avvikelse i prov stoppas inte i renderingen men bär det blockerande felet vidare.
    await expect(buildServicePermissionDraft(inEnvironment({ ...fixture(mode), intent: { ...fixture(mode).intent, payload: { ...fixture(mode).intent.payload, authorizationReference: 'OTHER-AGREEMENT' } } }, 'test'))).resolves.toBeTruthy()
    const g = await rendered(mode)
    const issues = validateProdatReportingPermission({ code: 'Z13', rawSegments: g.wire.segments.map(s => s.raw), una: g.wire.una, facts: {}, reportingContext: g.context })
    expect(issues.map(i => i.code)).toEqual(expect.arrayContaining(['PRODAT_REPORTING_UNDETERMINED']))
  })

  it('i prov oförändrat; villkoren förblir synliga och sändningskontrollen stoppar obestämda värden', async () => {
    expect((await rendered(mode, 'test')).draft).toMatchObject({ environment: 'test', status: 'draft' })
    // Förhandsbeslutet visar fortfarande F321/F323 som obestämda (inget sätts till avgjort före tråden).
    const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: 'Z13', subtypeOrReasonCode: mode === 'V' ? 'S17' : 'S18', direction: 'outbound',
      referenceDate: '2026-10-05', mode: 'send', prodatDependentFacts: { market: 'electricity' } })
    expect(policy.prodatDependentConditions.filter(c => ['321', '323'].includes(c.fieldNumber)).map(c => c.status)).toEqual(['undetermined', 'undetermined'])
    // En renderad ögonblicksbild där F321 är obestämd släpps inte i produktion.
    const f = await rendered(mode)
    const engine = f.draft.parsedPayload!.prodatEngine as { dependentConditionStatuses: { id: string, status: string }[] }
    const tampered = { ...f.row, parsed_payload: { ...(f.row.parsed_payload as object), prodatEngine: { ...engine,
      dependentConditionStatuses: engine.dependentConditionStatuses.map(s => s.id === 'Z13:321' ? { ...s, status: 'undetermined' } : s) } } }
    expect(preflightEdielMessageRow(tampered as typeof f.row, 'send', undefined, f.context).ok).toBe(false)
    expect(tokenizeEdifact(f.raw).segments.some(s => s.tag === 'UNB')).toBe(true)
  })
})
