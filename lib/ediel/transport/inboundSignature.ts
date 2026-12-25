import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { inspectMimeStructure, isEncryptedMimePart, mimeParameter, type MimeEntity } from '@/lib/inbound-mail/mimeStructure'

type Input = { raw: Buffer | string; receivedAt: string }
type Certificate = { raw_certificate_pem: string; fingerprint_sha256: string }
type Result =
  | { status: 'absent' | 'failed'; fingerprintSha256: null; content: null }
  | { status: 'verified'; fingerprintSha256: string; content: Buffer }
const run = promisify(execFile)
const failed = (): Result => ({ status: 'failed', fingerprintSha256: null, content: null })
const detached = (part: MimeEntity) => /^application\/(?:x-)?pkcs7-signature$/.test(part.mediaType)

function signaturePart(part: MimeEntity) {
  if (part.mediaType === 'multipart/signed' || detached(part)) return true
  if (!isEncryptedMimePart(part)) return false
  // CMS ContentInfo starts with a SEQUENCE followed by its content-type OID.
  // Leave only an actual envelopedData container to the decryption path.
  const body = Buffer.from(part.body.slice(0, 20), 'latin1')
  const offset = 2 + (body[1] > 128 ? body[1] - 128 : 0)
  return mimeParameter(part.contentType, 'smime-type')?.toLowerCase() === 'signed-data' ||
    body[0] !== 0x30 || !body.subarray(offset, offset + 11).equals(Buffer.from('06092a864886f70d010703', 'hex'))
}

function inspect(raw: Input['raw']) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  const { entities, issues } = inspectMimeStructure(bytes.toString('latin1'), { preserveBytes: true })
  if (issues.includes('mime_content_type_ambiguous') || issues.includes('mime_transfer_encoding_ambiguous') ||
      issues.some(issue => issue.endsWith('_limit'))) return 'failed'
  const signatures = entities.filter(signaturePart)
  if (!signatures.length) {
    // The MIME walker skips incomplete header blocks. A claimed signature
    // on a truncated message is still a failure, never an unsigned delivery.
    if (!entities.length && /^content-type:\s*(multipart\/signed|application\/(x-)?pkcs7-)/im.test(bytes.toString('latin1'))) return 'failed'
    return 'absent'
  }
  const root = entities[0]
  if (issues.length || root !== signatures[0]) return 'failed'
  if (root.mediaType === 'multipart/signed') {
    const parts = entities.filter(part => part.parent === root.index)
    if (parts.length !== 2 || !detached(parts[1]) || signatures.length !== 2) return 'failed'
  } else if (detached(root) || signatures.length !== 1) return 'failed'
  return bytes
}

/** Ambiguous or unsupported signatures must also go through the hold path. */
export function hasInboundSignature(raw: Input['raw']): boolean {
  return inspect(raw) !== 'absent'
}

function fingerprint(cert: X509Certificate) {
  return cert.fingerprint256.replaceAll(':', '').toLowerCase()
}

async function verify(input: Input, pin?: Certificate | null): Promise<Result> {
  let directory: string | undefined
  try {
    const raw = inspect(input.raw)
    if (raw === 'absent') return { status: 'absent', fingerprintSha256: null, content: null }
    if (raw === 'failed' || pin === null) return failed()
    const time = Date.parse(input.receivedAt)
    if (!Number.isFinite(time)) return failed()
    directory = await mkdtemp(join(tmpdir(), 'ediel-cms-'))
    const message = join(directory, 'message')
    const signer = join(directory, 'signer.pem')
    const content = join(directory, 'content')
    // Trust is by exact registry pin, not the host's public CA store. CMS
    // verifies the signed attributes, digest and signature in both modes.
    const args = ['cms', '-verify', '-inform', 'SMIME', '-in', message, '-noverify', '-signer', signer, '-out', content]
    if (pin) {
      const cert = new X509Certificate(pin.raw_certificate_pem)
      if (fingerprint(cert) !== pin.fingerprint_sha256.toLowerCase()) return failed()
      const path = join(directory, 'pin.pem')
      await writeFile(path, cert.toString(), { mode: 0o600 })
      args.push('-nointern', '-certfile', path)
    }
    await writeFile(message, raw, { mode: 0o600 })
    await run('openssl', args, { timeout: 10000, maxBuffer: 65536 })
    const pem = await readFile(signer, 'ascii')
    if (pem.match(/-----BEGIN CERTIFICATE-----/g)?.length !== 1) return failed()
    const cert = new X509Certificate(pem)
    const fingerprintSha256 = fingerprint(cert)
    if (pin && fingerprintSha256 !== pin.fingerprint_sha256.toLowerCase()) return failed()
    if (!(Date.parse(cert.validFrom) <= time && time < Date.parse(cert.validTo))) return failed()
    const verified = await readFile(content)
    if (!verified.length || hasInboundSignature(verified)) return failed()
    return { status: 'verified', fingerprintSha256, content: verified }
  } catch {
    return failed()
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true })
  }
}

/** A signed message requires the registered sender's current certificate. */
export function verifyInboundSignature(input: Input & { certificate: Certificate | null }): Promise<Result> {
  return verify(input, input.certificate ?? null)
}

/** Checks message integrity only. Before accepting any content, the caller
 * must bind the returned fingerprint to the eligible issuer in the registry. */
export function verifyEmbeddedInboundSignature(input: Input): Promise<Result> {
  return verify(input)
}
