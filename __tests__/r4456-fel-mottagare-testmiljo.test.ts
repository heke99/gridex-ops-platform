// r4456: SV.11, SIM-14
// Ett negativt APERAK vid fel mottagare ska ha samma testflagga (UNB/0035) som originalet. Beslutets underlag bär inte flaggan,
// och utan den nekar databasen svaret. Beslut, rutt och lagring är påhittade här. Hela kedjan provas i den lokala simuleringen AT-07.
import { beforeEach, expect, it, vi } from 'vitest'
import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ evidence: {} as Record<string, unknown>, persist: vi.fn(), outbox: vi.fn() }))
const COMPANY = '10000000-0000-4000-8000-000000000001', SOURCE = '10000000-0000-4000-8000-000000000002', ACTOR = '10000000-0000-4000-8000-000000000003'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: { status: 'decided', companyId: '10000000-0000-4000-8000-000000000001' }, error: null }) } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/ack/prodatCommonHeaderRejectionAuthority', () => ({ readProdatCommonHeaderRejectionEvidence: async () => ({ evidence: io.evidence }), commonHeaderReplyApplicationReference: () => '23-DDQ-PRODAT' }))
vi.mock('@/lib/ediel/ack/technicalSyntaxAuthority', () => ({ requireEdielTechnicalSyntaxAckEvidence: async () => {
  const { transport } = io.evidence.identities as { transport: Record<string, unknown> }
  return { environment: io.evidence.environment, sourceHash: 'h', syntaxAssessmentId: 's', syntaxDecision: 'accepted',
    originalUNB: { interchangeReference: transport.interchangeReference, applicationReference: '23-DDQ-PRODAT', sender: transport.senderComponents, receiver: transport.receiverComponents } }
} }))
vi.mock('@/lib/ediel/ack/prodatCommonHeaderNegativeAckRoute', () => ({ readProdatCommonHeaderNegativeAckRoute: async () => ({ route: { id: 'r' }, routeRuntime: { route_profile_id: 'p' }, senderEdielId: '22222', receiverEdielId: '11111',
  senderSubAddress: null, receiverSubAddress: null, senderEmail: 'a@example.invalid', receiverEmail: 'b@example.invalid', mailbox: 'a@example.invalid', smtpHost: 'x', smtpPort: 465 }) }))
vi.mock('@/lib/ediel/rulebook/validator', async original => ({ ...await original<Record<string, unknown>>(), validateRulebookMessageWithRegistry: async (input: { prodatCommonHeaderRejectionEvidence: unknown }) => ({ fieldRuleSource: 'common_header_source', blocking: false, prodatCommonHeaderRejectionEvidence: input.prodatCommonHeaderRejectionEvidence }) }))
vi.mock('@/lib/ediel/core/ackPolicy', async original => ({ ...await original<Record<string, unknown>>(), readProtectedOutboundAckReplay: async () => null }))
vi.mock('@/lib/ediel/core/atomicAckPersistence', () => ({ persistAtomicOutboundAck: io.persist }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: io.outbox }))
import { queueWrongRecipientAck } from '@/lib/ediel/ack/wrongRecipientAck'

beforeEach(() => { io.persist.mockReset(); io.outbox.mockReset(); io.persist.mockImplementation(async message => ({ id: 'ack', ...message })) })

it.each([['test', '1', 1], ['production', '', 0]] as const)('i miljön %s får svaret originalets testflagga', async (environment, flag, testFlag) => {
  const raw = `UNA:+.? 'UNB+UNOC:3+11111:ZZ+22222:ZZ+261222:0800+REF1++23-DDQ-PRODAT++++${flag}'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04+DOK1+9+AB'DTM+137:202612220800:203'NAD+FR+11111:160:SVK+++++++SE'NAD+DO+39999:160:SVK+++++++SE'LIN+1++735999100000000014:::9'RFF+LI:LI1'UNT+8+1'UNZ+1+REF1'`
  const party = (id: string) => ({ id, identityComponents: [id, '160', 'SVK'], country: 'SE' })
  io.evidence = { basis: 'legal_receiver_unknown', negativeField: { fieldCode: '208', ercCode: '42', text: 'Felaktigt Mottagare (Ediel-ID) 39999' }, environment, sourceHash: 'h', syntaxAssessmentId: 's', sourceReceivedAt: '2026-12-22T08:00:00Z',
    // Som i databasen: transporten har parter och referens men ingen testflagga.
    identities: { family: 'PRODAT', transport: { interchangeReference: 'REF1', uciReference: 'REF1', senderComponents: ['11111', 'ZZ'], receiverComponents: ['22222', 'ZZ'] }, legalSender: party('11111'), legalReceiver: party('39999'), applicationReference: '23-DDQ-PRODAT' } }
  const sourceMessage = { id: SOURCE, company_id: null, environment, direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04', message_standard: 'edifact', raw_payload: raw, interchange_reference: 'REF1' } as unknown as EdielMessageRow
  expect(await queueWrongRecipientAck({ actorUserId: ACTOR, companyId: COMPANY, sourceMessage })).toEqual({ status: 'queued', ackMessageId: 'ack' })
  const [message] = io.persist.mock.calls[0], wire = tokenizeEdifact(message.rawPayload)
  expect(message).toMatchObject({ environment, testFlag })
  expect(segmentComposite(wire.segments.find(segment => segment.tag === 'UNB'), 11, wire.una)[0] ?? '').toBe(flag)
  expect(message.rawPayload).toContain('ERC+42::260')
})
