import { expect, it } from 'vitest'
import { receiverChecks } from '@/lib/ediel/transport/receiverChecks'

const host = 'mx.example.invalid'
const hop = 'Received: from sender.invalid by ' + host + ' with ESMTPS'
const report = 'Authentication-Results: ' + host + '; spf=pass; dkim=pass; dmarc=pass'
const unknown = { spf: 'unknown', dkim: 'unknown', dmarc: 'unknown' }
function read(...lines: string[]) {
  return receiverChecks([...lines, '', report].join('\r\n'), host)
}
it('reads the local report before the first hop, never the body or a supplied lower report', () => {
  expect(read(report, hop)).toEqual({ spf: 'pass', dkim: 'pass', dmarc: 'pass' })
  expect(read(hop, report, hop)).toEqual(unknown)
  expect(read(report, hop.replace(host, 'foreign.invalid'))).toEqual(unknown)
  expect(read(report.replace(host, host + '.other'), hop)).toEqual(unknown)
  expect(read(report)).toEqual(unknown)
  expect(read(hop)).toEqual(unknown)
  expect(receiverChecks([report, hop, '', 'body'].join('\n'), null)).toEqual(unknown)
})
it.each(['spf', 'dkim', 'dmarc'])('never masks a negative %s result with another pass', method => {
  expect(read(report, 'Authentication-Results: ' + host + ';', '  ' + method + '=fail (reason)', hop)[method as keyof typeof unknown]).toBe('fail')
})
