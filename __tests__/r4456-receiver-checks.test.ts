import { afterEach, describe, expect, it, vi } from 'vitest'
import { receiverChecks, receivingServer } from '@/lib/ediel/transport/receiverChecks'

const host = 'mx.example.invalid'
const hop = 'Received: from sender.invalid by ' + host + ' with ESMTPS'
const report = 'Authentication-Results: ' + host + '; spf=pass; dkim=pass; dmarc=pass'
const unknown = { spf: 'unknown', dkim: 'unknown', dmarc: 'unknown' }
function read(...lines: string[]) {
  return receiverChecks([...lines, '', report].join('\r\n'), { authservId: host, receivedBy: host })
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

// r4456: 24.10b
describe('servern har ett namn i Received och ett annat i Authentication-Results', () => {
  const imap = 'imap.example.invalid', authserv = 'mail.example.invalid', by = 'smtpin.example.invalid'
  const pass = { spf: 'pass', dkim: 'pass', dmarc: 'pass' }
  const received = `Received: from sender.invalid (sender.invalid [192.0.2.1])\r\n\tby ${by} (Server 1.2 OK)\r\n\twith ESMTPS id prov-1\r\n\t(Client did not present a certificate)\r\n\tfor <ediel@example.invalid>;\r\n\tFri, 25 Dec 2026 10:00:00 +0100 (CET)`
  const results = (spf = 'pass', dkim = 'pass', dmarc = 'pass', name = authserv) =>
    `Authentication-Results: ${name};\r\n\tdmarc=${dmarc} (p=NONE sp=NONE) header.from="sender.invalid";\r\n\tdkim=${dkim} header.d="sender.invalid" header.s="prov" header.a="rsa-sha256";\r\n\tspf=${spf} smtp.mailfrom="post@sender.invalid"`
  const upstream = 'Received: from inre.invalid by sender.invalid with ESMTP; Fri, 25 Dec 2026 09:59:00 +0100'
  const from = 'From: Prov <post@sender.invalid>'
  function pin(settings: Partial<Record<'IMAP_HOST' | 'AUTHSERV_ID' | 'RECEIVED_BY', string>> = {}) {
    for (const [key, value] of Object.entries({ IMAP_HOST: imap, AUTHSERV_ID: authserv, RECEIVED_BY: by, ...settings })) vi.stubEnv('GRIDEX_SHARED_EDIEL_PRODUCTION_' + key, value)
  }
  const check = (...headers: string[]) => receiverChecks([...headers, from, '', 'text'].join('\r\n'), receivingServer(imap, 'production'))
  afterEach(() => vi.unstubAllEnvs())

  it('godkänner och underkänner enligt den egna serverns rad', () => {
    pin()
    expect(check(results(), received, upstream)).toEqual(pass)
    expect(check(results('fail', 'pass', 'fail'), received, upstream)).toEqual({ spf: 'fail', dkim: 'pass', dmarc: 'fail' })
  })
  it('låter ett underkännande vinna oavsett ordning', () => {
    pin()
    expect(check(results(), results('pass', 'fail'), received)).toMatchObject({ dkim: 'fail' })
    expect(check(results('pass', 'fail'), results(), received)).toMatchObject({ dkim: 'fail' })
  })
  it('räknar aldrig en förfalskad rad under den översta Received', () => {
    pin()
    expect(check(received, results(), upstream)).toEqual(unknown)
    // Avsändaren har lagt in både en falsk Received och en falsk rad ovanför den.
    expect(check(received, results(), received, upstream)).toEqual(unknown)
    expect(check(results('fail', 'fail', 'fail'), received, results(), received)).toEqual({ spf: 'fail', dkim: 'fail', dmarc: 'fail' })
    // Utan den egna serverns Received överst räknas inget.
    expect(check(results(), upstream, received)).toEqual(unknown)
  })
  it('räknar inte ARC eller en annan servers rad', () => {
    pin()
    expect(check('ARC-' + results().replace(': ', ': i=1; '), received)).toEqual(unknown)
    expect(check('ARC-' + results(), received)).toEqual(unknown)
    for (const name of ['other.example.invalid', 'x' + authserv, authserv + '.other', by]) expect(check(results('pass', 'pass', 'pass', name), received), name).toEqual(unknown)
  })
  it('jämför båda namnen exakt', () => {
    for (const settings of [{ RECEIVED_BY: 'example.invalid' }, { RECEIVED_BY: 'smtpin.example' }, { RECEIVED_BY: '*.example.invalid' }, { AUTHSERV_ID: 'example.invalid' }, { AUTHSERV_ID: by, RECEIVED_BY: authserv }]) {
      pin(settings)
      expect(check(results(), received), JSON.stringify(settings)).toEqual(unknown)
    }
  })
  it('använder ett namn för båda när RECEIVED_BY saknas, och inget alls utan de andra två', () => {
    pin({ RECEIVED_BY: '' })
    expect(receivingServer(imap, 'production')).toEqual({ authservId: authserv, receivedBy: authserv })
    expect(check(results(), received)).toEqual(unknown)
    expect(check(results(), received.replace(by, authserv))).toEqual(pass)
    pin({ AUTHSERV_ID: '' })
    expect(receivingServer(imap, 'production')).toBeNull()
    expect(check(results(), received)).toEqual(unknown)
    pin({ IMAP_HOST: '' })
    expect(receivingServer(imap, 'production')).toBeNull()
    pin()
    expect(receivingServer('other.example.invalid', 'production')).toBeNull()
    expect(receivingServer(imap, 'test')).toBeNull()
  })
})
