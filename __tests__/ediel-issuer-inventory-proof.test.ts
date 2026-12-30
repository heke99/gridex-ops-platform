import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { EdielIssuerCandidate } from '@/lib/ediel/security/issuerCandidates'
import { readV3InventoryProof } from '@/lib/ediel/security/issuerInventoryProof'

const from = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

const actors = 'actor_electricity_scope_classification_v', ids = 'platform_actor_identifiers'
const inventory = 'platform_actor_certificates'
const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const sha = (cert: X509Certificate) => createHash('sha256').update(cert.raw).digest('hex')
const day = 86_400_000
type Row = Record<string, unknown>
let rows: Record<string, Row[]>, columns: string[], passes: number
let candidate: EdielIssuerCandidate
let first: X509Certificate, second: X509Certificate, wrong: X509Certificate, old: X509Certificate
let expired: X509Certificate, future: X509Certificate

beforeAll(() => {
  const keys = forge.pki.rsa.generateKeyPair(4096), other = forge.pki.rsa.generateKeyPair(2048)
  const name = (legacy: boolean) => [
    { shortName: 'C', value: 'SE' }, { shortName: 'O', value: legacy ? 'Steria AB' : 'Expisoft AB' },
    { shortName: 'CN', value: legacy ? 'EDIEL CA v2' : 'EDIEL CA v3' },
  ]
  function signed(serial: string, signer = keys, legacy = false, start = -1, end = 730) {
    const ca = serial === '01'
    const cert = forge.pki.createCertificate()
    cert.publicKey = ca ? keys.publicKey : other.publicKey
    cert.serialNumber = serial
    cert.validity.notBefore = new Date(Date.now() + start * day)
    cert.validity.notAfter = new Date(Date.now() + end * day)
    cert.setIssuer(name(legacy))
    cert.setSubject(ca ? name(false) : [{ shortName: 'CN', value: 'Synthetic inventory leaf' }])
    cert.setExtensions([{ name: 'basicConstraints', cA: ca }, { name: 'keyUsage', critical: true, keyCertSign: ca, cRLSign: ca, keyEncipherment: !ca }])
    cert.sign(signer.privateKey, forge.md.sha256.create())
    return new X509Certificate(forge.pki.certificateToPem(cert))
  }
  const root = signed('01', keys, false, -365, 3650)
  first = signed('02')
  second = signed('03')
  wrong = signed('04', other)
  old = signed('05', other, true)
  expired = signed('06', keys, false, -10, -1)
  future = signed('07', keys, false, 1, 5)
  candidate = {
    version: 'v3', certificatePem: root.toString(), rootDerBase64: root.raw.toString('base64'), sha256: sha(root),
    subject: root.subject, issuer: root.issuer, validFrom: new Date(root.validFrom).toISOString(),
    validTo: new Date(root.validTo).toISOString(), source: 'synthetic', crlUrl: 'synthetic', crlSha256: 'a'.repeat(64),
    crlThisUpdate: new Date(Date.now() - day).toISOString(), crlNextUpdate: new Date(Date.now() + day).toISOString(),
  }
}, 60_000)

function item(n: number, actor: number, cert: X509Certificate) {
  return { id: id(n), actor_id: id(actor), ediel_id: String(98000 + actor), environment: 'production',
    purpose: 'encryption', certificate_type: 'smime', status: 'valid', raw_certificate_pem: cert.toString(), issuer: cert.issuer,
    fingerprint_sha256: sha(cert).toUpperCase(), valid_from: cert.validFrom, valid_to: cert.validTo }
}

let page: (table: string, offset: number, response: { data: Row[]; error: unknown; count: number | null }) => void
beforeEach(() => {
  rows = {
    [actors]: [1, 2].map(n => ({ platform_market_actor_id: id(n), ediel_id: String(98000 + n), has_grid_owner_role: true,
      is_electricity_grid_owner_scope: true, is_gas_actor: false, is_dummy_or_test_actor: false })),
    [ids]: [1, 2].map(n => ({ id: id(n + 10), actor_id: id(n), identifier_type: 'EdielId', identifier_value: String(98000 + n) })),
    [inventory]: [item(21, 1, first), item(22, 2, second)],
  }
  passes = 0
  columns = []
  page = () => {}
  from.mockReset().mockImplementation((table: string) => {
    let eligible = rows[table]
    const q = {
      select: (names: string, params: unknown) => {
        expect(params).toEqual({ count: 'exact' })
        columns.push(...names.split(','))
        return q
      },
      eq: () => q, or: () => q,
      not: (field: string, operator: string, value: string) => {
        expect([table, field, operator, value]).toEqual([actors, 'ediel_id', 'in', '(91100,91109,91999,65999,123456)'])
        const excluded = value.slice(1, -1).split(',')
        eligible = eligible.filter(row => row[field] != null && !excluded.includes(String(row[field])))
        return q
      },
      order: (key: string) => {
        expect(key).toBe(table === actors ? 'platform_market_actor_id' : 'id')
        return q
      },
      range: async (start: number) => {
        if (table === actors && !start) passes++
        // Emulate an API imposing a shorter page than requested.
        const response = { data: eligible.slice(start, start + 1), count: eligible.length, error: null }
        page(table, start, response)
        return response
      },
    }
    return q
  })
})
const proof = () => readV3InventoryProof(candidate)
it.each(['91100', '91109', '91999', '65999', '123456'])('excludes technical id %s even with an EL role and shared public leaf', async technicalId => {
  const initial = await proof()
  expect(initial?.count).toBe(2)
  rows[actors].push({ ...rows[actors][0], platform_market_actor_id: id(3), ediel_id: technicalId })
  rows[ids].push({ ...rows[ids][0], id: id(13), actor_id: id(3), identifier_value: technicalId })
  const portal = { ...item(23, 3, first), ediel_id: technicalId }
  rows[inventory].push(portal)
  expect(await proof()).toEqual(initial)
  // No fallback from the excluded actor, even if its fingerprint matches.
  rows[inventory] = [portal]
  expect(await proof()).toBeNull()
  rows[inventory] = [item(21, 1, first), { ...portal, ediel_id: '98002' }]
  expect(await proof()).toBeNull()
})
it.each(['91100', '91109', '91999', '65999', '123456'])('rejects a response leaking excluded id %s without a leaf', async technicalId => {
  rows[inventory].pop()
  page = (t, start, result) => {
    if (t === actors && start === 1) result.data = [{ ...rows[actors][1], ediel_id: technicalId }]
  }
  expect(await proof()).toBeNull()
  expect(from.mock.calls.map(args => args[0])).toEqual([actors, actors])
})
it('counts all v3 relations, including renewal and a shared key only if independently recorded for both actors', async () => {
  const initial = await proof()
  expect(initial).toEqual({ count: 2, digest: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(passes).toBe(2)
  expect(columns.join(',')).not.toMatch(/secret|metadata|address|mail|private|subject|name|\*/)
  rows[inventory].push(item(23, 1, second))
  const next = await proof()
  expect(next?.count).toBe(3)
  expect(next?.digest).not.toBe(initial?.digest)
  expect(await proof()).toEqual(next)
})
it('omits v2, other actors, expired and future DER even when stored as valid', async () => {
  const initial = await proof()
  rows[inventory].push(item(23, 2, old), item(24, 2, expired), item(25, 2, future), item(26, 3, first))
  expect(await proof()).toEqual(initial)
  rows[inventory] = rows[inventory].slice(2)
  expect(await proof()).toBeNull()
})
function emptyReceipt(n: number) {
  return { id: id(n), actor_id: id(1), ediel_id: '98001', environment: 'production', purpose: 'encryption',
    certificate_type: 'unknown', status: 'missing', raw_certificate_pem: null, fingerprint_sha256: null,
    valid_from: null, valid_to: null, issuer: null }
}
it('ignores only empty lookup receipts and never counts a receipt as a leaf, including without v2', async () => {
  const initial = await proof()
  expect(initial?.count).toBe(2)
  const receipts = Array.from({ length: 172 }, (_, i) => emptyReceipt(23 + i))
  rows[inventory].push(...receipts)
  expect(await proof()).toEqual(initial)
  rows[inventory] = receipts
  expect(await proof()).toBeNull()
  rows[inventory].push(item(195, 1, old))
  expect(await proof()).toBeNull()
})
it.each([
  { status: 'unknown' }, { certificate_type: 'smime' }, { raw_certificate_pem: '' },
  { fingerprint_sha256: '' }, { issuer: '' }, { valid_from: '' }, { valid_to: '' },
  { issuer: 'EDIEL CA v2' }, { issuer: 'EDIEL CA v3' }, { issuer: undefined },
])('holds a partial receipt, including empty strings or missing columns %#', async change => {
  rows[inventory].push({ ...emptyReceipt(23), ...change })
  expect(await proof()).toBeNull()
})
it('does not drop a v3 leaf disguised as a receipt or require an active v2 leaf', async () => {
  const initial = await proof()
  rows[inventory].push({ ...item(23, 1, old), status: 'invalid' })
  expect(await proof()).toEqual(initial)
  for (const cert of [second, old, expired, future]) {
    rows[inventory].push({ ...emptyReceipt(24), raw_certificate_pem: cert.toString() })
    expect(await proof()).toBeNull()
    rows[inventory].pop()
  }
})
it('requires a real issuer signature, not just matching names and a recomputed hash', async () => {
  rows[inventory][1] = item(22, 2, wrong)
  expect(await proof()).toBeNull()
})
it.each([
  { version: 'v2' }, { sha256: '0'.repeat(64) }, { rootDerBase64: 'other' }, { certificatePem: 'bad' },
  { validTo: '1999-01-01' }, { issuer: 'other' },
] as const)('rejects a changed candidate %# before reading inventory', async change => {
  expect(await readV3InventoryProof({ ...candidate, ...change })).toBeNull()
  expect(from).not.toHaveBeenCalled()
})
it.each([
  { actor_id: null }, { actor_id: id(1) }, { ediel_id: '98001' }, { ediel_id: null },
  { raw_certificate_pem: null }, { raw_certificate_pem: 'unreadable' }, { valid_to: '1999-01-01' },
  { fingerprint_sha256: null }, { fingerprint_sha256: '0'.repeat(64) }, { environment: 'test' },
  { purpose: 'signing' }, { status: 'mismatch' }, { certificate_type: 'unknown' },
])('holds the whole inventory for an inconsistent second relation %#', async change => {
  Object.assign(rows[inventory][1], change)
  expect(await proof()).toBeNull()
})
it('rejects duplicate leaf associations, duplicate identifiers and concatenated PEM', async () => {
  rows[inventory].push(item(23, 1, first))
  expect(await proof()).toBeNull()
  rows[inventory].pop()
  rows[ids].push({ ...rows[ids][0], id: id(13), actor_id: id(3) })
  expect(await proof()).toBeNull()
  rows[ids].pop()
  rows[inventory][1].raw_certificate_pem = second.toString() + first.toString()
  expect(await proof()).toBeNull()
})
it.each([actors, ids, inventory])('holds missing, truncated, conflicting or unreadable %s', async table => {
  for (const change of [{ count: null }, { count: 1 }, { data: [] }, { data: [rows[table][0]] }, { error: Error('hidden') }]) {
    page = (t, start, result) => { if (t === table && start === 1) Object.assign(result, change) }
    expect(await proof()).toBeNull()
  }
  rows[table] = []
  expect(await proof()).toBeNull()
})
it('holds a new relation observed on re-read even with unchanged count', async () => {
  page = (t, start, result) => { if (t === inventory && start === 1 && passes === 2) result.data = [item(22, 2, first)] }
  expect(await proof()).toBeNull()
})
