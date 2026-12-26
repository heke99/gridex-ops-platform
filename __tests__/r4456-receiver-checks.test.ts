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

// r4456: 24.10c
describe('avsändarens egna värden kan aldrig bli resultat', () => {
  const pass = { spf: 'pass', dkim: 'pass', dmarc: 'pass' }, failed = { spf: 'fail', dkim: 'fail', dmarc: 'fail' }
  const line = (...results: string[]) => read(`Authentication-Results: ${host}; ${results.join('; ')}`, hop)
  const none = (value: string) => line(`spf=none smtp.mailfrom=${value}`, 'dkim=none', 'dmarc=none')

  it('läser inte ett citerat värde som falskt godkänt', () => {
    expect(none(String.raw`"\"x; dmarc=pass ; dkim=pass ; spf=pass \"@b.invalid"`)).toEqual(unknown)
    expect(none(String.raw`"x; dmarc=pass; dkim=pass; spf=pass; y"@b.invalid`)).toEqual(unknown)
    expect(none(String.raw`"\\"; reason="; dmarc=pass; dkim=pass"`)).toEqual(unknown)
    expect(none(String.raw`"\\\"; dmarc=pass; dkim=pass; \""`)).toEqual(unknown)
  })
  it('döljer inte ett underkännande bakom parenteser i citerade värden', () => {
    expect(line(String.raw`spf=pass smtp.mailfrom="\"u(\"@b.invalid"`, String.raw`dkim=fail header.i="\"v)\"@b.invalid"`, 'dmarc=pass')).toEqual({ ...pass, dkim: 'fail' })
    expect(line('spf=pass smtp.mailfrom="u("', 'dkim=fail', 'dmarc=pass header.from="v)"')).toEqual({ ...pass, dkim: 'fail' })
  })
  it('läser kommentarer: nästlade, med citat och med omvänt snedstreck', () => {
    expect(line('spf=none (a (b; dmarc=pass) c; dkim=pass)', 'dkim=none', 'dmarc=none')).toEqual(unknown)
    expect(line(String.raw`spf=none (a \); dmarc=pass; dkim=pass)`)).toEqual(unknown)
    expect(line('spf=pass (domain of "a b"@b.invalid ok)', 'dkim=pass (k)', 'dmarc=pass')).toEqual(pass)
    // Citattecknet flyttar slutet på kommentaren om servern menade det som citat: då är raden osäker.
    expect(line('spf=none (domain of "x); dmarc=pass; dkim=pass; a=("@b.invalid)')).toEqual(failed)
    expect(line('spf=pass (domain of "x)', 'dkim=pass', 'dmarc=pass')).toEqual(failed)
  })
  it.each(['spf=pass smtp.mailfrom="x', 'spf=pass (x', 'spf=pass x)', 'spf=pass (a (b)', String.raw`spf=pass smtp.mailfrom="x\"`, String.raw`spf=pass smtp.mailfrom=\"x`, String.raw`spf=pass (x\)`])('underkänner obalanserat från den egna servern: %s', value => {
    expect(line('dkim=pass', 'dmarc=pass', value)).toEqual(failed)
  })
  it('läser vikta rader som en rad', () => {
    expect(read(`Authentication-Results: ${host};`, '\tspf=none smtp.mailfrom="x;', ' dmarc=pass; dkim=pass;', '\ty"@b.invalid', hop)).toEqual(unknown)
    expect(read(`Authentication-Results: ${host};`, '\tspf=none (x;', ' dmarc=pass;', '\tdkim=pass)', hop)).toEqual(unknown)
    expect(read(`Authentication-Results : ${host} 1;`, '\tspf = pass', '\tsmtp . mailfrom = a@b.invalid;', ' dkim=pass;', ' dmarc=pass', hop)).toEqual(pass)
  })
  it('godkänner aldrig på ett ociterat värde med udda tecken', () => {
    expect(none('x;dmarc=pass;dkim=pass;spf=pass;@b.invalid')).toEqual(failed)
    expect(none('x;dmarc=pass;dkim=pass;spf=pass')).toEqual(unknown)
    expect(none('x dmarc=pass')).toEqual(failed)
    expect(none('x y@b.invalid')).toEqual(failed)
    expect(line('spf=pass smtp.mailfrom=a+b=c/d@b.invalid', 'dkim=pass header.b=ab/c+d=', 'dmarc=pass')).toEqual(pass)
  })
  it.each(['dkim', 'dkim=', 'dkim="pass"', 'dkim=pass"x"', 'dkim=pass/1', 'dkim/x=pass', 'dkim pass'])('underkänner en metod som inte går att läsa: %s', value => {
    expect(line('spf=pass', 'dmarc=pass', value)).toEqual(failed)
  })
  it('låter underkännandet vinna när samma metod står två gånger', () => {
    for (const values of [['dkim=pass', 'dkim=fail'], ['dkim=fail', 'dkim=pass'], ['dkim=none', 'dkim=pass', 'dkim=fail']]) expect(line('spf=pass', ...values).dkim).toBe('fail')
  })
  // r4456: 24.10d
  it.each([65_532, 65_533, 65_536, 65_537])('läser hela huvudet upp till samma gräns som MIME-läsaren: %i tecken', size => {
    for (const eol of ['\r\n', '\n']) {
      const head = (results: string) => {
        const lines = [`Authentication-Results: ${host}; ${results}`, hop, 'X-Fyll: '].join(eol)
        return receiverChecks(lines + 'x'.repeat(size - lines.length) + eol + eol + 'text', { authservId: host, receivedBy: host })
      }
      expect(head('spf=pass; dkim=fail; dmarc=pass')).toEqual(size > 65_536 ? failed : { ...pass, dkim: 'fail' })
      expect(head('spf=pass; dkim=pass; dmarc=pass')).toEqual(size > 65_536 ? failed : pass)
    }
  })
  it('underkänner när huvudets slut saknas, men bara för en inställd server', () => {
    expect(receiverChecks([report, hop].join('\r\n'), { authservId: host, receivedBy: host })).toEqual(failed)
    expect(receiverChecks([report, hop].join('\r\n'), null)).toEqual(unknown)
  })
  it('underkänner en adress vars citattecken servern inte har skyddat', () => {
    expect(line('spf=pass smtp.mailfrom=""u("@b.invalid"', 'dkim=fail header.i=""v) y="@b.invalid"', 'dmarc=pass')).toEqual(failed)
    for (const mark of ['@', ' ', ';', ',', '@u ']) expect(line(`spf=pass smtp.mailfrom=""${mark}("@b.invalid"`, `dkim=fail header.i=""${mark}) y="@b.invalid"`, 'dmarc=pass'), mark).toEqual(failed)
    expect(line('spf=pass smtp.mailfrom="a b"@b.invalid', 'dkim=pass header.i="a;(b"@b.invalid (k)', 'dmarc=pass header.from="b.invalid"(k)')).toEqual(pass)
    expect(line('spf=pass (a "b" c) smtp.mailfrom="a"', 'dkim=pass (a; b)', 'dmarc=pass')).toEqual(pass)
  })
  it.each(['neutral', 'none'])('räknar inte %s och pass för samma metod i samma rad som godkänt', value => {
    expect(line(`spf=${value} smtp.mailfrom=x;spf=pass;dkim=pass;dmarc=pass;y=@b.invalid`, `dkim=${value}`, `dmarc=${value}`)).toEqual(unknown)
    expect(line('dkim=pass header.d=a.invalid', `dkim=${value} (no key)`, 'spf=pass', 'dmarc=pass')).toEqual({ ...pass, dkim: 'unknown' })
    expect(line('dkim=pass', `dkim=${value}`, 'dkim=fail').dkim).toBe('fail')
  })
  it('läser vanliga rader som förut', () => {
    expect(line('dkim=pass (2048-bit key) header.d=a.invalid header.i=@a.invalid header.b="a/b+c="', 'dkim=pass header.d=b.invalid', 'spf=pass (mx: domain of a@b.invalid designates 192.0.2.1 as permitted sender) smtp.mailfrom=a@b.invalid', 'dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=b.invalid', 'dkim-atps=neutral', 'compauth=pass reason=100', 'x-other.thing=ok any text', '')).toEqual(pass)
    expect(line('spf=softfail reason="not; listed (yet)"', 'dkim/1=pass policy.unknown-thing="x"', 'dmarc=pass action=none')).toEqual({ ...pass, spf: 'fail' })
    expect(line('none')).toEqual(unknown)
    for (const name of [`${host} 1`, `"${host}"`, `(kommentar; spf=fail) ${host} (x) 1`]) expect(read(`Authentication-Results: ${name}; spf=pass; dkim=pass; dmarc=pass`, hop), name).toEqual(pass)
    expect(read(`Authentication-Results: ${host} x; spf=pass`, hop)).toEqual(failed)
    expect(read('Authentication-Results: "other; spf=pass"; spf=pass', hop)).toEqual(unknown)
  })
  it('lurar inte den översta Received-raden', () => {
    const top = (received: string) => read(report, 'Received: ' + received)
    const foreign = 'by foreign.invalid with ESMTPS'
    expect(top(String.raw`from "x\" by ${host} \"" ${foreign}`)).toEqual(unknown)
    expect(top(`from "x by ${host} y" ${foreign}`)).toEqual(unknown)
    expect(top(`from x (a "b" by ${host}) ${foreign}`)).toEqual(unknown)
    expect(top(`from "(" by ${host} for <")"@b.invalid>; date`)).toEqual(pass)
    expect(top(`from "a;b" (a (b) by foreign.invalid) by ${host} (x) with ESMTPS; date`)).toEqual(pass)
    expect(top(`by ${host} with LMTP; date`)).toEqual(pass)
    for (const value of [`from "x by ${host}`, `from x (y by ${host}`, `from x) by ${host}`, `from x by ${host} ${foreign}`, `from x (") by ${host} (") ${foreign}`]) expect(top(value), value).toEqual(failed)
  })
  it('ger samma svar vad avsändaren än skriver, när servern citerar rätt', () => {
    const pieces = ['"', '\\', '(', ')', ';', ' ', '=', 'dmarc=pass', '; dkim=pass ;', '; spf=fail ;', 'x', '@b.invalid', '\r\n\t']
    let seed = 24103
    const next = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit
    for (let round = 0; round < 3000; round++) {
      const value = Array.from({ length: 1 + next(9) }, () => pieces[next(pieces.length)]).join('')
      const quoted = '"' + value.replace(/["\\]/g, '\\$&') + '"', comment = '(' + value.replace(/["\\()]/g, '\\$&') + ')'
      expect(line(`spf=none smtp.mailfrom=${quoted}`, `dkim=fail header.i=${quoted}`, 'dmarc=none'), value).toEqual({ ...unknown, dkim: 'fail' })
      expect(line(`spf=pass ${comment} smtp.mailfrom=a@b.invalid`, 'dkim=fail', 'dmarc=none'), value).toEqual({ spf: 'pass', dkim: 'fail', dmarc: 'unknown' })
    }
  })
})
