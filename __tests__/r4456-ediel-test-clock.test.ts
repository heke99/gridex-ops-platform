import { afterEach, expect, it, vi } from 'vitest'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'
import { simulatedMeterDay, simulatedZ04 } from './helpers/newPrincipalMockNetwork'

afterEach(() => { vi.useRealTimers() })

// Z04 i de två lokala transportproven kommer med dagens datum, även för en äldre leveransperiod.
it.each([
  ['2026-12-31T23:59:59+01:00', 'E2SE6A'],
  ['2027-01-01T00:00:00+01:00', 'E2SE6A'],
  ['2027-03-31T23:59:59+02:00', 'E2SE6A'],
  ['2027-04-01T00:00:00+02:00', 'E2SE7A'],
  ['2027-04-20T12:00:00+02:00', 'E2SE7A'],
])('nätets provsvar följer den svenska sändningsdagen %s', (instant, expected) => {
  const receivedAt = new Date(instant)
  vi.setSystemTime(receivedAt)
  const fixture = {
    sender: '54321', receiver: '12345', brpEdielId: '11111', external: '735999000000000017',
    customerIdentity: { id: '199001011234' }, gridAreaCode: 'TES', caseReference: 'CASE1', requestedStartDate: '2026-10-28',
  }
  const original = EdifactEnvelopeCodec.encode({
    sender: fixture.sender, receiver: fixture.receiver, senderQualifier: '14', receiverQualifier: '14',
    acknowledgementRequest: true, environment: 'production', applicationReference: '23-DDQ-PRODAT', interchangeReference: 'N1',
    messages: [{ messageReference: '1', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: ['BGM+Z03+DOC+9+AB', 'DTM+137:202612101200:203', 'RFF+LI:CASE1'] }],
  })
  const token = 'PRODAT:D:97A:UN:' + expected
  expect.soft(simulatedZ04(original, fixture.external, '2027-05-01', fixture.sender)).toContain(token)
  expect.soft(buildCancellationProspectiveZ04(fixture, receivedAt)).toContain(token)
  expect(buildCancellationProspectiveZ04(fixture)).toContain('PRODAT:D:97A:UN:E2SE6A')
})

it.each(['2026-12-30', '2026-12-31', '2027-01-01'])('svenska sommarvärden skickade %s anger +0100 och mäter marknadsdygnet', async day => {
  vi.setSystemTime(new Date(day + 'T10:00:00+01:00'))
  const raw = await simulatedMeterDay({
    companyId: '00000000-0000-4000-8000-000000000001', actorUserId: 'actor', customerId: 'customer',
    siteId: 'site', pointId: 'point', gridId: 'grid', sender: '54321', agent: '51001', external: '735999000000000017',
  }, '2026-07-01')
  expect(raw).toContain("DTM+735:?+0100:406'")
  expect(raw).not.toContain("DTM+735:?+0200:406'")
  expect(raw).toContain('202607010000202607020000:719')
}, 120_000)
