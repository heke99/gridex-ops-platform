import { X509Certificate, verify as verifySignature } from 'node:crypto'

/** Minimal, bounded DER reader for X.509 CRLs (RFC 5280 §5.1). Pure JS, so CRL
 * signature checks do not depend on an `openssl` binary in the runtime image. */
type Node = { tag: number; start: number; contentStart: number; end: number }

function read(buffer: Buffer, offset: number, limit = buffer.length): Node {
  if (offset + 2 > limit) throw new Error('crl_der_truncated')
  const tag = buffer[offset]
  let length = buffer[offset + 1], cursor = offset + 2
  if (length & 0x80) {
    const bytes = length & 0x7f
    if (bytes < 1 || bytes > 4 || cursor + bytes > limit) throw new Error('crl_der_length_invalid')
    length = 0
    for (let i = 0; i < bytes; i++) length = length * 256 + buffer[cursor + i]
    cursor += bytes
  }
  if (cursor + length > limit) throw new Error('crl_der_truncated')
  return { tag, start: offset, contentStart: cursor, end: cursor + length }
}
function children(buffer: Buffer, node: Node): Node[] {
  const out: Node[] = []
  for (let cursor = node.contentStart; cursor < node.end;) { const child = read(buffer, cursor, node.end); out.push(child); cursor = child.end }
  return out
}
function expectTag(node: Node | undefined, tag: number): Node {
  if (!node || node.tag !== tag) throw new Error('crl_der_structure_invalid')
  return node
}
function time(buffer: Buffer, node: Node): Date {
  const text = buffer.subarray(node.contentStart, node.end).toString('latin1')
  const match = node.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text) : node.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text) : null
  if (!match) throw new Error('crl_der_time_invalid')
  let year = Number(match[1])
  if (node.tag === 0x17) year += year >= 50 ? 1900 : 2000
  const value = new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])))
  // Date.UTC rolls impossible calendar values into the next month/day.
  const canonical = value.toISOString().slice(0, 19).replace(/[-T:]/g, '') + 'Z'
  if (canonical !== String(year).padStart(4, '0') + text.slice(match[1].length)) throw new Error('crl_der_time_invalid')
  return value
}

const ALGORITHMS: Record<string, string> = {
  '2a864886f70d01010b': 'sha256', '2a864886f70d01010c': 'sha384', '2a864886f70d01010d': 'sha512',
  '2a8648ce3d040302': 'sha256', '2a8648ce3d040303': 'sha384', '2a8648ce3d040304': 'sha512',
}

export type ParsedCrl = {
  der: Buffer; tbs: Buffer; tbsOffset: number; issuerDer: Buffer; thisUpdate: Date; nextUpdate: Date | null
  algorithmOid: string; signature: Buffer
}

export function pemOrDerToCrlDer(input: Buffer): Buffer {
  const text = input.subarray(0, 64).toString('latin1')
  if (!text.includes('-----BEGIN')) return input
  const match = /-----BEGIN X509 CRL-----([\s\S]+?)-----END X509 CRL-----/.exec(input.toString('latin1'))
  if (!match) throw new Error('crl_pem_invalid')
  return Buffer.from(match[1].replace(/\s+/g, ''), 'base64')
}
export function crlDerToPem(der: Buffer): string {
  return `-----BEGIN X509 CRL-----\n${der.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END X509 CRL-----\n`
}

export function parseCrl(input: Buffer): ParsedCrl {
  const der = pemOrDerToCrlDer(input)
  const outer = expectTag(read(der, 0), 0x30)
  if (outer.end !== der.length) throw new Error('crl_der_trailing_bytes')
  const [tbsNode, algNode, sigNode] = children(der, outer)
  expectTag(tbsNode, 0x30); expectTag(algNode, 0x30); expectTag(sigNode, 0x03)
  const tbsFields = children(der, tbsNode)
  let index = 0
  if (tbsFields[index]?.tag === 0x02) index++ // version
  const innerAlg = expectTag(tbsFields[index++], 0x30)
  const issuer = expectTag(tbsFields[index++], 0x30)
  const thisNode = tbsFields[index++]
  if (!thisNode || (thisNode.tag !== 0x17 && thisNode.tag !== 0x18)) throw new Error('crl_der_structure_invalid')
  const nextNode = tbsFields[index]?.tag === 0x17 || tbsFields[index]?.tag === 0x18 ? tbsFields[index] : undefined
  const oid = expectTag(children(der, algNode)[0], 0x06)
  const algorithmOid = der.subarray(oid.contentStart, oid.end).toString('hex')
  if (!der.subarray(innerAlg.start, innerAlg.end).equals(der.subarray(algNode.start, algNode.end))) throw new Error('crl_der_algorithm_mismatch')
  if (der[sigNode.contentStart] !== 0) throw new Error('crl_der_signature_invalid')
  return {
    der, tbs: der.subarray(tbsNode.start, tbsNode.end), tbsOffset: tbsNode.start, issuerDer: der.subarray(issuer.start, issuer.end),
    thisUpdate: time(der, thisNode), nextUpdate: nextNode ? time(der, nextNode) : null, algorithmOid,
    signature: der.subarray(sigNode.contentStart + 1, sigNode.end),
  }
}

/** Subject Name DER of a certificate (tbsCertificate field after validity). */
export function certificateSubjectDer(certificate: X509Certificate): Buffer {
  const der = certificate.raw
  const tbs = children(der, read(der, 0))[0]
  const fields = children(der, tbs)
  const offset = fields[0]?.tag === 0xa0 ? 1 : 0
  return der.subarray(fields[offset + 4].start, fields[offset + 4].end)
}

/** True only when exactly a supplied CA certificate whose subject equals the CRL
 * issuer signed the TBS bytes with a supported algorithm. */
export function verifyCrlSignature(crl: ParsedCrl, caPems: readonly string[]): boolean {
  const hash = ALGORITHMS[crl.algorithmOid]
  if (!hash) return false
  return caPems.some(pem => {
    try {
      const ca = new X509Certificate(pem)
      if (!ca.ca || !certificateSubjectDer(ca).equals(crl.issuerDer)) return false
      return verifySignature(hash, crl.tbs, ca.publicKey, crl.signature)
    } catch { return false }
  })
}
