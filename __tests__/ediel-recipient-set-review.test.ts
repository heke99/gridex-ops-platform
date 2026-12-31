import { execFileSync } from 'node:child_process'
import { randomUUID, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { reviewEdielRecipientSet } from '@/lib/ediel/security/recipientSetReview'

const { rpc, search } = vi.hoisted(() => ({ rpc: vi.fn(), search: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('ldapts', () => ({ Client: class {
  search = search
  async unbind() {}
} }))

const actor = randomUUID(), id = '98765', address = 'grid@example.invalid'
const sha = (cert: X509Certificate) => cert.fingerprint256.replaceAll(':', '').toLowerCase()
const preview = { previewOnly: true, sendAuthorized: false }

// Only the two external ports are mocked. Use ephemeral test keys, a signed
// issuer and actual CRLs, including one revoking only the second recipient.
function originals() {
  const cwd = mkdtempSync(join(tmpdir(), 'recipient-set-'))
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  const write = (file: string, value: string) => writeFileSync(join(cwd, file), value)
  const read = (file: string) => readFileSync(join(cwd, file))
  try {
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'issuer.key', '-out', 'issuer.pem',
      '-days', '30', '-sha1', '-subj', '/C=SE/O=Steria AB/CN=EDIEL CA v2',
      '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    write('serial', '1000\n')
    write('index', '')
    write('ca.cnf', [
      '[ca]', 'default_ca=main', '[main]', 'database=index', 'new_certs_dir=.', 'certificate=issuer.pem',
      'private_key=issuer.key', 'serial=serial', 'default_days=10', 'default_crl_days=1', 'default_md=sha256',
      'policy=policy', '[policy]', 'commonName=supplied', 'emailAddress=supplied',
    ].join('\n'))
    const leaf = (name: string, policy = '1.2.752.54.9.2.16.1', usage = 'keyEncipherment') => {
      run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'request',
        '-subj', '/CN=Test ' + name + '/emailAddress=' + address)
      write('extensions', ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,' + usage,
        'extendedKeyUsage=emailProtection', 'certificatePolicies=' + policy].join('\n'))
      run('ca', '-config', 'ca.cnf', '-batch', '-in', 'request', '-out', name, '-notext', '-extfile', 'extensions')
      return new X509Certificate(read(name))
    }
    const first = leaf('first'), second = leaf('second')
    const policy = leaf('other', '1.2.752.54.9.2.16.2'), signing = leaf('signing', undefined, 'digitalSignature')
    const list = () => {
      run('ca', '-config', 'ca.cnf', '-gencrl', '-out', 'list')
      return run('crl', '-in', 'list', '-outform', 'DER')
    }
    const clean = list()
    run('ca', '-config', 'ca.cnf', '-revoke', 'second')
    return { root: new X509Certificate(read('issuer.pem')), first, second, policy, signing, clean, revoked: list() }
  } finally { rmSync(cwd, { force: true, recursive: true }) }
}

let material: ReturnType<typeof originals>
beforeAll(() => { material = originals() }, 60_000)
function directory(list: Buffer) {
  return { searchEntries: [{
    dn: 'cn=EDIEL CA v2,o=Steria AB,c=SE', cACertificate: material.root.raw, certificateRevocationList: list,
  }], searchReferences: [] }
}
function source(second = material.second) {
  const registryId = randomUUID()
  const recipients = [material.first, second].map(cert => ({
    id: randomUUID(), fingerprintSha256: sha(cert), publicCertificatePem: cert.toString(), addresses: [address],
    registryIds: [registryId], family: 'PRODAT', kind: null, businessCode: null, subaddress: null,
    rowProof: [null, id, address, null, null, null, null, Date.parse(cert.validFrom) / 1000, Date.parse(cert.validTo) / 1000],
  }))
  return {
    ...preview, receiverEdielId: id, environment: 'production', fileDecisionId: randomUUID(),
    sourceSha256: 'a'.repeat(64), planSha256: 'b'.repeat(64), snapshotSha256: 'c'.repeat(64),
    reviewSha256: 'd'.repeat(64), generatedAt: new Date().toISOString(),
    roots: [{ decisionId: randomUUID(), version: 'v2', rootSha256: sha(material.root) }],
    binding: { actorId: randomUUID(), ownerId: randomUUID(), recipientCertificateIds: recipients.map(r => r.id),
      recipients, routes: [{ registryId, family: 'PRODAT', address, subaddress: null }] },
  }
}
let data: ReturnType<typeof source>
beforeEach(() => {
  data = source()
  rpc.mockReset().mockResolvedValue({ data, error: null })
  search.mockReset().mockResolvedValue(directory(material.clean))
})
const check = () => reviewEdielRecipientSet(actor, id)
const held = (reason: string) => ({ ...preview, status: 'held', reason })
describe('server-only recipient set preview', () => {
  it('checks both leaves with one issuer read and rechecks the full binding without returning originals', async () => {
    expect(await check()).toEqual({ ...preview, status: 'passed', count: 2, reviewSha256: data.reviewSha256 })
    expect(search).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls).toEqual(Array(2).fill(['ediel_ca_recipient_review_v1', { p_actor_user_id: actor, p_receiver: id }]))
    expect(await readEdielIssuerCandidate('v2')).not.toHaveProperty('crlPem')
  })
  it('accepts TR.11 shared address coverage without importing another issuer', async () => {
    const registryId = randomUUID()
    data.binding.routes.push({ registryId, family: 'UTILTS', address, subaddress: null })
    data.binding.recipients.forEach(r => r.registryIds.push(registryId))
    data.roots.push({ decisionId: randomUUID(), version: 'v3', rootSha256: '0'.repeat(64) })
    search.mockImplementation(async (dn: string) => {
      if (dn.includes('v3')) throw Error()
      return directory(material.clean)
    })
    expect(await check()).toMatchObject({ ...preview, status: 'passed', count: 2 })
  })
  it('does not require a separate recipient certificate for a TLS-only UTILTS route', async () => {
    data.binding.routes.push({ registryId: randomUUID(), family: 'UTILTS', address: 'meter@example.invalid', subaddress: null })
    expect(await check()).toMatchObject({ ...preview, status: 'passed', count: 2 })
  })
  it('holds a PRODAT route with only UTILTS certificates', async () => {
    const registryId = randomUUID()
    data.binding.routes.push({ registryId, family: 'UTILTS', address, subaddress: null })
    data.binding.recipients.forEach(r => { r.registryIds = [registryId]; r.family = 'UTILTS' })
    expect(await check()).toEqual(held('binding'))
    expect(search).not.toHaveBeenCalled()
  })
  it('stops without contacting the directory if source authorization fails, and redacts errors', async () => {
    rpc.mockResolvedValue({ data, error: { message: address } })
    expect(await check()).toEqual(held('source'))
    expect(search).not.toHaveBeenCalled()
  })
  it.each([
    ['receiver', () => { data.receiverEdielId = '98764' }],
    ['environment', () => { data.environment = 'test' }],
    ['send authorization', () => { data.sendAuthorized = true }],
    ['absent roots', () => { data.roots = [] }],
    ['unexpected fields', () => { Object.assign(data, { extra: true }) }],
  ] as const)('rejects invalid source %s', async (_, change) => {
    change()
    expect(await check()).toEqual(held('source'))
    expect(search).not.toHaveBeenCalled()
  })
  it.each([
    ['absent second leaf', () => { data.binding.recipients.pop() }],
    ['duplicate leaf', () => { data.binding.recipients[1].fingerprintSha256 = sha(material.first) }],
    ['changed fingerprint', () => { data.binding.recipients[1].fingerprintSha256 = 'f'.repeat(64) }],
    ['changed order', () => { data.binding.recipientCertificateIds.reverse() }],
    ['different recipient', () => { data.binding.recipients[1].rowProof[1] = '98764' }],
    ['wrong route', () => { data.binding.recipients[1].registryIds = [randomUUID()] }],
    ['expired row despite valid DER', () => { data.binding.recipients[1].rowProof[6] = Date.now() / 1000 - 1 }],
    ['missing dates', () => { data.binding.recipients[1].rowProof[7] = null }],
    ['future date', () => { data.binding.recipients[1].rowProof[5] = Date.now() / 1000 + 300 }],
    ['additional PEM', () => { data.binding.recipients[1].publicCertificatePem += material.first.toString() }],
    ['unsigned address', () => {
      const wrong = 'other@example.invalid'
      data.binding.routes[0].address = wrong
      data.binding.recipients.forEach(r => { r.rowProof[2] = wrong; r.addresses = [wrong] })
    }],
  ] as const)('rejects the whole set before issuer lookup on %s', async (_, change) => {
    change()
    expect(await check()).toEqual(held('binding'))
    expect(search).not.toHaveBeenCalled()
  })
  it('requires the approved root fingerprint even with a valid self-signature', async () => {
    data.roots[0].rootSha256 = '0'.repeat(64)
    expect(await check()).toEqual(held('issuer'))
  })
  it('rejects a CRL with a broken signature', async () => {
    const list = Buffer.from(material.clean)
    list[list.length - 1] ^= 1
    search.mockResolvedValue(directory(list))
    expect(await check()).toEqual(held('issuer'))
  })
  it('rejects an otherwise current list revoking the second leaf', async () => {
    search.mockResolvedValue(directory(material.revoked))
    expect(await check()).toEqual(held('certificate'))
  })
  it.each(['policy', 'signing'] as const)('requires production S/MIME eligibility for both leaves (%s)', async key => {
    rpc.mockResolvedValue({ data: source(material[key]), error: null })
    expect(await check()).toEqual(held('certificate'))
  })
  it('rechecks CRL expiry after the second database read even if the server response is unchanged', async () => {
    const clock = vi.spyOn(Date, 'now')
    try {
      const afterExpiry = Date.now() + 2 * 24 * 60 * 60 * 1000
      rpc.mockResolvedValueOnce({ data, error: null }).mockImplementationOnce(async () => {
        clock.mockReturnValue(afterExpiry)
        return { data, error: null }
      })
      expect(await check()).toEqual(held('changed'))
    } finally { clock.mockRestore() }
  })
  it('holds a changed root decision even if the supplied digest stays the same', async () => {
    const changed = structuredClone(data)
    changed.roots[0].decisionId = randomUUID()
    rpc.mockResolvedValueOnce({ data, error: null }).mockResolvedValueOnce({ data: changed, error: null })
    expect(await check()).toEqual(held('changed'))
  })
})
