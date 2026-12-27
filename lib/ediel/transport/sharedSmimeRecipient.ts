import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { parseInterchange, splitInterchangePerMessage } from '@/lib/ediel/core/parsedInterchange'
import { extractMarketActorEdielIdFromRawPayload } from '@/lib/ediel/tenant/resolveInboundTenant'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { resolveTenantForInboundEdiel } from '@/lib/inbound-mail/inboundTenantResolver'
import { decodeTextBytes, rawSourceToText } from '@/lib/inbound-mail/mimeCharset'
import { inspectMimeStructure, mimeParameter } from '@/lib/inbound-mail/mimeStructure'
import { hasInboundSignature, verifyEmbeddedInboundSignature } from './inboundSignature'

export type InnerSignature = Awaited<ReturnType<typeof verifyEmbeddedInboundSignature>>
const failedSignature = { text: null, signature: { status: 'failed', fingerprintSha256: null, content: null } } as const

const startsWithEdifact = (text: string) => /^(?:UNA|UNB)/i.test(text.trimStart())

/** Inner MIME is a content entity. Do not silently discard malformed lines,
 * extra fields, or free text before an apparent header/body separator. */
function contentHeaders(text: string): boolean {
  const end = text.search(/\r?\n\r?\n/)
  if (end < 1 || end > 65536) return false
  const lines = text.slice(0, end).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)
  const seen = new Set<string>()
  for (const line of lines) {
    const colon = line.indexOf(':')
    if (colon < 1) return false
    const name = line.slice(0, colon).toLowerCase()
    if (seen.has(name)) return false
    seen.add(name)
    const value = line.slice(colon + 1).trim()
    if (name === 'mime-version' && value === '1.0') continue
    if (name === 'content-transfer-encoding' && /^[a-z0-9-]+$/i.test(value)) continue
    if (name !== 'content-type' && name !== 'content-disposition') return false
    const [main, ...parameters] = value.split(';')
    if (name === 'content-disposition' && !/^(?:attachment|inline)$/i.test(main.trim())) return false
    if (!/^[\w./+-]+$/.test(main.trim())) return false
    if (parameters.some(p => !/^(?:charset|name|filename|boundary|protocol|micalg|smime-type)\s*=\s*(?:"[\w./ =-]+"|[\w./=-]+)$/i.test(p.trim()))) return false
  }
  return seen.has('content-type')
}

/** A detached signature covers its content only. Refuse extra data around
 * the signed part, including parts the MIME walker could not read. */
function signedWrapper(binary: string): boolean {
  if (!contentHeaders(binary)) return false
  const { entities: [root], issues } = inspectMimeStructure(binary, { preserveBytes: true })
  if (!root || issues.length) return false
  if (root.mediaType !== 'multipart/signed') return true
  const boundary = mimeParameter(root.contentType, 'boundary')
  if (!boundary) return false
  const parts = root.body.split('--' + boundary, 5)
  if (parts.length !== 4 || !/^--\s*$/.test(parts[3])) return false
  const preamble = parts[0].trim()
  if (preamble && preamble !== 'This is an S/MIME signed message') return false
  return contentHeaders(parts[2].replace(/^[ \t]*\r?\n/, ''))
}

/** Raw EDIFACT is never a MIME header, even with CRLF at its end. Inspect
 * precisely the bytes that will be released, including a signed MIME leaf. */
function singlePayload(bytes: Buffer): string | null {
  const binary = bytes.toString('latin1')
  if (startsWithEdifact(binary)) return decodeTextBytes(bytes).trim()
  if (!contentHeaders(binary)) return null
  const mime = inspectMimeStructure(binary, { preserveBytes: true })
  if (mime.deliveryStatus || mime.exceededLimits || mime.issues.length || mime.entities.length !== 1) return null
  const [part] = mime.entities
  if (!['application/edifact', 'text/plain', 'application/octet-stream'].includes(part.mediaType)) return null
  return decodeTextBytes(Buffer.from(part.body, 'latin1'), mimeParameter(part.contentType, 'charset')).trim()
}

/** A shared technical recipient never identifies a company. Reuse the same
 * legal party / immutable original checks as the mailbox processor, for
 * every message, before releasing any of this plaintext to a company. */
export async function authorizeSharedContent(input: {
  bytes: Buffer
  companyId?: string | null
  environment: string | null
  ownerEdielId: string | null
  ownerSubaddress: string | null
  verifiedReceivedAt?: string
}): Promise<{ text: string; signature?: Extract<InnerSignature, { status: 'verified' }> } | typeof failedSignature | null> {
  const { bytes, companyId, environment, ownerEdielId, ownerSubaddress } = input
  if (!ownerEdielId || (environment !== 'production' && environment !== 'test')) return null
  let signature: Extract<InnerSignature, { status: 'verified' }> | undefined
  const binary = bytes.toString('latin1')
  if (!startsWithEdifact(binary) && hasInboundSignature(bytes)) {
    if (!input.verifiedReceivedAt || !signedWrapper(binary)) return failedSignature
    const result = await verifyEmbeddedInboundSignature({ raw: bytes, receivedAt: input.verifiedReceivedAt })
    if (result.status !== 'verified') return failedSignature
    // Release only the verified content. The signer is still checked against
    // the registered issuer by the ordinary inbound sender checks.
    signature = result
  }
  const content = signature?.content ?? bytes
  const text = rawSourceToText(content)
  const payload = singlePayload(content)
  if (!text || !payload || !startsWithEdifact(payload) || /\r?\n\r?\n/.test(payload)) return null
  const parsed = parseInterchange(payload)
  const { segments, unb, unz, messages } = parsed
  if (!unb || !unz || segments[0] !== unb || segments.at(-1) !== unz
    || segments.some(s => (s.tag === 'UNB' && s !== unb) || (s.tag === 'UNZ' && s !== unz))) return null

  const envelope = EdifactEnvelopeCodec.decode(payload)
  if (envelope.receiver !== ownerEdielId || (ownerSubaddress && envelope.receiverSubAddress !== ownerSubaddress)
    || envelope.environment !== environment || (envelope.testIndicator && envelope.testIndicator !== '1')) return null

  // Neutral intake remains unassigned. Its ordinary legal lookup must still
  // be able to hold malformed messages and process historical credentials.
  if (!companyId) return { text, signature }

  if (!messages.length || messages.length !== envelope.messageCount
    || messages.some(message => !message.unt || message.unh.elements[0] !== 'UNH'
      || !['PRODAT', 'UTILTS', 'CONTRL', 'APERAK'].includes(segmentComposite(message.unh, 2, parsed.una)[0]))
    || 2 + messages.reduce((total, message) => total + message.segments.length, 0) !== segments.length) return null
  for (const raw of splitInterchangePerMessage(parsed)) {
    const message = parseEdifactPayload(raw)
    if ((message.messageFamily === 'PRODAT' || message.messageFamily.startsWith('UTILTS'))
      && !extractMarketActorEdielIdFromRawPayload(raw)) return null
    const resolution = await resolveTenantForInboundEdiel({
      environment, parsed: message, mailboxCompanyId: companyId, existingCompanyId: companyId,
    })
    if (resolution.status !== 'resolved' || resolution.companyId !== companyId) return null
  }
  return { text, signature }
}
