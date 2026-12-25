import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hasInboundSignature, verifyEmbeddedInboundSignature, verifyInboundSignature } from '@/lib/ediel/transport/inboundSignature'

let cwd: string
let receivedAt: string
const payload = Buffer.from('Content-Type: application/edifact\r\n\r\nUNB+TEST\r\n')
function identity(name: string) {
  const key = name + '.key'
  const cert = name + '.pem'
  execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-days', '1', '-subj', '/CN=' + name, '-keyout', key, '-out', cert], { cwd, stdio: 'pipe' })
  const raw_certificate_pem = readFileSync(join(cwd, cert), 'ascii')
  const fingerprint_sha256 = new X509Certificate(raw_certificate_pem).fingerprint256.replaceAll(':', '').toLowerCase()
  return { args: ['-signer', cert, '-inkey', key], certificate: { raw_certificate_pem, fingerprint_sha256 } }
}
let sender: ReturnType<typeof identity>
let other: ReturnType<typeof identity>
beforeAll(() => {
  cwd = mkdtempSync(join(tmpdir(), 'cms-test-'))
  sender = identity('Sender')
  other = identity('Other')
  receivedAt = new Date().toISOString()
})
afterAll(() => { if (cwd) rmSync(cwd, { force: true, recursive: true }) })

function sign(...args: string[]) {
  return execFileSync('openssl', ['cms', '-sign', '-outform', 'SMIME', ...sender.args, ...args], { cwd, input: payload })
}

it.each([false, true])('verifierar S/MIME med och utan förvald certifikatpost, ogenomskinlig %s', async opaque => {
  const raw = sign(...(opaque ? ['-nodetach'] : []))
  expect(hasInboundSignature(raw)).toBe(true)
  const expected = { status: 'verified', fingerprintSha256: sender.certificate.fingerprint_sha256, content: payload }
  expect(await verifyEmbeddedInboundSignature({ raw, receivedAt })).toEqual(expected)
  expect(await verifyInboundSignature({ raw, receivedAt, certificate: sender.certificate })).toEqual(expected)
  for (const certificate of [null, other.certificate, { ...sender.certificate, fingerprint_sha256: '0'.repeat(64) }]) {
    expect(await verifyInboundSignature({ raw, receivedAt, certificate })).toEqual({ status: 'failed', fingerprintSha256: null, content: null })
  }
  expect((await verifyEmbeddedInboundSignature({ raw, receivedAt: '2000-01-01' })).status).toBe('failed')
  expect((await verifyEmbeddedInboundSignature({ raw, receivedAt: '2100-01-01' })).status).toBe('failed')
})

it('avvisar ändrat innehåll, flera undertecknare och osignerat omslag', async () => {
  const signed = sign().toString('ascii')
  expect(signed).toContain('UNB+TEST')
  const wrapped = 'Content-Type: multipart/mixed; boundary="X"\r\n\r\n--X\r\n' + signed + '\r\n--X--\r\n'
  for (const raw of [signed.replace('UNB+TEST', 'UNB+EDIT'), sign(...other.args), wrapped, signed.slice(0, -180), 'Content-Type: multipart/signed']) {
    expect(hasInboundSignature(raw)).toBe(true)
    expect(await verifyEmbeddedInboundSignature({ raw, receivedAt })).toEqual({ status: 'failed', fingerprintSha256: null, content: null })
  }
})

it('skiljer dekryptering och osignerad text från signatur', async () => {
  const encrypted = execFileSync('openssl', ['cms', '-encrypt', '-aes256', 'Sender.pem'], { cwd, input: payload })
  for (const raw of [payload, encrypted, 'Subject: delivery\r\n\r\nContent-Type: multipart/signed']) {
    expect(hasInboundSignature(raw)).toBe(false)
    expect((await verifyEmbeddedInboundSignature({ raw, receivedAt })).status).toBe('absent')
  }
})
