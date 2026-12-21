import { beforeEach, expect, it, vi } from 'vitest'
import { registerEdielFile } from '@/lib/ediel/fileEngine'

const io = vi.hoisted(() => ({ sync: vi.fn(), store: vi.fn(), event: vi.fn() }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({ syncActorTestingForMessage: io.sync }))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/core/kernel', () => ({
  resolveInboundAcceptedVersions: async () => [],
  registerInboundCanonicalMessage: io.store,
}))
const input = {
  companyId: 'A', actorUserId: 'operator', mode: 'agt', direction: 'inbound',
  ownActorEdielId: '11111', testPortalEdielId: '22222',
  rawPayload: "UNA:+.? 'UNB+UNOC:3+22222:ZZ+11111:ZZ+261220:1000+REF1'" +
    "UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z04::260+DOC1+9'UNT+3+1'UNZ+1+REF1'",
} as const
beforeEach(() => {
  vi.resetAllMocks()
  io.store.mockResolvedValue({
    id: 'm', company_id: 'A', direction: 'inbound', status: 'received',
    environment: 'test', test_flag: 1, message_family: 'PRODAT', message_code: 'Z04',
  })
})
it('stores an AGT file without selecting a competing run or sending ahead of the admin decision', async () => {
  await expect(registerEdielFile(input)).resolves.toMatchObject({ id: 'm' })
  expect(io.store).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    input: expect.objectContaining({ companyId: 'A', environment: 'test', testFlag: 1,
      senderEdielId: '22222', receiverEdielId: '11111' }),
  }))
  expect(io.event).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventType: 'received' }))
  expect(io.sync).not.toHaveBeenCalled()
})
it.each([{ testPortalEdielId: '33333' }, { ownActorEdielId: '44444' }])(
  'rejects a conflicting AGT endpoint before persistence %j', async change => {
    await expect(registerEdielFile({ ...input, ...change })).rejects.toThrow('AGT-originalets')
    expect(io.store).not.toHaveBeenCalled()
    expect(io.sync).not.toHaveBeenCalled()
  },
)
