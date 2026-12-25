// r4456: TR.01–04, TR.08, TR.10, TR.13, TR.16, TR.18, TR.20
// Lokala prov med syntetiska mottagare, nycklar och spärrlistor. Ingen leverans.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { originalEdielAckSmtpFrom, isBoundEdielAck } from '@/lib/ediel/config'
import { evaluateInboundAckTransportMirror } from '@/lib/inbound-mail/inboundAckTransportGuard'
import { evaluateRelayTrace } from '@/lib/ediel/transport/relayTrace'
import {
  buildInnerEdifactMimeForSmime, buildOuterSmimeMime, buildSinglePartEdielBase64Mime,
  encryptSmimeEnvelopedDataWithForge, extractEdielSubjectFromPayload, resolveSmtpMimeMode,
} from '@/lib/ediel/transport/index.part-1'
import { inspectCmsRecipientCertificateSet } from '@/lib/ediel/transport/cmsRecipientSet'
import { verifyEdielCertificateTrust } from '@/lib/ediel/security/certificateTrust'
import { recipientCertificatePemValidityBlocker } from '@/lib/ediel/security/outboundRecipientCertificate'
import { systemCertificateLifetime } from '@/lib/ediel/operations/systemCertificateReviews'
import { parsePublicCertificate } from '@/lib/ediel/security/certificateCdp'
import type { EdielMessageRow } from '@/lib/ediel/types'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const unb = "UNB+UNOC:3+10001:ZZ+20002:ZZ+261224:0912+EX1++23-DDQ-PRODAT++++1'"
const wire = unb + "UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC1+9'FTX+AAO+++Örebro'UNT+4+1'UNZ+1+EX1'"
const mail = { from: 'a@example.invalid', to: 'b@example.invalid', subject: extractEdielSubjectFromPayload(wire, 'reserv') }
const options = { ...mail, filename: 'prov.edi', contentType: 'application/EDIFACT', encoding: 'latin1' as const, decodedPayload: wire }
const [header, encoded] = buildSinglePartEdielBase64Mime(options).toString('ascii').split('\r\n\r\n')
const original = Buffer.from(encoded, 'base64')

it('TR.01 använder meddelandenamnet och hela UNB, även efter UNA', () => {
  expect(header.split('\r\n')).toContain('Subject: PRODAT ' + unb)
  expect(extractEdielSubjectFromPayload("UNA:+.? '" + wire, 'reserv')).toBe('PRODAT ' + unb)
  expect(extractEdielSubjectFromPayload(wire.slice(unb.length), 'reserv')).toBe('reserv')
})
it('TR.02 en fil och en utväxling, dubbla kuvert nekas', () => {
  expect(header.match(/^Content-Disposition: attachment/gm)).toHaveLength(1)
  expect(validateEdifactEnvelope(original.toString('latin1')).ok).toBe(true)
  expect(validateEdifactEnvelope(wire + wire).issues).toContainEqual(expect.objectContaining({ code: 'duplicate_envelope_segment', severity: 'error' }))
})
it('TR.03 okrypterat standardval och inre MIME har en enda base64-kodad del', () => {
  expect(resolveSmtpMimeMode('okänt')).toBe('ediel-singlepart-base64')
  const inner = buildInnerEdifactMimeForSmime(options).toString('ascii').split('\r\n\r\n')[0]
  for (const part of [header, inner]) {
    expect(part).toContain('Content-Type: application/EDIFACT')
    expect(part).toContain('Content-Transfer-Encoding: base64')
    expect(part).not.toContain('multipart/')
  }
  expect(header).toContain('MIME-Version: 1.0')
  expect(inner).not.toContain('MIME-Version:')
})
it.each(['\x01', '\r', '\n', 'Ω'])('TR.04 bevarar ISO 8859-1 och nekar otillåtet tecken %j', prefix => {
  expect(original).toEqual(Buffer.from(wire, 'latin1'))
  expect(() => buildSinglePartEdielBase64Mime({ ...options, decodedPayload: prefix + wire })).toThrow(/edifact_character/)
})
it.each(['CONTRL', 'APERAK', 'UTILTS'])('TR.08 %s kräver samma postlåda och omvända parter', async family => {
  const reply = { message_family: family, message_code: family === 'UTILTS' ? 'ERR' : family,
    route_profile_id: 'route', mailbox: mail.to, sender_email: mail.to } as EdielMessageRow
  expect(isBoundEdielAck(reply)).toBe(true)
  await expect(originalEdielAckSmtpFrom(reply)).resolves.toBe(mail.to)
  await expect(originalEdielAckSmtpFrom({ ...reply, mailbox: mail.from })).rejects.toThrow('ediel_original_mailbox_smtp_custody_required')
  const outbound = { environment: 'test', senderEdielId: '10001', receiverEdielId: '20002', senderSubAddress: null, receiverSubAddress: null }
  const mirror = (senderEdielId: string) => evaluateInboundAckTransportMirror({ environment: 'test', outbound,
    parsed: { senderEdielId, receiverEdielId: '10001', senderSubAddress: null, receiverSubAddress: null } })
  expect(mirror('20002').ok).toBe(true)
  expect(mirror('30003').ok).toBe(false)
})
it.each(['TLSv1.2', 'TLSv1.3', 'TLSv1.1', 'SSLv3'])('TR.10 kontrollerar även andra hoppet med %s', version => {
  const rawHeaders = [
    'Authentication-Results: mx.example.invalid; spf=pass smtp.mailfrom=app.example.invalid',
    `Received: from relay.example.invalid by mx.example.invalid with ESMTPS (${version}); Tue, 8 Dec 2026 10:01:00 +0000`,
    'Received: from app.example.invalid by relay.example.invalid with ESMTPSA (TLSv1.3); Tue, 8 Dec 2026 10:00:00 +0000',
    '', 'Prov',
  ].join('\r\n')
  expect(evaluateRelayTrace({ rawHeaders }).verified).toBe(['TLSv1.2', 'TLSv1.3'].includes(version))
})

describe('Syntetiska lokala certifikat', () => {
  let dir: string
  const read = (file: string) => readFileSync(join(dir, file), 'utf8')
  function run(...args: string[]) {
    execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'transport-64-'))
    for (const name of ['v2', 'v3']) {
      run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '90', '-subj', '/CN=TEST-' + name,
        '-keyout', name + '.key', '-out', name + '.pem', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    }
    writeFileSync(join(dir, 'index'), '')
    writeFileSync(join(dir, 'serial'), '7001\n')
    writeFileSync(join(dir, 'ca.cnf'), `[ca]
default_ca=local
[local]
database=index
new_certs_dir=.
certificate=v3.pem
private_key=v3.key
serial=serial
default_days=30
default_crl_days=2
default_md=sha256
policy=policy
x509_extensions=leaf
[policy]
commonName=supplied
[leaf]
basicConstraints=critical,CA:FALSE
keyUsage=critical,keyEncipherment,digitalSignature
extendedKeyUsage=emailProtection
`)
    const ca = (...args: string[]) => run('ca', '-config', 'ca.cnf', '-batch', ...args)
    for (const name of ['first', 'second']) {
      run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', name + '.key', '-out', name + '.csr', '-subj', '/CN=TEST-' + name)
      ca('-notext', '-in', name + '.csr', '-out', name + '.pem')
    }
    ca('-notext', '-in', 'second.csr', '-subj', '/CN=TEST-lifetime', '-out', 'lifetime.pem',
      '-startdate', '270106000000Z', '-enddate', '281231000000Z')
    ca('-gencrl', '-out', 'clean.crl')
    ca('-revoke', 'first.pem')
    ca('-gencrl', '-out', 'revoked.crl')
  }, 30000)
  afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

  it('TR.13 läser algoritmer ur det färdiga kuvertet och nekar tom mottagarlista', () => {
    const innerMime = buildInnerEdifactMimeForSmime(options)
    expect(() => encryptSmimeEnvelopedDataWithForge({ innerMime, recipientCertificatePems: [] })).toThrow(/recipient_set_invalid/)
    const encryptedDer = encryptSmimeEnvelopedDataWithForge({ innerMime, recipientCertificatePem: read('first.pem') })
    const [headers, body] = buildOuterSmimeMime({ ...mail, encryptedDer }).toString('ascii').split('\r\n\r\n')
    expect(headers).toContain('filename=smime.p7m')
    writeFileSync(join(dir, 'mail.der'), Buffer.from(body, 'base64'))
    const decoded = execFileSync('openssl', ['cms', '-cmsout', '-print', '-inform', 'DER', '-in', join(dir, 'mail.der')],
      { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
    expect(decoded).toContain('pkcs7-envelopedData')
    expect(decoded).toContain('des-ede3-cbc')
    expect(decoded).toContain('rsaEncryption')
  })
  it('TR.16 och TR.18 kontrollerar signatur, lokal rotuppsättning, giltighetstid och spärrlista', async () => {
    const leafPem = read('first.pem'), cert = new X509Certificate(leafPem)
    const scope = { companyId: 'tenant', environment: 'test' as const, receiverEdielId: '20002' }
    const verify = (anchors: string[], crls: string[]) => verifyEdielCertificateTrust({ scope, leafPem, authority: {
      ...scope, anchors, crls, intermediates: [], registrationId: 'reg', registerVersion: '1', originalReference: 'test', originalSha256: 'a'.repeat(64),
      authorizationReference: 'test', validFrom: cert.validFrom, validTo: cert.validTo, recipientFingerprints: [cert.fingerprint256.replaceAll(':', '').toLowerCase()],
    } })
    const roots = [read('v2.pem'), read('v3.pem')]
    expect(await verify(roots, [read('clean.crl')])).toMatchObject({ verified: true })
    expect(await verify([roots[0]], [read('clean.crl')])).toMatchObject({ verified: false })
    expect(await verify(roots, [])).toMatchObject({ verified: false })
    expect(await verify(roots, [read('revoked.crl')])).toMatchObject({ verified: false })
    expect(recipientCertificatePemValidityBlocker(leafPem, new Date(cert.validTo))).toBe('receiver_certificate_x509_time_invalid')
  })
  it('TR.18 binder hela mottagaruppsättningen vid överlapp', () => {
    const recipientCertificatePems = [read('first.pem'), read('second.pem')]
    const encryptedDer = encryptSmimeEnvelopedDataWithForge({ innerMime: buildInnerEdifactMimeForSmime(options), recipientCertificatePems })
    expect(inspectCmsRecipientCertificateSet({ encryptedDer, recipientCertificatePems })).toMatchObject({ expectedReceiverPresent: true, recipientCount: 2 })
    expect(inspectCmsRecipientCertificateSet({ encryptedDer, recipientCertificatePems: recipientCertificatePems.slice(1) }).expectedReceiverPresent).toBe(false)
  })
  it.each([['2027-01-06', 5], ['2027-01-07', 2]] as const)('TR.20 utfärdande %s ändrar inte certifikatets faktiska slut', (issuedOn, nominalYears) => {
    const review = (file: string) => systemCertificateLifetime({ ownerId: 'tenant', environment: 'test', certificateId: 'test',
      issue: { issuedOn, reference: 'test' }, certificate: parsePublicCertificate(read(file)) })
    expect(review('lifetime.pem')).toMatchObject({ nominalYears, notAfter: '2028-12-31T00:00:00.000Z' })
    expect(review('v3.pem')).toBeNull()
  })
})
