import { execFile } from 'child_process'
import forge from 'node-forge'
import { createHash } from 'crypto'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import type { InnerSignature } from './sharedSmimeRecipient'
import { encodeEdifactUnoc } from '@/lib/ediel/core/edifactEncoding'
import { inspectMimeStructure, isEncryptedMimePart, type MimeEntity } from '@/lib/inbound-mail/mimeStructure'
import { loadInboundPrivateCertificates, type InboundPrivateCertificateProfile } from '@/lib/ediel/security/privateCertificateStore'

const execFileAsync = promisify(execFile)

export type SmimeCertificateProfile = {
  certificateFingerprint: string
  certificateValidFrom: string | null
  certificateValidTo: string | null
  secretReference: string
  encryptionStatus: 'valid' | 'expired' | 'missing' | 'revoked' | 'unknown'
  lastValidationAt: string | null
}

export function assertSmimeProfileUsable(profile: SmimeCertificateProfile): void {
  if (!profile.secretReference) throw new Error('S/MIME secret_reference saknas.')
  if (profile.encryptionStatus !== 'valid') throw new Error(`S/MIME certifikat är inte giltigt: ${profile.encryptionStatus}.`)
}

export type InboundSmimeUnpackResult = {
  detected: boolean
  decryptedText: string | null
  innerSignature?: InnerSignature
  encryptedPayloadRef: string | null
  securityStatus: 'not_encrypted' | 'decrypted' | 'decrypt_failed'
  validationError: string | null
  matchedCertificateId?: string | null
  matchedCompanyId?: string | null
  matchedOwnerEdielId?: string | null
  matchedOwnerSubaddress?: string | null
  recipientFingerprint?: string | null
  recipientSerialNumber?: string | null
  isolatedOuterTransferIssues?: boolean
  evidence?: Record<string, unknown>
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

export function looksLikeSmimeMessage(rawEmail: string | null | undefined): boolean {
  const text = String(rawEmail ?? '').toLowerCase()
  return (
    text.includes('application/pkcs7-mime') ||
    text.includes('application/x-pkcs7-mime') ||
    text.includes('smime-type=enveloped-data') ||
    text.includes('smime.p7m')
  )
}

const MIME_SELECTION_ERROR = {
  missing: 'S/MIME upptäcktes men den krypterade MIME-delen saknas.',
  ambiguous: 'S/MIME innehåller flera möjliga krypterade MIME-delar.',
  invalid: 'S/MIME upptäcktes men den krypterade MIME-delen kunde inte läsas.',
} as const

type SmimeMimeSelection = { der: Buffer; isolatedTransferIssues: boolean } | { failure: keyof typeof MIME_SELECTION_ERROR; issues: string[] }

function belongsToOriginal(entity: MimeEntity, entities: readonly MimeEntity[]): boolean {
  // A forwarded message has its own source envelope, even inside a multipart.
  for (let parent = entity.parent; parent !== null; parent = entities[parent].parent) {
    if (!entities[parent].mediaType.startsWith('multipart/')) return false
  }
  return true
}

function selectEncryptedMimePart(rawEmail: string): SmimeMimeSelection {
  const { entities, issues, deliveryStatus, exceededLimits } = inspectMimeStructure(rawEmail, { preserveBytes: true })
  const attributedIssues = new Set<string>()
  for (const entity of entities) {
    if (entity.transferEncodingIssue) attributedIssues.add(entity.transferEncodingIssue)
  }
  if (deliveryStatus || exceededLimits || issues.some(issue => !attributedIssues.has(issue))) {
    return { failure: 'invalid', issues }
  }
  const uncertainContainer = entities.some(entity => entity.transferEncodingIssue &&
    (entity.mediaType.startsWith('multipart/') || entity.mediaType.startsWith('message/')))
  if (uncertainContainer) return { failure: 'invalid', issues }

  const candidates = entities.filter(entity => isEncryptedMimePart(entity) && belongsToOriginal(entity, entities))
  if (candidates.length !== 1) return { failure: candidates.length === 0 ? 'missing' : 'ambiguous', issues }
  const [part] = candidates
  if (part.transferEncodingIssue || (part.headers.get('content-disposition')?.length ?? 0) > 1) return { failure: 'invalid', issues }

  const encoding = part.headers.get('content-transfer-encoding')?.[0]?.toLowerCase()
  if (encoding === 'base64' && part.body.length > 0) return { der: Buffer.from(part.body, 'latin1'), isolatedTransferIssues: issues.length > 0 }
  if (encoding === undefined || encoding === '7bit' || encoding === '8bit' || encoding === 'binary') {
    // Older inputs can carry textual base64 without a base64 transfer label.
    const compact = part.body.replace(/[ \t\r\n]/g, '')
    if (compact.length > 32 && compact.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
      return { der: Buffer.from(compact, 'base64'), isolatedTransferIssues: issues.length > 0 }
    }
  }
  return { failure: 'invalid', issues }
}

function readPkcs7Content(content: unknown): Buffer | null {
  if (!content) return null
  if (typeof content === 'string') return Buffer.from(content, 'binary')
  const maybe = content as { data?: unknown; getBytes?: () => string }
  if (typeof maybe.getBytes === 'function') return Buffer.from(maybe.getBytes(), 'binary')
  if (typeof maybe.data === 'string') return Buffer.from(maybe.data, 'binary')
  return null
}

function recipientSerial(recipient: unknown): string | null {
  const record = recipient && typeof recipient === 'object' ? recipient as Record<string, unknown> : {}
  const serial = record.serialNumber ?? record.serial
  return typeof serial === 'string' && serial.trim() ? serial.trim().toUpperCase() : null
}

function issuerKey(attributes: unknown): string | null {
  if (!Array.isArray(attributes) || attributes.length === 0) return null
  const parts = attributes.map((attribute) => {
    const record = attribute && typeof attribute === 'object' ? attribute as Record<string, unknown> : {}
    return typeof record.type === 'string' && typeof record.value === 'string' ? `${record.type}=${record.value}` : null
  })
  return parts.every((part): part is string => part !== null) ? parts.join('\u0000') : null
}

/** CERT-SERIAL: the fallback match binds issuer and serial number together; a
 * serial alone can collide between two issuers (A-CERT-SERIAL). */
export function recipientMatchesProfile(recipient: unknown, profile: Pick<InboundPrivateCertificateProfile, 'certificate' | 'serialNumber'>): boolean {
  const serial = recipientSerial(recipient)
  if (!serial || !profile.serialNumber) return false
  const recipientIssuer = issuerKey((recipient as { issuer?: unknown } | null)?.issuer)
  const profileIssuer = issuerKey((profile.certificate as { issuer?: { attributes?: unknown } } | null)?.issuer?.attributes)
  if (!recipientIssuer || recipientIssuer !== profileIssuer) return false
  return serial.replace(/^0+/, '') === profile.serialNumber.toUpperCase().replace(/^0+/, '')
}

function readPkcs7Envelope(asn1: forge.asn1.Asn1): forge.pkcs7.PkcsEnvelopedData {
  const envelope = forge.pkcs7.messageFromAsn1(asn1)
  if (!('recipients' in envelope) || envelope.recipients.length === 0) {
    throw new Error('CMS saknar recipientInfo.')
  }
  return envelope
}

function decryptPkcs7WithProfile(envelope: forge.pkcs7.PkcsEnvelopedData, profile: InboundPrivateCertificateProfile): { text: string; content: Buffer; recipientSerialNumber: string | null } {
  const recipient = envelope.findRecipient(profile.certificate) ??
    envelope.recipients.find((candidate) => recipientMatchesProfile(candidate, profile))

  if (!recipient) throw new Error('CMS recipientInfo matchade inte certifikatet.')
  if (!('decrypt' in profile.privateKey)) throw new Error('PKCS#7-dekryptering kräver en privat RSA-nyckel.')

  envelope.decrypt(recipient, profile.privateKey)
  const content = readPkcs7Content(envelope.content)
  if (!content) throw new Error('S/MIME dekrypterades men innehållet kunde inte läsas.')
  const utf8 = content.toString('utf8')
  const latin1 = content.toString('latin1')
  return {
    content,
    text: utf8.includes('UNB+') || utf8.includes('Content-Type:') ? utf8 : latin1,
    recipientSerialNumber: recipientSerial(recipient),
  }
}

async function decryptSmimeWithPrivateStore(input: {
  der: Buffer
  encryptedPayloadRef: string
  environment?: string | null
  companyId?: string | null
  verifiedReceivedAt?: string
}): Promise<InboundSmimeUnpackResult> {
  let asn1: forge.asn1.Asn1
  let initialEnvelope: forge.pkcs7.PkcsEnvelopedData
  try {
    asn1 = forge.asn1.fromDer(input.der.toString('binary'))
    initialEnvelope = readPkcs7Envelope(asn1)
  } catch {
    return {
      detected: true,
      decryptedText: null,
      encryptedPayloadRef: input.encryptedPayloadRef,
      securityStatus: 'decrypt_failed',
      validationError: 'S/MIME upptäcktes men den krypterade delen har ett ogiltigt CMS-format.',
      evidence: { decryptMethod: 'node_forge_pkcs7', cmsValidation: 'invalid', dbAttempt: null },
    }
  }

  // Key cache (A-CERT-SERIAL): select keys by the envelope's issuer+serial
  // instead of decoding every stored P12, and try exact matches first.
  const recipientSerials = initialEnvelope.recipients.map(recipientSerial).filter((serial): serial is string => Boolean(serial))
  const loaded = await loadInboundPrivateCertificates({
    environment: input.environment,
    companyId: input.companyId,
    recipientSerials,
  })
  const envelopeRecipients = initialEnvelope.recipients
  // TR-05: for multiple addressed credentials, try the latest leaf first.
  loaded.profiles.sort((left, right) =>
    Number(envelopeRecipients.some((r) => recipientMatchesProfile(r, right))) - Number(envelopeRecipients.some((r) => recipientMatchesProfile(r, left)))
    || right.certificate.validity.notBefore.getTime() - left.certificate.validity.notBefore.getTime())
  const errors: string[] = []
  let failedSignature: InnerSignature | undefined

  for (const [index, profile] of loaded.profiles.entries()) {
    try {
      // Forge mutates its envelope during decryption, so each retry gets a fresh one.
      const envelope = index === 0 ? initialEnvelope : readPkcs7Envelope(asn1)
      const decrypted = decryptPkcs7WithProfile(envelope, profile)
      let matchedCompanyId = profile.companyId
      let decryptedText = decrypted.text
      let innerSignature: InnerSignature | undefined
      if (profile.companyId === null && profile.source === 'database_secret_reference') {
        const { authorizeSharedContent } = await import('./sharedSmimeRecipient')
        const authorized = await authorizeSharedContent({
          bytes: decrypted.content, companyId: input.companyId, environment: profile.environment,
          ownerEdielId: profile.ownerEdielId, ownerSubaddress: profile.ownerSubaddress,
          verifiedReceivedAt: input.verifiedReceivedAt,
        })
        if (!authorized) continue
        if (authorized.text === null) {
          failedSignature = authorized.signature
          continue
        }
        matchedCompanyId = input.companyId ?? null
        decryptedText = authorized.text
        innerSignature = authorized.signature
      }
      return {
        detected: true,
        decryptedText,
        ...(innerSignature ? { innerSignature } : {}),
        encryptedPayloadRef: input.encryptedPayloadRef,
        securityStatus: 'decrypted',
        validationError: null,
        matchedCertificateId: profile.id,
        matchedCompanyId,
        matchedOwnerEdielId: profile.ownerEdielId,
        matchedOwnerSubaddress: profile.ownerSubaddress,
        recipientFingerprint: profile.fingerprintSha256,
        recipientSerialNumber: decrypted.recipientSerialNumber ?? profile.serialNumber,
        evidence: {
          decryptMethod: 'node_forge_pkcs7',
          certificateSource: profile.source,
          certificateSourceReference: null,
          certificateWarnings: profile.warnings,
          loadWarnings: loaded.warnings,
        },
      }
    } catch {
      errors.push('Dekryptering eller kontroll av mottagare misslyckades.')
    }
  }

  return {
    detected: true,
    decryptedText: null,
    encryptedPayloadRef: input.encryptedPayloadRef,
    securityStatus: 'decrypt_failed',
    ...(failedSignature ? { innerSignature: failedSignature } : {}),
    validationError: [
      loaded.profiles.length === 0
        ? 'S/MIME upptäcktes men inget läsbart privat PFX-certifikat finns för miljön/bolaget.'
        : 'S/MIME upptäcktes men inget privat certifikat kunde dekryptera CMS recipientInfo.',
      ...loaded.warnings,
      ...errors,
    ].filter(Boolean).join(' | '),
    evidence: {
      decryptMethod: 'node_forge_pkcs7',
      privateCertificateProfiles: loaded.profiles.length,
      loadWarnings: loaded.warnings,
      errors,
    },
  }
}

export async function unpackInboundSmimeIfNeeded(input: {
  rawEmail: string | null
  environment?: string | null
  companyId?: string | null
  verifiedReceivedAt?: string
}): Promise<InboundSmimeUnpackResult> {
  const rawEmail = input.rawEmail ?? ''
  if (!looksLikeSmimeMessage(rawEmail)) {
    return {
      detected: false,
      decryptedText: null,
      encryptedPayloadRef: null,
      securityStatus: 'not_encrypted',
      validationError: null,
    }
  }

  const encryptedPayloadRef = `inbound-smime://${sha256(rawEmail).slice(0, 32)}`

  const selection = selectEncryptedMimePart(rawEmail)
  if ('der' in selection) {
    const result = await decryptSmimeWithPrivateStore({
      der: selection.der,
      encryptedPayloadRef,
      verifiedReceivedAt: input.verifiedReceivedAt,
      environment: input.environment,
      companyId: input.companyId,
    })
    return result.securityStatus === 'decrypted' && selection.isolatedTransferIssues
      ? { ...result, isolatedOuterTransferIssues: true }
      : result
  }

  return {
    detected: true,
    decryptedText: null,
    encryptedPayloadRef,
    securityStatus: 'decrypt_failed',
    validationError: MIME_SELECTION_ERROR[selection.failure],
    evidence: {
      decryptMethod: 'node_forge_pkcs7_required',
      dbAttempt: null,
      dbValidationError: null,
      mimeSelection: selection.failure,
      mimeIssues: selection.issues,
    },
  }
}

function encodeBase64Mime(buffer: Buffer, lineLength = 76): string {
  const encoded = buffer.toString('base64')
  const chunks: string[] = []
  for (let index = 0; index < encoded.length; index += lineLength) {
    chunks.push(encoded.slice(index, index + lineLength))
  }
  return chunks.join('\r\n')
}

function encryptSmimeEnvelopedDataWithForge(params: {
  innerMime: Buffer
  recipientCertificatePem: string
}): Buffer {
  try {
    const certificate = forge.pki.certificateFromPem(params.recipientCertificatePem)
    const envelope = forge.pkcs7.createEnvelopedData()
    envelope.addRecipient(certificate)
    const content = forge.util.createBuffer()
    content.putBytes(params.innerMime.toString('binary'))
    envelope.content = content
    envelope.encrypt(undefined, forge.pki.oids['des-EDE3-CBC'])
    return Buffer.from(forge.asn1.toDer(envelope.toAsn1()).getBytes(), 'binary')
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`S/MIME-kryptering misslyckades med Node/forge-fallback. ${detail}`)
  }
}

export async function createSmimeEncryptedPayloadReference(input: {
  rawEdifact: string
  publicCertificatePem: string
  filename?: string | null
}): Promise<{
  encryptedPayloadRef: string
  encryptedPayloadSha256: string
  encryptedPayloadLength: number
}> {
  const payloadBytes = encodeEdifactUnoc(input.rawEdifact)
  if (!input.publicCertificatePem.includes('BEGIN CERTIFICATE')) {
    throw new Error('Publikt S/MIME-certifikat saknas eller är ogiltigt.')
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'gridex-ediel-test-smime-'))
  const inputPath = join(tempDir, 'inner.mime')
  const outputPath = join(tempDir, 'smime.der')
  const certPath = join(tempDir, 'recipient.pem')
  const filename = input.filename?.replace(/[^A-Za-z0-9._-]/g, '_') || 'ediel-test.edi'

  try {
    const payloadBase64 = encodeBase64Mime(payloadBytes)
    const innerMime = [
      'Content-Type: application/EDIFACT',
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename=${filename}`,
      '',
      payloadBase64,
      '',
    ].join('\r\n')

    await writeFile(inputPath, innerMime, 'ascii')
    await writeFile(certPath, input.publicCertificatePem, 'utf8')
    let encrypted: Buffer
    try {
      await execFileAsync('openssl', [
        'smime',
        '-encrypt',
        '-binary',
        '-des3',
        '-outform',
        'DER',
        '-in',
        inputPath,
        '-out',
        outputPath,
        certPath,
      ])
      encrypted = await readFile(outputPath)
    } catch {
      encrypted = encryptSmimeEnvelopedDataWithForge({
        innerMime: Buffer.from(innerMime, 'ascii'),
        recipientCertificatePem: input.publicCertificatePem,
      })
    }

    const digest = sha256(encrypted)
    return {
      encryptedPayloadRef: `test-center-smime://${digest.slice(0, 32)}`,
      encryptedPayloadSha256: digest,
      encryptedPayloadLength: encrypted.length,
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}
