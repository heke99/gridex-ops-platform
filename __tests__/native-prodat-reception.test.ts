import { afterEach, expect, it, vi } from 'vitest'
import { nativeProdatReception } from '@/scripts/helpers/nativeProdatReception'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

afterEach(() => vi.useRealTimers())

it.each([
  ['2027-03-31T23:59:59+02:00', 'E2SE6A', '26.A:r3'],
  ['2027-04-01T00:00:00+02:00', 'E2SE7A', '27.A:r1'],
  ['2027-04-15T00:00:00+02:00', 'E2SE7A', '27.A:r1'],
])('samma mottagning styr versionskod, nätets svar och profil vid %s', (instant, selectedVersion, edition) => {
  const received = new Date(instant)
  vi.setSystemTime(received)
  const reception = nativeProdatReception()
  vi.setSystemTime(received.getTime() + 2000)
  const f = {
    sender: '54321', receiver: '12345', brpEdielId: '11111', external: '735999000000000017',
    customerIdentity: { id: '199001011234' }, gridAreaCode: 'TES', caseReference: 'CASE1', requestedStartDate: '2027-05-01',
  }
  expect(reception.receivedAt).toBe(received.toISOString())
  expect(reception.edition).toBe(edition)
  expect(reception.version).toEqual({ selectedVersion, messageTypeToken: 'PRODAT:D:97A:UN:' + selectedVersion })
  expect(buildCancellationProspectiveZ04(f, reception.received)).toContain(reception.version.messageTypeToken)
  expect(buildCancellationProspectiveZ04(f)).toContain('PRODAT:D:97A:UN:E2SE6A')
})
