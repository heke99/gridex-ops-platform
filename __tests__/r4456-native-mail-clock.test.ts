import { afterEach, expect, it, vi } from 'vitest'
import { createRequestedChangeSupplyFixture } from '@/scripts/helpers/ediel-requested-change-native-fixture'
import { activatedSupply, endSupplyBySwitchZ05, type Ground } from '@/scripts/helpers/invoice-chain-native-fixture'

// Kör provens riktiga filbygge och profilkontroll. Varken databas, brevlåda eller SMTP används.
const local = vi.hoisted(() => {
  const stop = new Error('klart efter provets profilkontroll')
  const companyId = '00000000-0000-4000-8000-000000000001'
  const fixture = {
    sender: '54321', receiver: '12345', brpEdielId: '11111', external: '735999000000000017', companyId,
    customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' },
    gridAreaCode: 'TES', caseReference: 'CASE1', requestedStartDate: '2026-10-28',
  }
  const database = () => ({
    seedNormalSwitchNativeFixture: async () => fixture,
    literal: String,
    nativeSql() { throw stop },
  })
  return { fixture, database, stop, mail: vi.fn(), message: vi.fn() }
})
vi.mock('@/scripts/helpers/ediel-normal-switch-native-fixture', local.database)
vi.mock('@/scripts/helpers/billing-normal-switch-native-fixture', local.database)
vi.mock('@/scripts/helpers/originalMailboxNative', () => ({ seedOriginalMailboxNative: local.mail }))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: () => ({ from: 'nat@example.invalid' }) }))
vi.mock('@/lib/inbound-mail/inboundMatcher', () => ({ matchOutboundRequestForInbound: vi.fn(), matchMeteringPointForInbound: vi.fn() }))
vi.mock('@/lib/inbound-mail/inboundStatusUpdater', () => ({ createInboundEdielMessage: () => '00000000-0000-4000-8000-000000000002' }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: local.message }))

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.resetAllMocks() })

it.each([
  ['2027-03-31T23:59:59+02:00', 'E2SE6A', '26.A:r3'],
  ['2027-04-01T00:00:00+02:00', 'E2SE7A', '27.A:r1'],
  ['2027-04-20T12:00:00+02:00', 'E2SE7A', '27.A:r1'],
])('ändring och fakturakedja väljer fil och profil för samma mottagning %s', async (instant, association, edition) => {
  const received = new Date(instant)
  vi.setSystemTime(received)
  local.mail.mockImplementationOnce((_sql, _literal, { raw }) => {
    local.message.mockImplementationOnce((id: string) => ({
      id, company_id: local.fixture.companyId, environment: 'test', direction: 'inbound',
      message_code: 'Z04', raw_payload: raw, inbound_email_message_id: 'mail', rule_profile_key: 'PRODAT:Z04:L:' + edition,
    }))
    // Läsningen kan hinna passera svensk midnatt. Ankomsttiden ska ändå styra.
    vi.setSystemTime(received.getTime() + 2000)
    return { inboundEmailMessageId: 'mail', environment: 'test' }
  }).mockRejectedValue(local.stop)
  await expect.soft(createRequestedChangeSupplyFixture(vi.fn())).rejects.toBe(local.stop)
  vi.setSystemTime(received)
  await expect(activatedSupply(local.fixture.requestedStartDate)).rejects.toBe(local.stop)
  await expect(endSupplyBySwitchZ05(local.fixture as Ground, '2026-11-01')).rejects.toBe(local.stop)
  expect(local.mail).toHaveBeenCalledTimes(3)
  for (const [i, code] of ['Z04', 'Z04', 'Z05'].entries()) {
    const { raw, receivedAt } = local.mail.mock.calls[i][2]
    expect(receivedAt).toBe(received.toISOString())
    expect(raw).toContain('BGM+' + code + '+')
    expect.soft(raw).toContain('PRODAT:D:97A:UN:' + association)
  }
})
