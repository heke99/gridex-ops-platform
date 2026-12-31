// Synthetic data only. Keep the actual server action, review, P12 reader,
// validator and two-pass inventory. Double only external boundaries.
import { renderToStaticMarkup } from 'react-dom/server'
import { randomUUID, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { platformIssuerOverview } from '@/lib/ediel/security/issuerReview'
import { approveIssuerAction } from '@/app/admin/ediel/certificate-trust/platform/issuer-actions'
import IssuerPanel from '@/app/admin/ediel/certificate-trust/platform/IssuerPanel'

const port = vi.hoisted(() => ({
  guard: vi.fn(), from: vi.fn(), rpc: vi.fn(), one: vi.fn(), all: vi.fn(), reload: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: port.guard, requirePlatformAdminAccess: port.guard,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: port.from, rpc: port.rpc } }))
vi.mock('@/lib/ediel/security/issuerCandidates', () => ({
  readEdielIssuerCandidate: port.one, readEdielIssuerCandidates: port.all,
}))
vi.mock('next/cache', () => ({ revalidatePath: port.reload }))

const actor = randomUUID()
const mailbox = 'transport@example.invalid'
const first = 'EDIEL_PRODUCTION_SMIME_P12'
const next = first + '_NEXT'
const at = Date.parse('2026-09-10T12:00:00Z')
const iso = (days: number) => new Date(at + days * 86_400_000).toISOString()
const hash = (x: X509Certificate) => x.fingerprint256.replaceAll(':', '').toLowerCase()
const pin = randomUUID()
let candidate: EdielIssuerCandidate
let publicLeaf: X509Certificate, ownerLeaf: X509Certificate
let bundle: string

beforeAll(() => {
  const keys = forge.pki.rsa.generateKeyPair(4096)
  const pair = forge.pki.rsa.generateKeyPair(2048)
  const recipientKey = forge.pki.rsa.generateKeyPair(2048).publicKey
  const name = [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: 'Expisoft AB' }, { shortName: 'CN', value: 'EDIEL CA v3' },
  ]
  function certificate(ca: boolean, serial: string, recipient = false) {
    const cert = forge.pki.createCertificate()
    cert.serialNumber = serial
    cert.publicKey = ca ? keys.publicKey : recipient ? recipientKey : pair.publicKey
    cert.validity.notBefore = new Date(iso(ca ? -100 : -10))
    cert.validity.notAfter = new Date(iso(ca ? 100 : 10))
    cert.setSubject(ca ? name : [{ name: 'emailAddress', value: recipient ? 'owner@example.invalid' : mailbox }])
    cert.setIssuer(name)
    cert.setExtensions([
      { name: 'basicConstraints', cA: ca, critical: true },
      { name: 'keyUsage', critical: true, keyCertSign: ca, cRLSign: ca, digitalSignature: !ca, keyEncipherment: !ca },
    ])
    cert.sign(keys.privateKey, forge.md.sha256.create())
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

  ownerLeaf = new X509Certificate(forge.pki.certificateToPem(certificate(false, '03', true)))
}, 90_000)

function row(slot = next) {
  const ref = 'env:' + slot + '_BASE64'
  const password: 'REDACTED' + slot + '_PASSWORD'
  const fingerprint = hash(publicLeaf).toUpperCase()
  return {
    company_id: null, owner_ediel_id: '21660', environment: 'production',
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

const p12 = 'ediel_certificates'
const owners = 'actor_electricity_scope_classification_v'
const identifiers = 'platform_actor_identifiers'
const certificates = 'platform_actor_certificates'
const list = 'ediel_list_ca_root_decisions_v1'
const decide = 'ediel_record_ca_root_decision_v1'
const session = { userId: actor, roles: [], isAdmin: true, isPlatformAdmin: true }
const tenantAdmin = { ...session, roles: ['company_admin'], isPlatformAdmin: false }
const owner = randomUUID()
const source = 'Expisoft AB, offentlig rot i validerad P12 för 21660, Ediel 24.A rev 7 A.4.2'
const metadataMarker = randomUUID()
const events: string[] = []
const calls: unknown[][] = []
const pass = [owners, identifiers, certificates]
const displayed = [list, 'directory', 'session', list, p12, ...pass, ...pass]
const clicked = ['session', list, 'candidate', 'session', list, p12, ...pass, ...pass, decide]
let rows: Record<string, Record<string, unknown>[]>
let deniedAt: number
let lists: number
let failQuery: string | null
let sessionChanged: boolean
let emitted: boolean

function assertPrivate(value: unknown) {
  // Avoid printing even the generated fixture in a failing assertion.
  const text = JSON.stringify(value) ?? ''
  const confidential = [
    pin, bundle, mailbox, first, metadataMarker, owner, hash(publicLeaf), hash(ownerLeaf),
    publicLeaf.toString().split('\n')[1], ownerLeaf.toString().split('\n')[1],
    'p12_secret', 'p12Secret', 'privateKeySecret', 'passwordSecret', 'PRIVATE KEY',
  ]
  expect(confidential.some(v => text.toLowerCase().includes(v.toLowerCase()))).toBe(false)
}

function query(table: string) {
  events.push(table)
  const record = (method: string, ...args: unknown[]) => { calls.push([table, method, ...args]) }
  function fetch() {
    if (failQuery === table) throw Error(metadataMarker)
    return { data: rows[table], count: rows[table].length, error: null }
  }
  const q = {
    select(...args: unknown[]) { record('select', ...args); return q },
    is(...args: unknown[]) { record('is', ...args); return q },
    eq(...args: unknown[]) { record('eq', ...args); return q },
    lte(...args: unknown[]) { record('lte', ...args); return q },
    gt(...args: unknown[]) { record('gt', ...args); return q },
    or(...args: unknown[]) { record('or', ...args); return q },
    not(...args: unknown[]) { record('not', ...args); return q },
    order(...args: unknown[]) { record('order', ...args); return q },
    range(...args: unknown[]) { record('range', ...args); return fetch() },
    limit(...args: unknown[]) { record('limit', ...args); return fetch() },
  }
  return q
}
const expectedPass = [
  [owners, 'select', 'platform_market_actor_id,ediel_id,is_electricity_grid_owner_scope,has_grid_owner_role,is_gas_actor,is_dummy_or_test_actor', { count: 'exact' }],
  [owners, 'eq', 'is_electricity_grid_owner_scope', true],
  [owners, 'not', 'ediel_id', 'in', '(91100,91109,91999,65999,123456)'],
  [owners, 'order', 'platform_market_actor_id'], [owners, 'range', 0, 499],
  [identifiers, 'select', 'id,actor_id,identifier_type,identifier_value,is_verified,valid_from,valid_to', { count: 'exact' }],
  [identifiers, 'or', 'identifier_type.ilike.edielid,identifier_type.ilike.ediel_id,identifier_type.ilike.ediel'],
  [identifiers, 'order', 'id'], [identifiers, 'range', 0, 499],
  [certificates, 'select', 'id,actor_id,ediel_id,environment,purpose,certificate_type,status,valid_from,valid_to,updated_at,serial_number,source,fingerprint_sha256,raw_certificate_pem,issuer', { count: 'exact' }],
  [certificates, 'eq', 'environment', 'production'], [certificates, 'eq', 'purpose', 'encryption'],
  [certificates, 'order', 'id'], [certificates, 'range', 0, 499],
]
const expectedRead = [
  [p12, 'select', 'company_id,scope,owner_ediel_id,environment,usage,purpose,source,certificate_type,status,needs_verification,is_private_material_available,encryption_status,valid_from,valid_to,certificate_valid_from,certificate_valid_to,fingerprint_sha256,certificate_fingerprint,public_certificate_pem,p12_secret_reference,p12_secret_ref,secret_reference,p12_password_secret_ref,metadata'],
  [p12, 'is', 'company_id', null], [p12, 'eq', 'scope', 'platform_shared'], [p12, 'eq', 'environment', 'production'],
  [p12, 'eq', 'owner_ediel_id', '21660'], [p12, 'eq', 'usage', 'inbound_private'], [p12, 'eq', 'status', 'active'],
  [p12, 'lte', 'valid_from', iso(0)], [p12, 'gt', 'valid_to', iso(0)],
  [p12, 'lte', 'certificate_valid_from', iso(0)], [p12, 'gt', 'certificate_valid_to', iso(0)],
  [p12, 'limit', 3], ...expectedPass, ...expectedPass,
]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: at })
  vi.resetAllMocks()
  // Both allowed pairs are overwritten even for a rejected registration.
  vi.stubEnv(first + '_BASE64', '')
  vi.stubEnv(first + '_PASSWORD', '')
  vi.stubEnv(next + '_BASE64', bundle)
  vi.stubEnv(next + '_PASSWORD', pin)
  emitted = false
  for (const key of ['error', 'warn', 'log', 'info', 'debug'] as const) {
    vi.spyOn(console, key).mockImplementation(() => { emitted = true })
  }
  events.length = 0
  calls.length = 0
  lists = 0
  deniedAt = -1
  failQuery = null
  sessionChanged = false
  const p = row()
  rows = {
    [p12]: [{ ...p, metadata: { ...p.metadata, privateMarker: metadataMarker } }],
    [owners]: [{ platform_market_actor_id: owner, ediel_id: '98001', is_electricity_grid_owner_scope: true,
      has_grid_owner_role: true, is_gas_actor: false, is_dummy_or_test_actor: false }],
    [identifiers]: [{ id: randomUUID(), actor_id: owner, identifier_type: 'EdielId', identifier_value: '98001' }],
    [certificates]: [{
      id: randomUUID(), actor_id: owner, ediel_id: '98001', environment: 'production', purpose: 'encryption',
      certificate_type: 'smime', status: 'valid', valid_from: iso(-10), valid_to: iso(10),
      fingerprint_sha256: hash(ownerLeaf), raw_certificate_pem: ownerLeaf.toString(), issuer: ownerLeaf.issuer,
    }],
  }
  port.from.mockImplementation(query)
  port.guard.mockImplementation(async () => {
    events.push('session')
    return sessionChanged && lists === 1 ? { ...session, userId: randomUUID() } : session
  })
  port.all.mockImplementation(async () => {
    events.push('directory')
    return [{ ok: true, version: 'v3', candidate }]
  })
  port.one.mockImplementation(async () => { events.push('candidate'); return candidate })
  port.rpc.mockImplementation(async (name: string) => {
    events.push(name)
    if (name === list) {
      if (++lists === deniedAt) return { error: { message: metadataMarker }, data: null }
      return { data: [], error: null }
    }
    if (name !== decide) throw Error()
    return { error: null, data: {
      decisionId: randomUUID(), sourceReference: source, version: 'v3', environment: 'production', verifiedBy: actor,
      verifiedAt: iso(0), approvedAt: iso(0), validFrom: candidate.validFrom, validTo: candidate.validTo,
      rootSha256: candidate.sha256, revokedAt: null, revokedBy: null, revocationReason: null,
    } }
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  expect(emitted).toBe(false)
  assertPrivate(port.rpc.mock.calls)
  for (const [name, data] of port.rpc.mock.calls) {
    expect([list, decide]).toContain(name)
    if (name === list) expect(data).toEqual({ p_actor_user_id: actor, p_environment: 'production' })
  }
})

async function request() {
  const overview = await platformIssuerOverview(actor)
  assertPrivate(overview)
  expect(events).toEqual(displayed)
  expect(calls).toEqual(expectedRead)
  expect(overview[0].issuer?.original).toEqual({ source, sha256: candidate.sha256, count: 1 })
  const review = { reviewId: overview[0].issuer!.reviewId, confirmed: true, fingerprint: candidate.sha256, source }
  events.length = 0
  calls.length = 0
  lists = 0
  return review
}

it('reads the complete platform inventory twice after P12, then repeats before one explicit decision', async () => {
  const result = await approveIssuerAction(await request())
  assertPrivate(result)
  expect(result).toStrictEqual({ ok: true })
  expect(events).toEqual(clicked)
  expect(calls).toEqual(expectedRead)
  expect(port.one).toHaveBeenCalledExactlyOnceWith('v3')
  expect(port.reload).toHaveBeenCalledExactlyOnceWith('/admin/ediel/certificate-trust/platform')
  const { version, sha256, certificatePem, rootDerBase64, subject, issuer, validFrom, validTo } = candidate
  expect(port.rpc.mock.calls.filter(([name]) => name !== list)).toEqual([[decide, {
    p_actor_user_id: actor, p_environment: 'production', p_version: 'v3', p_verified_sha256: sha256,
    p_verified_at: iso(0), p_independent: true, p_source_reference: source,
    p_candidates: [{ version, sha256, certificatePem, rootDerBase64, subject, issuer, validFrom, validTo }],
  }]])
})
it('never loads the directory, registration or inventory for a tenant administrator', async () => {
  port.guard.mockResolvedValue(tenantAdmin)
  expect(await IssuerPanel()).toBeNull()
  expect(await approveIssuerAction({})).toStrictEqual({ ok: false })
  expect(port.rpc).not.toHaveBeenCalled()
  expect(port.all).not.toHaveBeenCalled()
  expect(port.one).not.toHaveBeenCalled()
  expect(port.from).not.toHaveBeenCalled()
})
it.each([1, 2])('stops at permission check %i after display, before the first platform query', async step => {
  const input = await request()
  deniedAt = step
  expect(await approveIssuerAction(input)).toStrictEqual({ ok: false })
  expect(events).toEqual(step === 1 ? ['session', list] : ['session', list, 'candidate', 'session', list])
  expect(calls).toEqual([])
  expect(port.reload).not.toHaveBeenCalled()
})
it('does not continue with a different administrator after reading the directory', async () => {
  const input = await request()
  sessionChanged = true
  expect(await approveIssuerAction(input)).toStrictEqual({ ok: false })
  expect(events).toEqual(['session', list, 'candidate', 'session'])
  expect(calls).toEqual([])
})
it.each([
  { company_id: randomUUID() }, { scope: 'tenant_owned' }, { environment: 'test' }, { owner_ediel_id: '98001' },
  { p12_secret_ref: 'env:' + first + '_BASE64' },
])('rejects an incorrect platform registration before inventory or decision %#', async patch => {
  const input = await request()
  Object.assign(rows[p12][0], patch)
  expect(await approveIssuerAction(input)).toStrictEqual({ ok: false })
  expect(events).toEqual(['session', list, 'candidate', 'session', list, p12])
  expect(port.reload).not.toHaveBeenCalled()
})
it('keeps the positive server-rendered overview free of private registration data', async () => {
  const panel = await IssuerPanel()
  const html = renderToStaticMarkup(panel)
  assertPrivate(html)
  expect(html).toContain('Kontrollerad mot originalleveransen')
  expect(html).toContain(candidate.sha256)
  expect(events).toEqual(['session', ...displayed])
})
it.each([p12, owners, identifiers, certificates])('does not serialize or log a backend failure at %s', async table => {
  const input = await request()
  failQuery = table
  const result = await approveIssuerAction(input)
  assertPrivate(result)
  expect(result).toStrictEqual({ ok: false })
  expect(events).not.toContain(decide)
  expect(port.reload).not.toHaveBeenCalled()
  expect(events.at(-1)).toBe(table)
  const overview = await platformIssuerOverview(actor)
  assertPrivate(overview)
  expect(overview[0].issuer?.original).toBeNull()
  expect(overview[0].issuer?.blockedReason).toBeTruthy()
})
it('holds the click on P12 failure without disclosing or logging any credentials', async () => {
  const input = await request()
  vi.stubEnv(next + '_PASSWORD', randomUUID())
  const result = await approveIssuerAction(input)
  assertPrivate(result)
  expect(result).toStrictEqual({ ok: false })
  expect(events).toEqual(['session', list, 'candidate', 'session', list, p12])
})
