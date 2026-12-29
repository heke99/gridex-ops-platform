import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { registerEdielFile } from '@/lib/ediel/fileEngine'
import { messageVersionWindow } from '@/lib/ediel/adminMessageVersion'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ receive: vi.fn(), prepare: vi.fn(), event: vi.fn() }))
vi.mock('@/lib/ediel/config', () => ({}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/core/kernel', () => ({
  registerInboundCanonicalMessage: io.receive, createCanonicalOutboundMessage: io.prepare,
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T10:00:00Z') })
  io.receive.mockResolvedValue({ id: 'received' })
  io.prepare.mockResolvedValue({ id: 'prepared' })
})
afterEach(() => { vi.useRealTimers() })

function file(direction: 'inbound' | 'outbound', descriptor: string, app = '', extra = '') {
  const bgm = descriptor.includes('04A') ? '312' : '305'
  const parties = direction === 'inbound' ? '22222:ZZ+11111:ZZ' : '11111:ZZ+22222:ZZ'
  return registerEdielFile({
    companyId: 'company', actorUserId: 'operator', mode: 'internal_test', direction,
    rawPayload: "UNA:+.? 'UNB+UNOC:3+" + parties + "+261229:1000+TEST1++" + app + "'" +
      "UNH+1+APERAK:" + descriptor + "'BGM+" + bgm + "+DOC1+34'" + extra + "UNT+3+1'UNZ+1+TEST1'",
  })
}

for (const direction of ['inbound', 'outbound'] as const) {
  it.each([['96A', 'E2SE6A'], ['04A', 'E5SE5A']])('verifierar APERAK ' + direction + ' %s %s före registrering', async (release, version) => {
    await file(direction, 'D:' + release + ':UN:' + version)
    const inbound = direction === 'inbound'
    const write = inbound ? io.receive : io.prepare
    expect(write).toHaveBeenCalledTimes(1)
    expect(inbound ? io.prepare : io.receive).not.toHaveBeenCalled()
    const input = write.mock.calls[0][0][inbound ? 'input' : 'baseInput']
    expect(input).toMatchObject({
      messageFamily: 'APERAK', messageVersion: version,
      validationReport: { resolvedVersion: version, acceptedVersions: inbound ? [version] : [] },
    })
    expect(io.event).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['D:96A:UN:E2SE3B'], ['D:96A:UN:E5SE5A'], ['D:04A:UN:E2SE6A'], ['D:04A:UN'],
    ['D:04A:UN:E5SE5A', '23-DDQ-PRODAT'], ['D:96A:UN:E2SE7A'], ['D:96A:UN:E2SE6A', '', "UNH+2+APERAK:D:04A:UN:E5SE5A'"],
  ])('stoppar felaktig eller oklar APERAK ' + direction + ' %s', async (descriptor: string, app?: string, extra?: string) => {
    await expect(file(direction, descriptor, app, extra)).rejects.toThrow(/APERAK/)
    expect(io.receive).not.toHaveBeenCalled()
    expect(io.prepare).not.toHaveBeenCalled()
    expect(io.event).not.toHaveBeenCalled()
  })
}

it('håller isär mottagning och sändning vid svenskt versionsbyte', async () => {
  vi.setSystemTime(new Date('2027-03-31T22:30:00Z'))
  await file('inbound', 'D:96A:UN:E2SE6A')
  expect(io.receive.mock.calls[0][0].input.validationReport.acceptedVersions).toEqual(['E2SE7A', 'E2SE6A'])
  await expect(file('outbound', 'D:96A:UN:E2SE6A')).rejects.toThrow(/APERAK/)
  expect(io.prepare).not.toHaveBeenCalled()
  await file('outbound', 'D:96A:UN:E2SE7A')
  expect(io.prepare.mock.calls[0][0].baseInput.messageVersion).toBe('E2SE7A')
  const common = { company_id: 'a', environment: 'test', message_standard: 'edifact' }
  const original = { ...common, id: 'source', direction: 'inbound', message_family: 'PRODAT' } as EdielMessageRow
  const ack = { ...common, related_message_id: 'source', direction: 'outbound', message_family: 'APERAK',
    message_created_at: '2027-03-31T22:30:00Z' } as EdielMessageRow
  expect((await messageVersionWindow(ack, original))?.selectedVersion).toBe('E2SE7A')
  expect((await messageVersionWindow({ ...ack, message_created_at: '2027-03-31' }, original))?.selectedVersion).toBe('E2SE6A')
})
