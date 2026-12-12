// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-11. Jobbet föreslår bara CDP ur lagrade publika certifikat som en CA i utgåvan
// har utfärdat (signaturkontroll), som klarar crl_url_valid_v1-formen och värdlistan; idempotent.
import forge from 'node-forge'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

import {
  assertPlanBackedByCertificates, CRL_SOURCE_SYSTEM_ACTOR_ID, planCrlSourceProposals, runCrlSourceProposalJob,
  type CrlSourceProposalPort, type PlannedCrlSource, type PublicCertificateRecord, type TrustEdition,
} from '@/lib/ediel/security/crlSourceProposals'
import { isSystemAccountId } from '@/lib/auth/systemAccounts'

const LDAP_V3 = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const LDAP_EVIL = 'ldap://sodir01.expisoft.se:389/cn=Evil CA,o=X,c=SE?certificateRevocationList;binary?'
const LDAP_OTHER_HOST = 'ldap://evil.example.invalid:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const HOSTS = ['sodir01.expisoft.se']
const NOW = new Date('2026-12-12T00:00:00Z')
const C1 = '43000000-0000-4000-8000-000000000001', C2 = '43000000-0000-4000-8000-000000000002'
const E1 = '43000000-0000-4000-8000-0000000000e1', E2 = '43000000-0000-4000-8000-0000000000e2'
const CA_NAME = [{ name: 'commonName', value: 'EDIEL CA v3' }, { name: 'organizationName', value: 'Expisoft AB' }, { name: 'countryName', value: 'SE' }]

let caKeys: forge.pki.rsa.KeyPair, otherCaKeys: forge.pki.rsa.KeyPair, leafKeys: forge.pki.rsa.KeyPair
let caPem: string, otherCaPem: string

function cert(opts: { subject: forge.pki.CertificateField[]; issuer: forge.pki.CertificateField[]; signer: forge.pki.rsa.PrivateKey; ca?: boolean; cdp?: string[]; serial: string }) {
  const c = forge.pki.createCertificate()
  c.publicKey = opts.ca ? (opts.signer === caKeys.privateKey ? caKeys.publicKey : otherCaKeys.publicKey) : leafKeys.publicKey
  c.serialNumber = opts.serial
  c.validity.notBefore = new Date('2026-01-01T00:00:00Z'); c.validity.notAfter = new Date('2028-01-01T00:00:00Z')
  c.setSubject(opts.subject); c.setIssuer(opts.issuer)
  const ext: object[] = [{ name: 'basicConstraints', cA: Boolean(opts.ca) }]
  if (opts.cdp?.length) ext.push({ name: 'cRLDistributionPoints', altNames: opts.cdp.map(value => ({ type: 6, value })) })
  c.setExtensions(ext)
  c.sign(opts.signer, forge.md.sha256.create())
  return forge.pki.certificateToPem(c)
}
const leaf = (serial: string, cdp: string[], signer = caKeys.privateKey) =>
  cert({ subject: [{ name: 'commonName', value: `leaf ${serial}` }], issuer: CA_NAME, signer, cdp, serial })

beforeAll(() => {
  caKeys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  otherCaKeys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  leafKeys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  caPem = cert({ subject: CA_NAME, issuer: CA_NAME, signer: caKeys.privateKey, ca: true, serial: '01' })
  otherCaPem = cert({ subject: CA_NAME, issuer: CA_NAME, signer: otherCaKeys.privateKey, ca: true, serial: '02' })
}, 60_000)

const editions = (): TrustEdition[] => [
  { authorityVersionId: E1, companyId: C1, environment: 'production', caPems: [caPem], crlUrls: [] },
  { authorityVersionId: E2, companyId: C2, environment: 'production', caPems: [caPem], crlUrls: [] },
]

describe('planCrlSourceProposals', () => {
  it('derives the CDP from certificates issued by a CA of the edition, with fingerprint evidence', () => {
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('10', [LDAP_V3]) },
      { table: 'ediel_certificate_directory_cache', id: 'd1', companyId: C1, pem: leaf('11', [LDAP_V3]) },
    ]
    const plans = planCrlSourceProposals({ certificates: certs, editions: editions(), allowedHosts: HOSTS, now: NOW })
    const e1 = plans.find(p => p.authorityVersionId === E1)!
    expect(e1.url).toBe(LDAP_V3)
    expect(e1.evidence.source).toBe('system')
    expect(e1.evidence.certificates.map(c => c.id)).toEqual(['a1', 'd1'])
    expect(e1.evidence.certificates[0].fingerprintSha256).toMatch(/^[a-f0-9]{64}$/)
    // The company-bound row does not leak into another company's edition.
    expect(plans.find(p => p.authorityVersionId === E2)!.evidence.certificates.map(c => c.id)).toEqual(['a1'])
  })
  it('refuses disallowed DN, disallowed host, foreign-CA signatures and already published sources', () => {
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'evil-dn', companyId: null, pem: leaf('20', [LDAP_EVIL]) },
      { table: 'platform_actor_certificates', id: 'evil-host', companyId: null, pem: leaf('21', [LDAP_OTHER_HOST]) },
      { table: 'platform_actor_certificates', id: 'forged', companyId: null, pem: leaf('22', [LDAP_V3], otherCaKeys.privateKey) },
    ]
    expect(planCrlSourceProposals({ certificates: certs, editions: editions(), allowedHosts: HOSTS, now: NOW })).toEqual([])
    const ok: PublicCertificateRecord[] = [{ table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('23', [LDAP_V3]) }]
    const published = editions().map(e => ({ ...e, crlUrls: [LDAP_V3] }))
    expect(planCrlSourceProposals({ certificates: ok, editions: published, allowedHosts: HOSTS, now: NOW })).toEqual([])
    expect(otherCaPem).toContain('BEGIN CERTIFICATE')
  })
  it('a URI that is not a CDP of a cited certificate is refused before the RPC', () => {
    const certs: PublicCertificateRecord[] = [{ table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('30', [LDAP_V3]) }]
    const [plan] = planCrlSourceProposals({ certificates: certs, editions: editions(), allowedHosts: HOSTS, now: NOW })
    const forged: PlannedCrlSource = { ...plan, url: 'https://sodir01.expisoft.se/not-in-any-certificate.crl' }
    expect(() => assertPlanBackedByCertificates(forged, certs, HOSTS)).toThrow('crl_source_url_not_in_certificate')
    expect(() => assertPlanBackedByCertificates({ ...plan, url: LDAP_OTHER_HOST }, certs, HOSTS)).toThrow('crl_source_url_not_allowed')
  })
})

describe('runCrlSourceProposalJob', () => {
  it('proposes as the fixed system actor and is idempotent across runs', async () => {
    const store = new Map<string, string>()
    const proposals: PlannedCrlSource[] = []
    const port: CrlSourceProposalPort = {
      listCertificates: async () => [{ table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('40', [LDAP_V3]) }],
      listEditions: async () => editions().slice(0, 1),
      propose: async plan => { proposals.push(plan); const k = `${plan.authorityVersionId}|${plan.url}`; if (!store.has(k)) store.set(k, `p${store.size}`); return store.get(k)! },
    }
    expect(await runCrlSourceProposalJob({ port, allowedHosts: HOSTS, now: NOW })).toEqual({ planned: 1, proposed: 1, failed: 0 })
    await runCrlSourceProposalJob({ port, allowedHosts: HOSTS, now: NOW })
    expect(store.size).toBe(1)
    expect(isSystemAccountId(CRL_SOURCE_SYSTEM_ACTOR_ID)).toBe(true)
  })
})
