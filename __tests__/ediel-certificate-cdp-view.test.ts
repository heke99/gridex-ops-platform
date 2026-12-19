import { readFileSync } from 'node:fs'
import { createHash, X509Certificate } from 'node:crypto'
import forge from 'node-forge'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const guardMock = vi.fn()
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: (...a: unknown[]) => guardMock(...a) }))
const tenantDbMock = vi.fn()
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: (...a: unknown[]) => tenantDbMock(...a) }))

import { crlDistributionPointUris, parsePublicCertificate, summarizeIssuers } from '@/lib/ediel/security/certificateCdp'
import {
  DIRECTORY_CACHE_COLUMNS, OWN_CERTIFICATE_COLUMNS, PLATFORM_ACTOR_COLUMNS, readCertificateInventory,
} from '@/lib/ediel/security/certificateInventory'
import type { TenantScopedDb } from '@/lib/supabase/tenantDb'

const LDAP_CDP = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const HTTP_CDP = 'http://crl.example.test/ediel-ca.crl'
const ISSUER = [{ name: 'commonName', value: 'EDIEL CA v3' }, { name: 'organizationName', value: 'Expisoft AB' }, { name: 'countryName', value: 'SE' }]
let keys: forge.pki.rsa.KeyPair

function makeCert(opts: { cn: string; cdp: string[]; notBefore: Date; notAfter: Date; serial?: string }): string {
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = opts.serial ?? '0a1b'
  cert.validity.notBefore = opts.notBefore
  cert.validity.notAfter = opts.notAfter
  cert.setSubject([{ name: 'commonName', value: opts.cn }, { name: 'countryName', value: 'SE' }])
  cert.setIssuer(ISSUER)
  const ext: object[] = [
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', emailProtection: true, clientAuth: true },
  ]
  if (opts.cdp.length) ext.push({ name: 'cRLDistributionPoints', altNames: opts.cdp.map(value => ({ type: 6, value })) })
  cert.setExtensions(ext)
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}

const NOW = new Date('2026-12-12T00:00:00Z')
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
let ldapPem: string, httpPem: string, expiredPem: string, soonPem: string

beforeAll(() => {
  keys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  ldapPem = makeCert({ cn: 'Counterparty A', cdp: [LDAP_CDP], notBefore: day(-10), notAfter: day(365) })
  httpPem = makeCert({ cn: 'Counterparty B', cdp: [HTTP_CDP, LDAP_CDP], notBefore: day(-10), notAfter: day(365) })
  expiredPem = makeCert({ cn: 'Old', cdp: [LDAP_CDP], notBefore: day(-400), notAfter: day(-1) })
  soonPem = makeCert({ cn: 'Soon', cdp: [], notBefore: day(-10), notAfter: day(5) })
}, 60_000)

describe('certificate CDP parser', () => {
  it('decodes LDAP CDP with comma and question mark intact', () => {
    const p = parsePublicCertificate(ldapPem, NOW)
    expect(p.crlDistributionPoints).toEqual([LDAP_CDP])
    expect(p.issuer).toBe('CN=EDIEL CA v3, O=Expisoft AB, C=SE')
    expect(p.subject).toBe('CN=Counterparty A, C=SE')
  })
  it('decodes multiple URIs including HTTP', () => {
    expect(parsePublicCertificate(httpPem, NOW).crlDistributionPoints).toEqual([HTTP_CDP, LDAP_CDP])
    expect(crlDistributionPointUris(new X509Certificate(soonPem).raw)).toEqual([])
  })
  it('computes SHA-256 from DER, validity, keyUsage and EKU', () => {
    const p = parsePublicCertificate(ldapPem, NOW)
    expect(p.fingerprintSha256).toBe(createHash('sha256').update(new X509Certificate(ldapPem).raw).digest('hex'))
    expect(p.validity).toBe('valid')
    expect(p.keyUsage).toEqual(['digitalSignature', 'keyEncipherment'])
    expect(p.extendedKeyUsage.sort()).toEqual(['clientAuth', 'emailProtection'])
    expect(parsePublicCertificate(expiredPem, NOW).validity).toBe('expired')
    expect(parsePublicCertificate(soonPem, NOW).validity).toBe('expires_soon')
  })
  it('refuses private key material', () => {
    expect(() => parsePublicCertificate('-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----')).toThrow('cert_not_public')
  })
})

describe('issuer summary', () => {
  it('groups unique CRL sources per issuer with counts and environments', () => {
    const s = summarizeIssuers([
      { issuer: 'CN=A', environment: 'production', crlDistributionPoints: [LDAP_CDP] },
      { issuer: 'CN=A', environment: 'test', crlDistributionPoints: [LDAP_CDP, HTTP_CDP, LDAP_CDP] },
      { issuer: 'CN=B', environment: 'test', crlDistributionPoints: [] },
    ])
    expect(s).toEqual([
      { issuer: 'CN=A', certificateCount: 2, environments: ['production', 'test'], sources: [
        { issuer: 'CN=A', url: HTTP_CDP, certificateCount: 1, environments: ['test'] },
        { issuer: 'CN=A', url: LDAP_CDP, certificateCount: 2, environments: ['production', 'test'] },
      ] },
      { issuer: 'CN=B', certificateCount: 1, environments: ['test'], sources: [] },
    ])
  })
  it('summarizeIssuers treats scheme and host case variants as one source and keeps the path as is', () => {
    const upper = 'LDAP://SODIR01.Expisoft.SE:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    const otherPath = 'ldap://sodir01.expisoft.se:389/CN=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    const s = summarizeIssuers([
      { issuer: 'CN=A', environment: 'production', crlDistributionPoints: [LDAP_CDP] },
      { issuer: 'CN=A', environment: 'test', crlDistributionPoints: [upper, 'HTTP://CRL.Example.TEST/ediel-ca.crl'] },
      { issuer: 'CN=A', environment: 'test', crlDistributionPoints: [HTTP_CDP, otherPath] },
    ])
    expect(s[0].sources).toEqual([
      { issuer: 'CN=A', url: HTTP_CDP, certificateCount: 2, environments: ['test'] },
      { issuer: 'CN=A', url: LDAP_CDP, certificateCount: 2, environments: ['production', 'test'] },
      { issuer: 'CN=A', url: otherPath, certificateCount: 1, environments: ['test'] },
    ])
  })
})

type Call = { kind: 'scoped' | 'unscoped'; table: string; columns: string; filters: string[] }
function fakeDb(tables: Record<string, Array<Record<string, unknown>>>, companyId = 'c1') {
  const calls: Call[] = []
  const writes: string[] = []
  const query = (call: Call, rows: Array<Record<string, unknown>>) => {
    let current = rows
    const q = {
      is(col: string) { call.filters.push(`${col} is null`); current = current.filter(r => r[col] == null); return q },
      not(col: string) { call.filters.push(`${col} not null`); current = current.filter(r => r[col] != null); return q },
      range(from: number, to: number) { const page = current.slice(from, to + 1); return { ...q, then: (res: (v: unknown) => unknown) => Promise.resolve({ data: page, error: null }).then(res) } },
    }
    return q
  }
  const deny = (name: string) => () => { writes.push(name); throw new Error('write_not_allowed') }
  const table = (kind: Call['kind'], name: string) => ({
    select(columns: string) {
      const call: Call = { kind, table: name, columns, filters: [] }
      calls.push(call)
      const rows = tables[name] ?? []
      return query(call, kind === 'scoped' ? rows.filter(r => r.company_id === companyId) : rows)
    },
    insert: deny('insert'), upsert: deny('upsert'), update: deny('update'), delete: deny('delete'),
  })
  const db = { companyId, from: (n: string) => table('scoped', n), unscoped: () => ({ from: (n: string) => table('unscoped', n), rpc: deny('rpc') }) }
  return { db: db as unknown as TenantScopedDb, calls, writes }
}

describe('certificate inventory', () => {
  type Rows = Record<string, Array<Record<string, unknown>>>
  const tables = (): Rows => ({
    platform_actor_certificates: [
      { id: 'a1', ediel_id: '11111', environment: 'production', purpose: 'encryption', status: 'valid', fingerprint_sha256: 'ff', raw_certificate_pem: ldapPem },
      { id: 'a2', ediel_id: '22222', environment: 'test', purpose: 'encryption', status: 'expired', fingerprint_sha256: null, raw_certificate_pem: expiredPem },
      { id: 'a3', ediel_id: '33333', environment: 'test', purpose: 'encryption', status: 'unknown', raw_certificate_pem: null },
    ],
    ediel_certificate_directory_cache: [
      { id: 'd1', company_id: 'c1', smtp_email: 'x@a', environment: 'test', public_certificate_pem: httpPem, crl_distribution_points: null },
      { id: 'd2', company_id: 'c2', smtp_email: 'y@b', environment: 'test', public_certificate_pem: httpPem },
      { id: 'd3', company_id: null, smtp_email: 'z@c', environment: 'production', certificate_pem: ldapPem, crl_distribution_points: HTTP_CDP },
    ],
    ediel_certificates: [
      { id: 'o1', company_id: 'c1', display_name: 'Gridex', environment: 'production', issuer: 'CN=EDIEL CA v3,O=Expisoft AB,C=SE', fingerprint_sha256: 'AB:CD', valid_to: '2027-01-01', public_certificate_pem: null, p12_secret_reference: 'vault://secret' },
      { id: 'o2', company_id: 'c2', display_name: 'Other tenant', environment: 'production' },
    ],
  })

  it('tenant scope: company rows via tenantDb plus platform-shared rows only', async () => {
    const { db, calls } = fakeDb(tables())
    const inv = await readCertificateInventory({ scope: { companyId: 'c1', isPlatformAdmin: false }, db, now: NOW })
    const ids = [...inv.active, ...inv.expired].map(r => r.id).sort()
    expect(ids).toEqual(['a1', 'a2', 'd1', 'd3'])
    expect(inv.own.map(o => o.id)).toEqual(['o1'])
    for (const c of calls.filter(c => c.kind === 'unscoped' && c.table !== 'platform_actor_certificates')) expect(c.filters).toContain('company_id is null')
  })
  it('platform admin gets the selected company plus platform-shared rows only, in every section', async () => {
    const { db, calls } = fakeDb(tables())
    const inv = await readCertificateInventory({ scope: { companyId: 'c1', isPlatformAdmin: true }, db, now: NOW })
    expect([...inv.active, ...inv.expired, ...inv.unparsable].map(r => r.id).sort()).toEqual(['a1', 'a2', 'd1', 'd3'])
    expect(inv.own.map(o => o.id)).toEqual(['o1'])
    // The issuer summary is built from the same scoped rows: company c2's d2 is not counted.
    const issuer = inv.issuers.find(i => i.issuer === 'CN=EDIEL CA v3, O=Expisoft AB, C=SE')!
    expect(issuer.sources.find(s => s.url === HTTP_CDP)!.certificateCount).toBe(1)
    for (const c of calls.filter(c => c.kind === 'unscoped' && c.table !== 'platform_actor_certificates')) expect(c.filters).toContain('company_id is null')
  })
  it('platform admin with company A selected never sees company B own certificates, in the list or the issuer count', async () => {
    const t = tables()
    t.ediel_certificates = [
      { id: 'oa', company_id: 'c1', display_name: 'A own', environment: 'production', issuer: 'CN=EDIEL CA v3,O=Expisoft AB,C=SE' },
      { id: 'ob1', company_id: 'c2', display_name: 'B own one', environment: 'production', issuer: 'CN=EDIEL CA v3,O=Expisoft AB,C=SE' },
      { id: 'ob2', company_id: 'c2', display_name: 'B own two', environment: 'production', issuer: 'CN=EDIEL CA v3,O=Expisoft AB,C=SE' },
      { id: 'os', company_id: null, display_name: 'Platform shared', environment: 'production', issuer: 'CN=EDIEL CA v3,O=Expisoft AB,C=SE' },
    ]
    const { db, calls } = fakeDb(t)
    const inv = await readCertificateInventory({ scope: { companyId: 'c1', isPlatformAdmin: true }, db, now: NOW })
    expect(inv.own.map(o => o.id)).toEqual(['oa'])
    expect(inv.sharedOwn.map(o => o.id)).toEqual(['os'])
    expect(inv.issuers.find(i => i.issuer === 'CN=EDIEL CA v3, O=Expisoft AB, C=SE')!.ownCertificateCount).toBe(1)
    expect(calls.filter(c => c.table === 'ediel_certificates').map(c => `${c.kind}:${c.filters.join('|')}`).sort())
      .toEqual(['scoped:', 'unscoped:company_id is null'])

    const page = fakeDb(t)
    tenantDbMock.mockReturnValueOnce(page.db)
    guardMock.mockResolvedValueOnce({ userId: 'u', companyId: 'c1', isPlatformAdmin: true })
    const { default: Page } = await import('@/app/admin/ediel/certificate-trust/certificates/page')
    const html = JSON.stringify(await Page())
    expect(tenantDbMock).toHaveBeenCalledWith('c1')
    expect(html).toContain('A own')
    expect(html).toContain('Platform shared')
    expect(html).not.toContain('B own')
  })
  it('flags fingerprint and CDP column mismatches, separates expired, marks missing public part, summarises own issuer', async () => {
    const { db } = fakeDb(tables())
    const inv = await readCertificateInventory({ scope: { companyId: 'c1', isPlatformAdmin: false }, db, now: NOW })
    expect(inv.active.find(r => r.id === 'a1')!.fingerprintMismatch).toBe(true)
    expect(inv.active.find(r => r.id === 'd3')!.cdpColumnMismatch).toBe(true)
    expect(inv.active.find(r => r.id === 'd1')!.cdpColumnMismatch).toBe(false)
    expect(inv.expired.map(r => r.id)).toEqual(['a2'])
    expect(inv.own[0]).toMatchObject({ publicPartMissing: true, fingerprint: 'abcd' })
    const issuer = inv.issuers.find(i => i.issuer === 'CN=EDIEL CA v3, O=Expisoft AB, C=SE')!
    expect(issuer.ownCertificateCount).toBe(1)
    expect(issuer.sources.find(s => s.url === LDAP_CDP)!.certificateCount).toBe(4)
    expect(JSON.stringify(inv)).not.toMatch(/BEGIN CERTIFICATE|vault:\/\//)
  })
  it('never writes', async () => {
    const { db, writes } = fakeDb(tables())
    await readCertificateInventory({ scope: { companyId: 'c1', isPlatformAdmin: true }, db, now: NOW })
    expect(writes).toEqual([])
  })
  it('selects no private material columns', () => {
    for (const cols of [PLATFORM_ACTOR_COLUMNS, DIRECTORY_CACHE_COLUMNS, OWN_CERTIFICATE_COLUMNS]) expect(cols).not.toMatch(/p12|private|secret|password|key_ref/i)
  })
  it('import guard: view modules do not import P12/key-vault code', () => {
    for (const file of ['lib/ediel/security/certificateCdp.ts', 'lib/ediel/security/certificateInventory.ts', 'app/admin/ediel/certificate-trust/certificates/page.tsx']) {
      const src = readFileSync(file, 'utf8')
      expect(src).not.toMatch(/privateCertificateStore|importP12Certificate|envP12CertificateValidator|pkcs12|keyVault/i)
      if (!file.endsWith('certificateCdp.ts')) expect(src).not.toMatch(/\.rpc\(|\.insert\(|\.update\(|\.upsert\(|\.delete\(/)
    }
  })
})

describe('access control', () => {
  it('uses the same communication.write guard and reads nothing without a company', async () => {
    guardMock.mockResolvedValueOnce({ userId: 'u', companyId: null, isPlatformAdmin: false })
    const { default: Page } = await import('@/app/admin/ediel/certificate-trust/certificates/page')
    const el = await Page()
    expect(guardMock).toHaveBeenCalledWith({ allOf: ['communication.write'] })
    expect(JSON.stringify(el)).toContain('Välj ett bolag')
  })
  it('propagates a denied guard', async () => {
    guardMock.mockRejectedValueOnce(new Error('forbidden'))
    const { default: Page } = await import('@/app/admin/ediel/certificate-trust/certificates/page')
    await expect(Page()).rejects.toThrow('forbidden')
  })
})

it('C07 shows separate Stockholm order dates for own and shared certificates without including recipients', async () => {
  const pem = (cn: string, expiry: string) => makeCert({
    cn, cdp: [], notBefore: NOW, notAfter: new Date(expiry),
  })
  const first = pem('First', '2027-04-01T12:00:00Z')
  const second = pem('Second', '2027-04-01T22:00:00Z')
  const own = { usage: 'inbound_private', status: 'active', company_id: 'c1', public_certificate_pem: first }
  const { db, writes } = fakeDb({ ediel_certificates: [
    { ...own, id: 'one', valid_to: '2027-04-03T12:00:00Z' },
    { ...own, id: 'recipient', purpose: 'encryption', usage: 'outbound_recipient' },
    { ...own, id: 'unknown', usage: null },
    { ...own, id: 'archived', status: 'archived' },
    { ...own, id: 'deleted', status: 'deleted' },
    { ...own, id: 'shared-recipient', company_id: null, usage: 'outbound_recipient' },
    { ...own, id: 'two', usage: 'sender_signing', public_certificate_pem: second },
    { ...own, id: 'other-tenant', company_id: 'c2', public_certificate_pem: second },
    { ...own, id: 'shared', company_id: null, public_certificate_pem: pem('Shared', '2027-04-09T12:00:00Z') },
    { ...own, id: 'missing', public_certificate_pem: null, valid_to: '2028-01-01', p12_secret_reference: 'vault://hidden' },
    { ...own, id: 'conflict', company_id: 'c1', public_certificate_pem: second, fingerprint_sha256: 'AB:CD' },
  ] })
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: Page } = await import('@/app/admin/ediel/certificate-trust/certificates/page')
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2027-03-18T23:00:00Z'))
    guardMock.mockResolvedValueOnce({ userId: 'u', companyId: 'c1', isPlatformAdmin: true })
    tenantDbMock.mockReturnValue(db)
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain('Sista beställningsdag <time dateTime="2027-03-18">2027-03-18</time>')
    expect(html).toContain('Sista beställningsdag <time dateTime="2027-03-19">2027-03-19</time>')
    const [tenant, shared] = html.split('aria-labelledby="shared-own"')
    expect(tenant.match(/Sista beställningsdag /g)).toHaveLength(2)
    expect(shared.match(/Sista beställningsdag /g)).toHaveLength(1)
    expect(shared).toContain('2027-03-26')
    expect(tenant).not.toContain('2027-03-26')
    expect(tenant).toContain('Lagrat slutdatum avviker')
    expect(tenant).toContain('2027-04-01T12:00:00.000Z')
    expect(html).toContain('Beställningsdagen har passerat')
    expect(html).toContain('Sista dagen är i dag')
    expect(html).not.toMatch(/other-tenant|vault:\/\/hidden|BEGIN CERTIFICATE/)
    expect(writes).toEqual([])
  } finally {
    vi.useRealTimers()
    tenantDbMock.mockReset()
  }
})
