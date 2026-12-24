// r4456: NY.43
// En rättelse av eget Z18V skrivs för hand. Den ska bära dagens datum både när den förbereds och när
// den lämnar oss. Bara databasens och vägvalets portar är fixturer. Påhittade parter, inget sänds.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), intent: vi.fn(), finalize: vi.fn(), queue: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn() }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: async () => ({ route: { id: 'route' }, actor: { marketRoles: ['energy_service_company'] }, routeRuntime: { route_profile_id: 'profile' }, applicationReference: '23-DGI-PRODAT' }) }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: async () => ({ id: 'request' }) }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: io.intent }))
vi.mock('@/lib/ediel/intent/prodatRecoveryGateway', () => ({ finalizeRecoveryDraft: io.finalize, queueRecoveryDraft: io.queue }))
vi.mock('@/lib/ediel/recovery/correctionReferences', () => ({ prepareProdatCorrectionReferences: async (input: { correctedRawPayload: string }) => input.correctedRawPayload }))

import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { assertPermissionEndIsToday } from '@/lib/ediel/prodat/dayBoundary327'
import { prepareProdatRecoveryDraft } from '@/lib/ediel/recovery/prodatRecovery'
import { outboxErrorText } from '@/lib/ediel/outbox/errorText'
import { loadRecoveryReportingValidationContext } from '@/lib/ediel/recovery/reportingContext'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [company, operation, actor, assignment, originalId, intentId, customer, correctionId, ack] = [1, 2, 3, 4, 5, 6, 8, 9, 10].map(uid)
const POINT = '735999000000000017'
const wire = (...dates: string[]) => EdifactEnvelopeCodec.encode({ sender: '12345', receiver: '54321', senderSubAddress: null, receiverSubAddress: null, interchangeReference: `IC${dates.join('')}`.slice(0, 14),
  acknowledgementRequest: true, environment: 'test', applicationReference: '23-DGI-PRODAT', messages: [{ messageReference: '1', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
    businessSegments: ['BGM+Z18+DOC1+9', 'NAD+FR+12345:160:SVK', 'NAD+DO+54321:160:SVK', ...dates.flatMap((date, i) => [`LIN+${i + 1}++${POINT}:::9`, 'RFF+LI:LI-1', ...(date ? [`DTM+164:${date}:203`] : [])])] }] })
const basis = { status: 'authorized', companyId: company, assignmentId: assignment, assignmentVersion: 2, scopeBasisVersion: 1, code: 'Z18', environment: 'test', customerId: customer,
  customer: { org_number: '5560360793', company_name: 'Testkund', country: 'SE' }, mode: 'V', terminationReason: 'B80', li: 'LI-1', objects: [{ point: POINT, permissionId: 'PERM-1', product: '8716867000030', permissionEnd: '2026-12-20T23:00:00+00:00' }] }
const message = (own: Record<string, unknown>) => ({ company_id: company, direction: 'outbound', message_family: 'PRODAT', message_code: 'Z18', environment: 'test', customer_id: customer, ...own })
const original = message({ id: originalId, intent_id: intentId, interchange_reference: 'ORIGINAL', raw_payload: wire('202612210000'), parsed_payload: { sourcePermissionBasis: basis } })
let rows: Record<string, unknown>[], service: boolean
const recovery = (raw: string) => ({ originalMessageId: originalId, sourceOriginMessageId: originalId, operationId: operation, sourceAckMessageId: ack, kind: 'aperak_correction',
  correctedPayloadHash: createHash('sha256').update(raw).digest('hex'), allowedObjects: [{ point: POINT, identityAgency: '9', li: 'LI-1', customerIdentity: '5560360793', reason: 'B80' }] })
function answer(raw: string) {
  let bound: string | null = null
  io.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === 'ediel_prepare_prodat_recovery_v1' ? { status: 'authorized', operationId: operation, originalMessageId: originalId, kind: 'aperak_correction', previousAttemptId: null, newMessageId: bound }
    : name === 'ediel_service_permission_message_basis_v1' ? service ? { basis, intentId, actorUserId: actor } : null : recovery(raw) }))
  io.finalize.mockImplementation(async ({ params }: { params: { draft: { rawPayload: string } } }) => {
    bound = correctionId
    rows.push(message({ id: correctionId, status: 'draft', source_operation_id: operation, original_message_id: originalId, raw_payload: params.draft.rawPayload }))
    return rows.at(-1)
  })
}
const prepare = (raw: string) => { answer(raw); return prepareProdatRecoveryDraft({ companyId: company, actorUserId: actor, originalMessageId: originalId, operationId: operation, sourceAckMessageId: ack, correctedRawPayload: raw }) }
const send = (raw: string) => { answer(raw); return loadRecoveryReportingValidationContext(message({ id: correctionId, source_operation_id: operation, original_message_id: originalId, raw_payload: raw }) as unknown as EdielMessageRow, actor) }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T09:00:00Z') })
  rows = [original]; service = true
  io.intent.mockResolvedValue({ id: uid(11) })
  io.from.mockImplementation(() => {
    let id: string
    const query = { select: () => query, eq: (key: string, value: string) => { if (key === 'id') id = value; return query }, maybeSingle: async () => ({ data: rows.find(row => row.id === id) ?? null, error: null }) }
    return query
  })
})
afterEach(() => { vi.useRealTimers() })

const NOT_TODAY = 'ediel_permission_correction_date_not_today'
describe('NY.43: en rättelse av eget Z18V bär dagens datum', () => {
  it('rättelsen med dagens datum förbereds', async () => {
    expect(await prepare(wire('202612220000'))).toMatchObject({ status: 'prepared', messageId: correctionId })
    expect(io.finalize).toHaveBeenCalledOnce()
  })
  it('rättelsen med datumet från det nekade meddelandet förbereds inte', async () => {
    await expect(prepare(wire('202612210000'))).rejects.toThrow(NOT_TODAY)
    expect(io.intent).not.toHaveBeenCalled(); expect(io.finalize).not.toHaveBeenCalled(); expect(io.queue).not.toHaveBeenCalled()
  })
  it('rättelsen med dagens datum får lämna oss, men inte nästa dag', async () => {
    await expect(send(wire('202612220000'))).resolves.toEqual({ status: 'qualified', context: undefined })
    vi.setSystemTime(new Date('2026-12-22T23:00:00Z'))
    await expect(send(wire('202612220000'))).rejects.toThrow(NOT_TODAY)
    await expect(send(wire('202612230000'))).resolves.toEqual({ status: 'qualified', context: undefined })
  })
  it('utkorgen säger att rättelsen måste göras om, inte att uppsägningen ska begäras igen', async () => {
    const reason = await send(wire('202612210000')).then(() => '', (error: Error) => error.message)
    expect(outboxErrorText(reason)).toBe('Rättelsen skickades inte: den bär ett tidigare datum. Gör om rättelsen med dagens datum.')
    expect(outboxErrorText('P0001: ediel_permission_termination_date_not_today')).toContain('Begär uppsägningen igen')
    expect(outboxErrorText('ett annat fel')).toBeNull()
    expect(outboxErrorText(null)).toBeNull()
  })
  it('varje anläggning prövas', async () => {
    await expect(send(wire('202612220000', '202612210000'))).rejects.toThrow(NOT_TODAY)
  })
  it('ett Z18 som inte hör till ett uppdrag hos oss prövas inte här', async () => {
    service = false
    await expect(send(wire('202612210000'))).resolves.toEqual({ status: 'qualified', context: undefined })
  })
  it.each([['kl. 23.59 svensk sommartid', '2026-07-01T21:59:00Z', '202607010000'], ['kl. 00.01 svensk sommartid', '2026-07-01T22:01:00Z', '202607020000']])('%s är det den svenska dagens datum', (_name, now, today) => {
    expect(() => assertPermissionEndIsToday(wire(today), new Date(now))).not.toThrow()
    expect(() => assertPermissionEndIsToday(wire(today === '202607010000' ? '202607020000' : '202607010000'), new Date(now))).toThrow(NOT_TODAY)
  })
})
