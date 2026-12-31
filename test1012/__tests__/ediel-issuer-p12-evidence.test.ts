// Synthetic PKCS#12 bundles, isolated process environment, no directory or mail.
import { randomUUID, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { readIssuerP12Evidence } from '@/lib/ediel/security/issuerP12Evidence'

const port = vi.hoisted(() => ({ guard: vi.fn(), from: vi.fn(), rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: port.guard }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: port.from, rpc: port.rpc } }))

const actor = randomUUID()
const mailbox = 'transport@example.invalid'
const first = 'EDIEL_PRODUCTION_SMIME_P12'
const next = first + '_NEXT'
const at = Date.parse('2026-09-10T12:00:00Z')
const iso = (days: number) => new Date(at + days * 86_400_000).toISOString()
const hash = (x: X509Certificate) => x.fingerprint256.replaceAll(':', '').toLowerCase()
const pin = randomUUID()
let candidate: EdielIssuerCandidate
let publicLeaf: X509Certificate, foreignLeaf: X509Certificate
let bundle: string, missing: string, multiple: string, unrelated: string, wrongRoot: string

beforeAll(() => {
  const keys = forge.pki.rsa.generateKeyPair(4096)
  const pair = forge.pki.rsa.generateKeyPair(2048)
  const name = [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: 'Expisoft AB' }, { shortName: 'CN', value: 'EDIEL CA v3' },
  ]
  function certificate(ca: boolean, serial: string, signer = keys.privateKey) {
    const cert = forge.pki.createCertificate()
    cert.serialNumber = serial
    cert.publicKey = ca ? keys.publicKey : pair.publicKey
    cert.validity.notBefore = new Date(iso(ca ? -100 : -10))
    cert.validity.notAfter = new Date(iso(ca ? 100 : 10))
    cert.setSubject(ca ? name : [{ name: 'emailAddress', value: mailbox }])
    cert.setIssuer(name)
    cert.setExtensions([
      { name: 'basicConstraints', cA: ca, critical: true },
      { name: 'keyUsage', critical: true, keyCertSign: ca, cRLSign: ca, digitalSignature: !ca, keyEncipherment: !ca },
    ])
    cert.sign(signer, forge.md.sha256.create())
    return cert
  }
  const ca = certificate(true, '01')
  const leaf = certificate(false, '02')
  publicLeaf = new X509Certificate(forge.pki.certificateToPem(leaf))
  const root = new X509Certificate(forge.pki.certificateToPem(ca))
  candidate = {
    version: 'v3', subject: root.subject, issuer: root.issuer, sha256: hash(root),
    validFrom: iso(-100), validTo: iso(100), certificatePem: root.toString(), rootDerBase64: root.raw.toString('base64'),
    source: 'directory', crlUrl: 'crl', crlSha256: 'a'.repeat(64), crlThisUpdate: iso(-1), crlNextUpdate: iso(1),
  }
  function pfx(...chain: forge.pki.Certificate[]) {
    const p = forge.pkcs12.toPkcs12Asn1(pair.privateKey, chain, pin, { algorithm: 'aes256' })
    return forge.util.encode64(forge.asn1.toDer(p).getBytes())
  }
  bundle = pfx(ca, leaf)
  missing = pfx(leaf)
  multiple = pfx(leaf, ca, ca)
  const foreign = certificate(false, '03', pair.privateKey)
  foreignLeaf = new X509Certificate(forge.pki.certificateToPem(foreign))
  unrelated = pfx(foreign, ca)
  wrongRoot = pfx(leaf, certificate(true, '04'))
}, 90_000)

function row(slot = next) {
  const ref = 'env:' + slot + '_BASE64'
  const password: 'REDACTED' + slot + '_PASSWORD'
  const fingerprint = hash(publicLeaf).toUpperCase()
  return {
    id: randomUUID(), company_id: null, owner_ediel_id: '21660', environment: 'production',
    scope: 'platform_shared', status: 'active', encryption_status: 'valid', certificate_type: 'smime',
    needs_verification: false, is_private_material_available: true, source: 'p12_env_reference',
    usage: 'inbound_private', purpose: slot === first ? 'both' : 'encryption',
    valid_from: iso(-10), valid_to: iso(10), certificate_valid_from: iso(-10), certificate_valid_to: iso(10),
    certificate_fingerprint: fingerprint, fingerprint_sha256: fingerprint, public_certificate_pem: publicLeaf.toString(),
    p12_secret_reference: ref, p12_secret_ref: ref, secret_reference: ref, p12_password_secret_ref: password,
    metadata: {
      envP12ValidationStatus: 'valid', envP12PrivateKeyPresent: true, mailboxEmail: mailbox,
      p12SecretReference: ref, passwordSecretReference: password, p12Metadata: { fingerprintSha256: fingerprint },
    },
  }
}
function rows(...data: unknown[]) {
  const query = { select: vi.fn(), is: vi.fn(), eq: vi.fn(), lte: vi.fn(), gt: vi.fn(), limit: vi.fn() }
  for (const fn of Object.values(query)) fn.mockReturnValue(query)
  query.limit.mockResolvedValue({ data, error: null })
  port.from.mockReturnValue(query)
  return query
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: at })
  vi.clearAllMocks()
  port.guard.mockResolvedValue({ userId: actor, isAdmin: true, isPlatformAdmin: true })
  port.rpc.mockResolvedValue({ data: [], error: null })
  rows(row())
  vi.stubEnv(next + '_BASE64', bundle)
  vi.stubEnv(next + '_PASSWORD', pin)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const read = (patch: Partial<EdielIssuerCandidate> = {}) => readIssuerP12Evidence(actor, { ...candidate, ...patch })

it('visar endast offentliga rotuppgifter och läser den avgränsade produktionsregistreringen', async () => {
  const q = rows(row())
  const { version, sha256, subject, issuer, validFrom, validTo } = candidate
  expect(await read()).toStrictEqual({ version, sha256, subject, issuer, validFrom, validTo })
  expect(port.rpc.mock.calls).toEqual([['ediel_list_ca_root_decisions_v1', { p_actor_user_id: actor, p_environment: 'production' }]])
  expect(port.from).toHaveBeenCalledWith('ediel_certificates')
  expect(q.is).toHaveBeenCalledWith('company_id', null)
  for (const [field, value] of Object.entries({ environment: 'production', scope: 'platform_shared',
    owner_ediel_id: '21660', usage: 'inbound_private', status: 'active' })) expect(q.eq).toHaveBeenCalledWith(field, value)
})
it('kräver rätt användare och en ny superadminprövning före certifikatläsningen', async () => {
  expect(await readIssuerP12Evidence(randomUUID(), candidate)).toBeNull()
  port.guard.mockResolvedValueOnce({ userId: actor, isAdmin: true, isPlatformAdmin: false })
  expect(await read()).toBeNull()
  port.guard.mockRejectedValueOnce(Error('denied'))
  expect(await read()).toBeNull()
  expect(port.rpc).not.toHaveBeenCalled()
  port.rpc.mockResolvedValueOnce({ data: [], error: { code: 'denied' } })
  expect(await read()).toBeNull()
  expect(port.from).not.toHaveBeenCalled()
})
it('saknad eller tvetydig registrering ger ingen rot trots att serverkonfigurationen finns', async () => {
  rows()
  expect(await read()).toBeNull()
  rows(row(), row(), row())
  expect(await read()).toBeNull()
  rows(row()).limit.mockResolvedValueOnce({ data: [row()], error: { code: 'unavailable' } })
  expect(await read()).toBeNull()
})
it('kräver en giltig signatur från just roten även när bladet stämmer med hela registreringen', async () => {
  vi.stubEnv(next + '_BASE64', unrelated)
  const active = row()
  const fingerprint = hash(foreignLeaf).toUpperCase()
  rows({ ...active, certificate_fingerprint: fingerprint, fingerprint_sha256: fingerprint,
    public_certificate_pem: foreignLeaf.toString(),
    metadata: { ...active.metadata, p12Metadata: { fingerprintSha256: fingerprint } } })
  expect(await read()).toBeNull()
})
it('bortser från den äldre utgångna raden men kräver båda giltighetsintervallen', async () => {
  const old = { ...row(first), valid_to: iso(0), certificate_valid_to: iso(0) }
  rows(old, row())
  expect((await read())?.sha256).toBe(candidate.sha256)
  for (const field of ['valid_from', 'certificate_valid_from', 'valid_to', 'certificate_valid_to']) {
    rows({ ...row(), [field]: field.endsWith('from') ? iso(1) : iso(0) })
    expect(await read()).toBeNull()
  }
})
it('kräver en unik registrering per par och samma rot i två samtidiga leveranser', async () => {
  rows(row(first), row())
  vi.stubEnv(first + '_PASSWORD', pin)
  vi.stubEnv(first + '_BASE64', bundle)
  expect((await read())?.sha256).toBe(candidate.sha256)
  vi.stubEnv(first + '_BASE64', wrongRoot)
  expect(await read()).toBeNull()
  rows(row(), row())
  expect(await read()).toBeNull()
}, 20_000)
it('lånar aldrig en annan registrering eller godtar valfria och blandade hänvisningar', async () => {
  const active = row()
  vi.stubEnv('OTHER_BASE64', bundle)
  vi.stubEnv('OTHER_PASSWORD', pin)
  vi.stubEnv(first + '_PASSWORD', pin)
  const bad = [
    row('OTHER'), { ...active, p12_password_secret_ref: row(first).p12_password_secret_ref },
    { ...active, p12_secret_ref: row(first).p12_secret_ref }, { ...active, company_id: randomUUID() },
    { ...active, environment: 'test' }, { ...active, owner_ediel_id: '91100' }, { ...active, needs_verification: true },
    { ...active, scope: 'tenant_owned' }, { ...active, status: 'archived' }, { ...active, purpose: 'signing' },
    { ...active, encryption_status: 'revoked' }, { ...active, usage: 'sender_signing' },
    { ...active, public_certificate_pem: candidate.certificatePem }, { ...active, certificate_fingerprint: hash(foreignLeaf) },
    { ...active, fingerprint_sha256: hash(publicLeaf).replace(/^../, 'xx') },
    ...[{ envP12ValidationStatus: 'failed' }, { crl_status: 'revoked' }, { mailboxEmail: 'else@example.invalid' },
      { p12Metadata: { fingerprintSha256: candidate.sha256 } }].map(p => ({ ...active, metadata: { ...active.metadata, ...p } })),
  ]
  for (const value of bad) { rows(value); expect(await read()).toBeNull() }
}, 20_000)
it('lämnar inga nycklar, hemligheter eller undantag vid saknad rot, fel lösenord eller skadad fil', async () => {
  const logs = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')]
  for (const value of [missing, multiple, wrongRoot, unrelated, bundle + '!', '']) {
    vi.stubEnv(next + '_BASE64', value)
    expect(await read()).toBeNull()
  }
  vi.stubEnv(next + '_BASE64', bundle)
  vi.stubEnv(next + '_PASSWORD', randomUUID())
  expect(await read()).toBeNull()
  for (const log of logs) expect(log).not.toHaveBeenCalled()
}, 20_000)
it('avvisar fel kandidat, felaktig tidsperiod, inaktuell spärrlista och V2', async () => {
  for (const patch of [{ version: 'v2' as const }, { validTo: iso(0) }, { crlThisUpdate: iso(1) }, { crlNextUpdate: iso(0) },
    { sha256: hash(publicLeaf) }, { rootDerBase64: publicLeaf.raw.toString('base64') }, { certificatePem: publicLeaf.toString() }]) {
    expect(await read(patch)).toBeNull()
  }
}, 20_000)
