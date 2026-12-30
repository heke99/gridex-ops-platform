// Synthetic certificates and CRLs only. ldapts is substituted before import.
import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEdielIssuerCandidate, readEdielIssuerCandidates, type EdielIssuerVersion } from '@/lib/ediel/security/issuerCandidates'

const directory = vi.hoisted(() => ({ open: vi.fn(), search: vi.fn(), close: vi.fn(async () => undefined) }))
vi.mock('server-only', () => ({}))
vi.mock('ldapts', () => ({ Client: class {
  constructor(input: unknown) { directory.open(input) }
  search = directory.search
  unbind = directory.close
} }))

const dn2 = 'cn=EDIEL CA v2,o=Steria AB,c=SE'
const dn3 = 'cn=EDIEL CA v3,o=Expisoft AB,c=SE'
const unavailable = 'ediel_issuer_candidate_unavailable'
const from = '2026-03-01T00:00:00.000Z', to = '2027-03-01T00:00:00.000Z'
const thisUpdate = '2026-07-01T12:00:00.000Z', nextUpdate = '2026-07-02T12:00:00.000Z'
const sha = (der: Buffer) => createHash('sha256').update(der).digest('hex')

function synthetic(version: EdielIssuerVersion, keys: forge.pki.rsa.KeyPair,
  options: { ca?: boolean; signCrl?: boolean; name?: string; start?: string; end?: string } = {}) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(options.start ?? from)
  cert.validity.notAfter = new Date(options.end ?? to)
  const name = [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: version === 'v2' ? 'Steria AB' : 'Expisoft AB' },
    { shortName: 'CN', value: options.name ?? 'EDIEL CA ' + version },
  ]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.setExtensions([
    { name: 'basicConstraints', cA: options.ca ?? true },
    { name: 'keyUsage', critical: true, keyCertSign: true, cRLSign: options.signCrl ?? true },
  ])
  cert.sign(keys.privateKey, version === 'v2' ? forge.md.sha1.create() : forge.md.sha256.create())
  const der = new X509Certificate(forge.pki.certificateToPem(cert)).raw

  // Build a signed, empty X.509 revocation list in memory.
  const a = forge.asn1
  const sequence = (...items: forge.asn1.Asn1[]) => a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, items)
  const value = (type: forge.asn1.Type, raw: string) => a.create(a.Class.UNIVERSAL, type, false, raw)
  const algorithm = sequence(value(a.Type.OID, a.oidToDer('1.2.840.113549.1.1.11').getBytes()), value(a.Type.NULL, ''))
  const tbs = sequence(algorithm, forge.pki.distinguishedNameToAsn1(cert.subject),
    value(a.Type.UTCTIME, a.dateToUtcTime(new Date(thisUpdate))), value(a.Type.UTCTIME, a.dateToUtcTime(new Date(nextUpdate))))
  const signature = keys.privateKey.sign(forge.md.sha256.create().update(a.toDer(tbs).getBytes()))
  const list = Buffer.from(a.toDer(sequence(tbs, algorithm, value(a.Type.BITSTRING, '\x00' + signature))).getBytes(), 'binary')
  return { der, list }
}

let v2: ReturnType<typeof synthetic>, v3: ReturnType<typeof synthetic>
let keys: forge.pki.rsa.KeyPair
beforeAll(() => {
  keys = forge.pki.rsa.generateKeyPair(2048)
  v2 = synthetic('v2', keys)
  v3 = synthetic('v3', forge.pki.rsa.generateKeyPair(4096))
}, 60_000)
function entry(dn: string, { der, list }: typeof v2) {
  return { dn, cACertificate: der, 'cACertificate;binary': [], 'certificateRevocationList;binary': list, certificateRevocationList: [] }
}
const response = (...searchEntries: unknown[]) => ({ searchEntries, searchReferences: [] })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(thisUpdate))
  vi.clearAllMocks()
  directory.search.mockImplementation(async (dn: string) => response(entry(dn, dn === dn2 ? v2 : v3)))
})
afterEach(() => { vi.useRealTimers() })

describe('server-only Ediel authority review', () => {
  it('uses only fixed anonymous base searches with no alias traversal, and binds DER and CRL to the requested issuer', async () => {
    const results = await readEdielIssuerCandidates()
    expect(results).toHaveLength(2)
    expect(directory.open).toHaveBeenCalledTimes(2)
    expect(directory.close).toHaveBeenCalledTimes(2)
    expect(directory.search).toHaveBeenCalledTimes(2)
    for (const [i, version, dn, material] of [[0, 'v2', dn2, v2], [1, 'v3', dn3, v3]] as const) {
      expect(directory.open).toHaveBeenNthCalledWith(i + 1, {
        url: 'ldap://sodir01.expisoft.se:389', timeout: 10_000, connectTimeout: 10_000,
      })
      expect(directory.search).toHaveBeenNthCalledWith(i + 1, dn, expect.objectContaining({
        scope: 'base', derefAliases: 'never', filter: '(objectClass=*)', sizeLimit: 1,
        attributes: ['cACertificate;binary', 'cACertificate', 'certificateRevocationList;binary', 'certificateRevocationList'],
        explicitBufferAttributes: expect.arrayContaining(['cacertificate', 'cacertificate;binary', 'certificaterevocationlist']),
      }))
      const root = new X509Certificate(material.der)
      expect(results[i]).toEqual({ ok: true, version, candidate: {
        version, subject: root.subject, issuer: root.issuer, sha256: sha(material.der), validFrom: from, validTo: to,
        certificatePem: root.toString(), rootDerBase64: material.der.toString('base64'),
        source: 'ldap://sodir01.expisoft.se:389/' + dn + '?cACertificate;binary?',
        crlUrl: 'ldap://sodir01.expisoft.se:389/' + dn + '?certificateRevocationList;binary?',
        crlSha256: sha(material.list), crlThisUpdate: thisUpdate, crlNextUpdate: nextUpdate,
      } })
    }
  })
  it('rejects unknown selectors before constructing a client', async () => {
    await expect(readEdielIssuerCandidate('ldap://other.invalid' as EdielIssuerVersion)).rejects.toThrow(unavailable)
    expect(directory.open).not.toHaveBeenCalled()
  })
  it('keeps failures local and excludes remote errors and referrals from the review', async () => {
    directory.search.mockRejectedValueOnce(Error('untrusted text'))
    const results = await readEdielIssuerCandidates()
    expect(results[0]).toEqual({ ok: false, version: 'v2', code: unavailable })
    expect(results[1]).toMatchObject({ ok: true, version: 'v3', candidate: { sha256: sha(v3.der) } })
    expect(directory.close).toHaveBeenCalledTimes(2)
  })
  it('handles the alternate spelling without trusting a user-selected DN', async () => {
    directory.search.mockResolvedValueOnce(response({ dn: dn2.toUpperCase(), 'cacertificate;binary': [v2.der], certificaterevocationlist: v2.list }))
    expect(await readEdielIssuerCandidate('v2')).toMatchObject({ sha256: sha(v2.der), crlSha256: sha(v2.list) })
  })
  it('rejects absent, duplicate, non-binary, oversized, malformed or misdirected values', async () => {
    const record = entry(dn2, v2)
    const corrupt = (source: Buffer) => {
      const copy = Buffer.from(source)
      copy[copy.length - 1] ^= 1
      return copy
    }
    for (const reply of [
      response(), response(record, record), { ...response(record), searchReferences: ['ldap://ignored.invalid'] },
      response({ ...record, dn: dn3 }), response({ ...record, cACertificate: [] }),
      response({ ...record, cACertificate: [v2.der, v2.der] }), response({ ...record, 'cACertificate;binary': v2.der }),
      response({ ...record, certificateRevocationList: v2.list }), response({ ...record, cACertificate: v2.der.toString('base64') }),
      response({ ...record, cACertificate: Buffer.alloc(65537) }), response({ ...record, cACertificate: Buffer.concat([v2.der, Buffer.of(0)]) }),
      response({ ...record, cACertificate: corrupt(v2.der) }), response({ ...record, 'certificateRevocationList;binary': corrupt(v2.list) }),
      response(entry(dn2, v3)), response({ ...record, 'certificateRevocationList;binary': v3.list }),
    ]) {
      directory.search.mockResolvedValueOnce(reply)
      await expect(readEdielIssuerCandidate('v2')).rejects.toThrow(unavailable)
    }
  })
  it.each([{ ca: false }, { signCrl: false }, { name: 'Wrong authority' },
    { start: nextUpdate }, { end: thisUpdate }])('rejects a signed but unsuitable certificate, case %#', async options => {
    directory.search.mockResolvedValueOnce(response(entry(dn2, synthetic('v2', keys, options))))
    await expect(readEdielIssuerCandidate('v2')).rejects.toThrow(unavailable)
  })
  it('rejects a matching version name with the wrong RSA key size', async () => {
    directory.search.mockResolvedValueOnce(response(entry(dn3, synthetic('v3', keys))))
    await expect(readEdielIssuerCandidate('v3')).rejects.toThrow(unavailable)
  })
  it('checks CRL freshness after download at both boundaries', async () => {
    vi.setSystemTime(new Date(Date.parse(thisUpdate) - 1))
    await expect(readEdielIssuerCandidate('v2')).rejects.toThrow(unavailable)
    vi.setSystemTime(new Date(Date.parse(nextUpdate) - 1))
    await expect(readEdielIssuerCandidate('v2')).resolves.toMatchObject({ sha256: sha(v2.der) })
    directory.search.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(nextUpdate))
      return response(entry(dn2, v2))
    })
    await expect(readEdielIssuerCandidate('v2')).rejects.toThrow(unavailable)
  })
})
