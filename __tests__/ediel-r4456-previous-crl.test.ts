// r4456: SV.03, R26
// Den föregående spärrlistan används vidare när ingen ny går att hämta. Riktig OpenSSL och egna
// testnycklar: två CA (v2 och v3), giltiga, utgångna och spärrade mottagarcertifikat.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import { verifyEdielCertificateTrust, type EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { crlTransportDecision } from '@/lib/ediel/security/crl/crlRefresh'
import { effectiveCrlTimeLimit } from '@/lib/ediel/security/crl/crlSendGate'
import { crlAlarmPreviousListText } from '@/lib/ediel/security/crl/crlAlarmText'
import { crlDerToPem, parseCrl } from '@/lib/ediel/security/crl/derCrl'

const HOUR = 3_600_000, DAY = 24 * HOUR
// En minut fram, så att test-CA:erna som skapas nedan redan gäller.
const now = new Date(Math.floor(Date.now() / 1000) * 1000 + 60_000)
const HELD = 'certificate_trust_pkix_or_fresh_authenticated_crl_failed'
const scope = { companyId: '10000000-0000-4000-8000-000000000001', environment: 'test' as const, receiverEdielId: 'synthetic-receiver' }
const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256.replaceAll(':', '').toLowerCase()
const stamp = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
let dir: string
const p = (name: string) => join(dir, name)
const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' })

type Ca = { pem: string; leaf: string; crl: (from: number, to: number) => string; issue: (name: string, options?: { bits?: string; to?: number }) => string; revoke: (name: string) => void }
function createCa(name: string, parent?: string): Ca {
  if (parent) {
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', p(`${name}.key`), '-out', p(`${name}.csr`), '-subj', `/CN=Synthetic ${name}`])
    openssl(['ca', '-config', p(`${parent}.cnf`), '-batch', '-notext', '-extfile', p('old.ext'), '-extensions', 'ca', '-startdate', stamp(now.getTime() - 5 * DAY), '-in', p(`${name}.csr`), '-out', p(`${name}.pem`)])
  } else openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p(`${name}.key`), '-out', p(`${name}.pem`), '-days', '30', '-subj', `/CN=Synthetic ${name}`,
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])
  writeFileSync(p(`${name}.txt`), ''); writeFileSync(p(`${name}.serial`), '1000'); writeFileSync(p(`${name}.number`), '1000')
  writeFileSync(p(`${name}.cnf`), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p(`${name}.txt`)}\nnew_certs_dir=${dir}\ncertificate=${p(`${name}.pem`)}\nprivate_key=${p(`${name}.key`)}\nserial=${p(`${name}.serial`)}\ncrlnumber=${p(`${name}.number`)}\ndefault_days=20\ndefault_crl_days=1\ndefault_md=sha256\npolicy=policy\nunique_subject=no\nx509_extensions=recipient\n[policy]\ncommonName=supplied\n[recipient]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,keyEncipherment\nextendedKeyUsage=emailProtection\n`)
  const issue: Ca['issue'] = (leaf, options = {}) => {
    const file = `${name}-${leaf}`
    openssl(['req', '-new', '-newkey', `rsa:${options.bits ?? '2048'}`, '-nodes', '-keyout', p(`${file}.key`), '-out', p(`${file}.csr`), '-subj', `/CN=${file}`])
    openssl(['ca', '-config', p(`${name}.cnf`), '-batch', '-startdate', stamp(now.getTime() - 5 * DAY), ...(options.to ? ['-enddate', stamp(options.to)] : []), '-in', p(`${file}.csr`), '-out', p(`${file}.pem`)])
    return readFileSync(p(`${file}.pem`), 'utf8')
  }
  return {
    pem: readFileSync(p(`${name}.pem`), 'utf8'), issue, leaf: issue('leaf'),
    revoke: leaf => openssl(['ca', '-config', p(`${name}.cnf`), '-revoke', p(`${name}-${leaf}.pem`)]),
    crl: (from, to) => {
      openssl(['ca', '-config', p(`${name}.cnf`), '-gencrl', '-crl_lastupdate', stamp(from), '-crl_nextupdate', stamp(to), '-out', p('list.pem')])
      return readFileSync(p('list.pem'), 'utf8')
    },
  }
}

/** Samma lista utan nextUpdate (valfritt i DER). Underskriften stämmer inte längre, men tiden läses först. */
function withoutNextUpdate(pem: string): string {
  const read = (buffer: Buffer, at: number) => {
    const first = buffer[at + 1], size = first < 128 ? 0 : first & 127
    const length = size ? buffer.readUIntBE(at + 2, size) : first, start = at + 2 + size
    return { tag: buffer[at], start, end: start + length }
  }
  const children = (buffer: Buffer) => {
    const outer = read(buffer, 0), parts: Array<{ tag: number; raw: Buffer }> = []
    for (let at = outer.start; at < outer.end;) { const { tag, end } = read(buffer, at); parts.push({ tag, raw: buffer.subarray(at, end) }); at = end }
    return parts
  }
  const sequence = (parts: Buffer[]) => {
    const body = Buffer.concat(parts), size = Buffer.alloc(4); size.writeUInt32BE(body.length)
    return Buffer.concat([Buffer.from([0x30, 0x84]), size, body])
  }
  const [list, ...rest] = children(parseCrl(Buffer.from(pem)).der)
  const fields = children(list.raw), times = fields.flatMap((field, index) => field.tag === 0x17 || field.tag === 0x18 ? [index] : [])
  expect(times).toHaveLength(2)
  return crlDerToPem(sequence([sequence(fields.filter((_, index) => index !== times[1]).map(field => field.raw)), ...rest.map(part => part.raw)]))
}

let v2: Ca, v3: Ca, sub: Ca, subCurrent: string, subPrevious: string, v2CurrentRevoked: string, v2SubRevoked: string, subTomorrow: string, noNextUpdate: string, expiredCa: string, expiredLeaf: string, shortKeyLeaf: string, revokedLeaf: string
let v2Previous: string, v2Current: string, v2Tomorrow: string, v3Current: string, v3Previous: string, v2PreviousRevoked: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-previous-crl-'))
  writeFileSync(p('old.ext'), '[ca]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
  v2 = createCa('v2'); v3 = createCa('v3'); sub = createCa('sub', 'v2')
  expiredLeaf = v2.issue('expired', { to: now.getTime() - HOUR }); shortKeyLeaf = v2.issue('short', { bits: '1024' }); revokedLeaf = v2.issue('revoked')
  const at = now.getTime()
  v2Previous = v2.crl(at - DAY, at - 2 * HOUR); v2Current = v2.crl(at - HOUR, at + DAY); v2Tomorrow = v2.crl(at + DAY, at + 2 * DAY)
  subCurrent = sub.crl(at - HOUR, at + DAY); subPrevious = sub.crl(at - DAY, at - HOUR)
  v3Current = v3.crl(at - HOUR, at + DAY); v3Previous = v3.crl(at - DAY, at - HOUR)
  openssl(['req', '-new', '-key', p('v2.key'), '-out', p('v2-old.csr'), '-subj', '/CN=Synthetic v2'])
  openssl(['ca', '-config', p('v2.cnf'), '-selfsign', '-batch', '-extfile', p('old.ext'), '-extensions', 'ca', '-startdate', stamp(at - 5 * DAY), '-enddate', stamp(at - HOUR), '-in', p('v2-old.csr'), '-out', p('v2-old.pem')])
  expiredCa = readFileSync(p('v2-old.pem'), 'utf8')
  v2.revoke('revoked'); v2PreviousRevoked = v2.crl(at - DAY / 2, at - 2 * HOUR)
  v2CurrentRevoked = v2.crl(at - HOUR / 2, at + DAY)
  subTomorrow = sub.crl(at + DAY, at + 2 * DAY)
  openssl(['ca', '-config', p('v2.cnf'), '-revoke', p('sub.pem')]); v2SubRevoked = v2.crl(at - DAY / 2, at - 2 * HOUR)
  noNextUpdate = withoutNextUpdate(v2Current)
}, 60_000)
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const authority = (leaves: string[], crls: string[], change: Partial<EdielCertificateTrustAuthority> = {}): EdielCertificateTrustAuthority => ({
  ...scope, registrationId: 'synthetic-registration', registerVersion: 'first', originalReference: 'synthetic://unit', originalSha256: 'a'.repeat(64), authorizationReference: 'synthetic://unit',
  validFrom: new Date(now.getTime() - 5 * DAY).toISOString(), validTo: new Date(now.getTime() + 5 * DAY).toISOString(),
  recipientFingerprints: leaves.map(fingerprint), anchors: [v2.pem, v3.pem], intermediates: [], crls, ...change })
const verify = (leafPem: string, crls: string[], change: Partial<EdielCertificateTrustAuthority> = {}) =>
  verifyEdielCertificateTrust({ scope, leafPem, authority: authority([leafPem], crls, change), now })

describe('SV.03 mottagarens certifikat prövas mot den föregående listan', () => {
  it('godtar ett giltigt certifikat som inte finns i den utgångna listan, och loggar listans tider', async () => {
    const result = await verify(v2.leaf, [v2Previous])
    const times = parseCrl(Buffer.from(v2Previous))
    expect(result).toMatchObject({ verified: true, previousCrl: true, leafFingerprint: fingerprint(v2.leaf), crlTimes: [{
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/), thisUpdate: times.thisUpdate.toISOString(), nextUpdate: times.nextUpdate!.toISOString(), usedForRecipient: true }] })
    if (result.verified) expect(result.crlTimes!.map(list => list.sha256)).toEqual(result.crlSha256)
  })
  it('en aktuell lista ger previousCrl: false', async () => {
    expect(await verify(v2.leaf, [v2Current])).toMatchObject({ verified: true, previousCrl: false })
  })
  it('stoppar ett certifikat som står i den föregående listan och säger att det är spärrat', async () => {
    expect(await verify(revokedLeaf, [v2PreviousRevoked])).toEqual({ verified: false, code: HELD, revoked: true })
    expect(await verify(v2.leaf, [v2PreviousRevoked])).toMatchObject({ verified: true, previousCrl: true })
  })
  it('säger inte spärrat när felet är ett annat', async () => {
    expect(await verify(v2.leaf, [v3Current])).toEqual({ verified: false, code: HELD })
  })
  it('bedömer varje CA:s lista för sig', async () => {
    expect(await verify(v3.leaf, [v2Previous, v3Current])).toMatchObject({ verified: true, previousCrl: false,
      crlTimes: [{ usedForRecipient: false }, { usedForRecipient: true }] })
    expect(await verify(v2.leaf, [v2Previous, v3Current])).toMatchObject({ verified: true, previousCrl: true })
    expect(await verify(v2.leaf, [v2Previous, v3Previous])).toMatchObject({ verified: true, previousCrl: true })
  })
  it('den nyaste listan från samma CA gäller', async () => {
    expect(await verify(v2.leaf, [v2Previous, v2Current])).toMatchObject({ verified: true, previousCrl: false })
  })
  it('läser alla listor i samma sparade text, så att en nyare spärr aldrig missas', async () => {
    for (const newer of [v2PreviousRevoked, v2CurrentRevoked]) {
      expect(await verify(revokedLeaf, [v2Previous + newer])).toEqual({ verified: false, code: HELD, revoked: true })
      expect(await verify(revokedLeaf, [newer + v2Previous])).toEqual({ verified: false, code: HELD, revoked: true })
    }
    expect(await verify(v2.leaf, [v2Previous + v2Current])).toMatchObject({ verified: true, previousCrl: false, crlTimes: [{}, {}] })
    expect(await verify(v2.leaf, [v2Previous + v2Tomorrow])).toEqual({ verified: false, code: HELD })
    expect(await verify(v2.leaf, [v2Previous + v2Current.slice(0, 200)])).toEqual({ verified: false, code: HELD })
  })
  it('rotens lista räknas med också när en mellanliggande CA är betrodd', async () => {
    for (const change of [{ anchors: [sub.pem, v2.pem] }, { anchors: [v2.pem], intermediates: [sub.pem] }]) {
      for (const [crls, previousCrl] of [[[v2Previous, subCurrent], true], [[v2Current, subPrevious], true], [[v2Current, subCurrent], false]] as const)
        expect(await verify(sub.leaf, [...crls], change)).toMatchObject({ verified: true, previousCrl, crlTimes: [{ usedForRecipient: true }, { usedForRecipient: true }] })
      expect(await verify(sub.leaf, [subCurrent], change)).toEqual({ verified: false, code: HELD })
    }
  })
  it('stoppar när en mellanliggande CA är spärrad i rotens föregående lista', async () => {
    expect(await verify(sub.leaf, [v2SubRevoked, subCurrent], { anchors: [v2.pem], intermediates: [sub.pem] })).toEqual({ verified: false, code: HELD, revoked: true })
  })
  it('stoppar när en CA i kedjan har en lista från i morgon och en annan har den föregående', async () => {
    const change = { anchors: [v2.pem], intermediates: [sub.pem] }
    expect(await verify(sub.leaf, [v2Previous, subTomorrow], change)).toEqual({ verified: false, code: HELD })
    expect(await verify(sub.leaf, [v2Tomorrow, subPrevious], change)).toEqual({ verified: false, code: HELD })
  })
  it('stoppar ett utgånget certifikat också med föregående lista', async () => {
    expect(await verify(expiredLeaf, [v2Previous])).toEqual({ verified: false, code: 'certificate_trust_certificate_time_or_ca_invalid' })
  })
  it('nyckellängden prövas också med föregående lista', async () => {
    expect(await verify(shortKeyLeaf, [v2Previous])).toEqual({ verified: false, code: 'certificate_policy_key_not_rsa_2048_or_4096' })
  })
  it('stoppar när listan saknas, är från i morgon, har fel underskrift eller hör till en annan CA', async () => {
    const lines = v2Previous.trimEnd().split('\n'), last = lines.length - 2
    lines[last - 1] = lines[last - 1].replace(/^./, char => char === 'A' ? 'B' : 'A')
    expect(await verify(v2.leaf, [])).toMatchObject({ verified: false })
    for (const crls of [[v2Tomorrow], [v2Previous, v2Tomorrow], [lines.join('\n') + '\n'], [v3Previous], ['not a list']])
      expect(await verify(v2.leaf, crls)).toEqual({ verified: false, code: HELD })
  })
  it('en utgången CA godtas inte med föregående lista', async () => {
    // OpenSSL prövar inga tider i det läget. Bara certifikat som koden själv har tidsprövat får följa med.
    expect(new X509Certificate(expiredCa).publicKey.export({ type: 'spki', format: 'pem' })).toBe(new X509Certificate(v2.pem).publicKey.export({ type: 'spki', format: 'pem' }))
    for (const anchors of [[expiredCa], [v3.pem + expiredCa]]) expect(await verify(v2.leaf, [v2Previous], { anchors })).toMatchObject({ verified: false })
    expect(await verify(v2.leaf, [v2Previous], { anchors: [v2.pem, expiredCa] })).toMatchObject({ verified: true, previousCrl: true })
  })
  it('bolag B:s utgåva används aldrig för bolag A', async () => {
    const other = authority([v2.leaf], [v2Previous], { companyId: '20000000-0000-4000-8000-000000000002' })
    expect(await verifyEdielCertificateTrust({ scope, leafPem: v2.leaf, authority: other, now })).toEqual({ verified: false, code: 'certificate_trust_scope_mismatch' })
  })
})

describe('R26 sändbeslutet bedömer listorna för sig', () => {
  const decide = (crls: string[], at = now) => crlTransportDecision({ snapshot: effectiveCrlTimeLimit(crls), now: at, family: 'PRODAT', messageCode: 'Z03' })
  it('utgången lista, också bredvid en ny från en annan CA, ger fortsatt kryptering med föregående lista', () => {
    expect(decide([v2Previous])).toEqual({ action: 'encrypt', previousCrl: true })
    expect(decide([v2Previous, v3Current])).toEqual({ action: 'encrypt', previousCrl: true })
    expect(decide([v3Current, v2Previous])).toEqual({ action: 'encrypt', previousCrl: true })
    expect(decide([v2Current, v3Current])).toEqual({ action: 'encrypt' })
    expect(decide([v2Previous, v2Current])).toEqual({ action: 'encrypt' })
  })
  it('fortsätter efter mer än ett dygn: dygnsgränsen är intern och stoppar inget', () => {
    expect(decide([v2Previous], new Date(now.getTime() + 25 * HOUR))).toEqual({ action: 'encrypt', previousCrl: true })
  })
  it('en lista utan nextUpdate stoppar, också bredvid en föregående lista', () => {
    const parsed = parseCrl(Buffer.from(noNextUpdate))
    expect(parsed.thisUpdate).toEqual(parseCrl(Buffer.from(v2Current)).thisUpdate); expect(parsed.nextUpdate ?? null).toBeNull()
    for (const crls of [[noNextUpdate], [v2Previous, noNextUpdate]]) expect(decide(crls)).toEqual({ action: 'hold', code: 'crl_missing_encrypted_send_stopped' })
  })
  it('saknad, oläsbar eller framtida lista och okänd kontrolltid stoppar', () => {
    const hold = { action: 'hold', code: 'crl_missing_encrypted_send_stopped' }
    for (const crls of [[], [v2Previous, 'not a list'], [v2Tomorrow], [v2Current, v2Tomorrow], [v3Current, v2Tomorrow]]) expect(decide(crls)).toEqual(hold)
    expect(decide([v2Current], new Date(NaN))).toEqual(hold)
  })
})

describe('SV.03 larmraden på förtroendesidan', () => {
  it('säger sedan när den föregående listan användes, bara om den hade gått ut vid larmet', () => {
    expect(crlAlarmPreviousListText({ failedAt: '2026-12-22T10:00:00+00:00', previousNextUpdate: '2026-12-22T08:00:00+00:00' })).toBe('Föregående lista används sedan 2026-12-22T08:00:00+00:00')
    expect(crlAlarmPreviousListText({ failedAt: '2026-12-22T07:00:00+00:00', previousNextUpdate: '2026-12-22T08:00:00+00:00' })).toBe('föregående lista gäller till 2026-12-22T08:00:00+00:00')
    expect(crlAlarmPreviousListText({ failedAt: '2026-12-22T07:00:00+00:00', previousNextUpdate: null })).toBe('ingen tidigare hämtad lista, utgåvans startlista används')
  })
})
