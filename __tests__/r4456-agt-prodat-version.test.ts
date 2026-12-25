// r4456: V03
import { afterEach, expect, it, vi } from 'vitest'
import { createEdielSupplierAgtOutboundCommand } from '@/lib/ediel/testing/agtEngine'

const create = vi.hoisted(() => vi.fn())
// Verklig AGT-mall, serialisering och register. Övriga fältkrav och lagring provas separat.
vi.mock('@/lib/ediel/core/messageBuilder', () => ({ preflightEdielPayload: () => ({ blocking: false, issues: [] }) }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalOutboundMessage: create }))
vi.mock('@/lib/ediel/db', () => ({ listEdielTestRuns: async () => [], createEdielMessageEvent: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/ediel/core/actorRegistry', () => ({ resolveCanonicalActorContext: async () => null }))
vi.mock('@/lib/ediel/testing/agtRuntime', () => ({
  getEdielAgtSupplierRuntime: async () => ({
    actor: { actor_ediel_id: '12345', mailbox: 'syntetisk' }, issues: [],
    systemTestSettings: { testPortalEdielId: '54321', testPortalEmail: 'syntetisk@example.invalid' },
    prodat: { route: { id: 'route', company_id: 'A' }, profile: { id: 'profile', company_id: 'A',
      sender_ediel_id: '12345', receiver_ediel_id: '54321', application_reference: '23-DDQ-PRODAT' } },
  }),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it.each([
  ['2027-03-31T21:59:59Z', '26A', 'E2SE6A'],
  ['2027-03-31T22:00:00Z', '27A', 'E2SE7A'],
  ['2027-10-30T22:15:00Z', '27A', 'E2SE7A'],
])('AGT väljer samma PRODAT-utgåva i UNH och i meddelandet vid %s', async (time, version, association) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(time))
  create.mockResolvedValue({ id: 'syntetiskt-meddelande' })
  for (const [testCaseCode, messageCode] of [['L1', 'Z03'], ['L7', 'Z09']]) {
    await createEdielSupplierAgtOutboundCommand({ actorUserId: 'user', companyId: 'A', testCaseCode, balanceResponsibleEdielId: '99999' })
    const { baseInput } = create.mock.lastCall![0]
    expect(baseInput).toMatchObject({ messageFamily: 'PRODAT', messageCode, messageVersion: version,
      environment: 'test', testFlag: 1, parsedPayload: { agtApprovalVersion: '2026A', agtTestCaseCode: testCaseCode } })
    expect(baseInput.rawPayload).toContain(`+PRODAT:D:97A:UN:${association}'`)
  }
})
