import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/ediel/core/versionRegistry', () => ({ resolveCanonicalOutboundVersion: async () => '26.A' }))
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function fixture(code:'Z13'|'Z18', mode:'V'|'VH') {
  const basis: any = {
    status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 1,
    scopeBasisVersion: 1, permissionId: uid(3), permissionStateVersion: 0, code,
    environment: 'test', providerActorId: uid(4), dsoActorId: uid(5), legalSenderId: '21660',
    legalReceiverId: '54321', customerId: uid(6),
    customer: { personal_number: '199001011234', full_name: 'Synthetic Customer', country: 'SE', birth_date: '1990-01-01', street:'Gatan 1', postal_code:'11122', city:'Stad' },
    mode, requestedMethod: 'Z04', agreementReference: 'SOURCE-AGREEMENT', purposeCode: 'B72',
    frequency: 'D', reportingTerm: 'bounded', customerClassification: 'private', terminationReason: code==='Z18'?'B78':null,
    evidenceId: uid(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'DECLARED-FIXTURE', li: code==='Z18'?'OLD-LI':null,
    objects: [{ point: code==='Z18'?'735999999999999999':null, permissionId: code==='Z18'?'PERM-1':null, permissionEnd: '2026-12-31T23:00:00Z', product: '8716867000030', gridArea: 'TES',
      reportStart: mode==='VH'?'2025-09-01T00:00:00+01:00':'2026-09-01T00:00:00+01:00', reportEnd: mode==='VH'?'2026-01-01T00:00:00+01:00':'2027-01-01T00:00:00+01:00' }],
  }
  const intent: any = { market: 'electricity', messageFamily: 'PRODAT', businessProcess: 'metering_permission', direction: 'outbound',
    senderEdielId: '21660', receiverEdielId: '54321', idempotencyKey: 'DECLARED-INTENT', validationStatus: 'validated', renderStatus: 'not_rendered', outboxStatus: 'not_queued',
    id: uid(8), routeProfileId: uid(9), companyId: uid(1), environment: 'test', messageCode: code,
    transactionReference: 'OWN-LI', interchangeReference: 'OWN-UNB', messageReference: '1',
    applicationReference: '23-DGI-PRODAT', payload: { externalReference: 'OWN-DOCUMENT', authorizationReference: 'SOURCE-AGREEMENT' } }
  const routeContext: any = { companyId: uid(1), environment: 'test', actor: { tenantIdentity: { legalActorId: uid(4) }, legalActorEdielId: '21660' },
    senderEdielId: '21660', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
    receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(10) },
    routeRuntime: { route_profile_id: uid(9) }, mailbox: null, receiverEmail: '<e-post>' }
  return { basis, intent, routeContext, actorUserId: uid(11), outboundRequestId: uid(12) }
}
for (const [code,mode] of [['Z13','V'],['Z13','VH'],['Z18','V']] as const) it(`render ${code}${mode}`, async () => {
  try { const d = await buildServicePermissionDraft(fixture(code,mode)); console.log(`#### ${code}${mode}\n` + d.rawPayload!.split("'").join("'\n")) }
  catch (e) { console.log(`#### ${code}${mode} ERROR`, (e as Error).message) }
})
