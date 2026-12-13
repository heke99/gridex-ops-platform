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

function cert(opts: { subject: forge.pki.CertificateField[]; issuer: forge.pki.CertificateField[]; signer: forge.pki.rsa.PrivateKey; ca?: boolean; cdp?: string[]; serial: string
  notBefore?: Date; notAfter?: Date; rawCdpHex?: string }) {
  const c = forge.pki.createCertificate()
  c.publicKey = opts.ca ? (opts.signer === caKeys.privateKey ? caKeys.publicKey : otherCaKeys.publicKey) : leafKeys.publicKey
  c.serialNumber = opts.serial
  c.validity.notBefore = opts.notBefore ?? new Date('2026-01-01T00:00:00Z'); c.validity.notAfter = opts.notAfter ?? new Date('2028-01-01T00:00:00Z')
  c.setSubject(opts.subject); c.setIssuer(opts.issuer)
  const ext: object[] = [{ name: 'basicConstraints', cA: Boolean(opts.ca) }]
  if (opts.cdp?.length) ext.push({ name: 'cRLDistributionPoints', altNames: opts.cdp.map(value => ({ type: 6, value })) })
  if (opts.rawCdpHex) ext.push({ id: '2.5.29.31', value: forge.util.hexToBytes(opts.rawCdpHex) })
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

describe('planCrlSourceProposals: unusable and malformed certificates', () => {
  const at = (serial: string, cdp: string[], extra: { notBefore?: Date; notAfter?: Date; rawCdpHex?: string } = {}) =>
    cert({ subject: [{ name: 'commonName', value: `leaf ${serial}` }], issuer: CA_NAME, signer: caKeys.privateKey, cdp, serial, ...extra })
  it('expired, not-yet-valid and stored revoked/invalid leaves are never proposed', () => {
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'expired', companyId: null, pem: at('50', [LDAP_V3], { notBefore: new Date('2025-01-01T00:00:00Z'), notAfter: new Date('2026-06-01T00:00:00Z') }) },
      { table: 'platform_actor_certificates', id: 'future', companyId: null, pem: at('51', [LDAP_V3], { notBefore: new Date('2027-01-01T00:00:00Z') }) },
      { table: 'ediel_certificate_directory_cache', id: 'revoked', companyId: null, pem: at('52', [LDAP_V3]), status: 'revoked' },
      { table: 'platform_actor_certificates', id: 'invalid', companyId: null, pem: at('53', [LDAP_V3]), status: 'invalid' },
      { table: 'platform_actor_certificates', id: 'stored-expired', companyId: null, pem: at('54', [LDAP_V3]), status: 'expired' },
    ]
    expect(planCrlSourceProposals({ certificates: certs, editions: editions(), allowedHosts: HOSTS, now: NOW })).toEqual([])
    const usable: PublicCertificateRecord = { table: 'platform_actor_certificates', id: 'ok', companyId: null, pem: at('55', [LDAP_V3]), status: 'valid' }
    const plans = planCrlSourceProposals({ certificates: [...certs, usable], editions: editions().slice(0, 1), allowedHosts: HOSTS, now: NOW })
    expect(plans.map(p => p.evidence.certificates.map(c => c.id))).toEqual([['ok']])
  })
  it('a certificate with a malformed CDP extension is skipped and does not abort the job', async () => {
    // A CDP whose outer SEQUENCE uses a non-minimal 5-byte length: OpenSSL accepts it (checkIssued and verify
    // pass), the bounded DER walker refuses it (cert_der_length_invalid). Before the per-certificate guard this
    // threw out of the planner and aborted the whole job.
    const uri = Buffer.from(LDAP_V3, 'latin1')
    const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag, 0x81, body.length]), body])
    const dp = tlv(0x30, tlv(0xa0, tlv(0xa0, tlv(0x86, uri))))
    const malformed = at('60', [], { rawCdpHex: Buffer.concat([Buffer.from([0x30, 0x85, 0, 0, 0, 0, dp.length]), dp]).toString('hex') })
    const good = at('61', [LDAP_V3])
    const certificates: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'malformed', companyId: null, pem: malformed },
      { table: 'platform_actor_certificates', id: 'good', companyId: null, pem: good },
    ]
    const proposed: PlannedCrlSource[] = []
    const port: CrlSourceProposalPort = {
      listCertificates: async () => certificates, listEditions: async () => editions().slice(0, 1),
      propose: async plan => { proposed.push(plan); return 'p1' },
    }
    expect(await runCrlSourceProposalJob({ port, allowedHosts: HOSTS, now: NOW })).toEqual({ planned: 1, submitted: 1, failed: 0 })
    expect(proposed[0].evidence.certificates.map(c => c.id)).toEqual(['good'])
  })
  it('host case variants are one source, also against an already published source', () => {
    // The accepted CDP forms require a lowercase scheme, so only the host can vary in case here.
    const upper = 'ldap://SODIR01.Expisoft.SE:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'lower', companyId: null, pem: at('70', [LDAP_V3]) },
      { table: 'platform_actor_certificates', id: 'upper', companyId: null, pem: at('71', [upper]) },
    ]
    const plans = planCrlSourceProposals({ certificates: certs, editions: editions().slice(0, 1), allowedHosts: HOSTS, now: NOW })
    expect(plans).toHaveLength(1)
    expect(plans[0].evidence.certificates.map(c => c.id)).toEqual(['lower', 'upper'])
    expect(() => assertPlanBackedByCertificates(plans[0], certs, HOSTS)).not.toThrow()
    const published = editions().slice(0, 1).map(e => ({ ...e, crlUrls: [upper] }))
    expect(planCrlSourceProposals({ certificates: certs, editions: published, allowedHosts: HOSTS, now: NOW })).toEqual([])
  })
})

describe('planCrlSourceProposals: LDAP CDP canonical form', () => {
  const at = (serial: string, cdp: string[]) =>
    cert({ subject: [{ name: 'commonName', value: `leaf ${serial}` }], issuer: CA_NAME, signer: caKeys.privateKey, cdp, serial })
  it('proposes an LDAP CDP without explicit :389 or with a %20-encoded DN in its canonical form, once', () => {
    const noPort = 'ldap://sodir01.expisoft.se/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    const encoded = 'ldap://sodir01.expisoft.se:389/cn=EDIEL%20CA%20v3,o=Expisoft%20AB,c=SE?certificateRevocationList;binary?'
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'no-port', companyId: null, pem: at('80', [noPort]) },
      { table: 'platform_actor_certificates', id: 'encoded', companyId: null, pem: at('81', [encoded]) },
    ]
    const plans = planCrlSourceProposals({ certificates: certs, editions: editions().slice(0, 1), allowedHosts: HOSTS, now: NOW })
    expect(plans.map(p => p.url)).toEqual([LDAP_V3])
    expect(plans[0].evidence.certificates.map(c => c.id)).toEqual(['no-port', 'encoded'])
    expect(() => assertPlanBackedByCertificates(plans[0], certs, HOSTS)).not.toThrow()
    // Already published in canonical form: nothing new.
    const published = editions().slice(0, 1).map(e => ({ ...e, crlUrls: [LDAP_V3] }))
    expect(planCrlSourceProposals({ certificates: certs, editions: published, allowedHosts: HOSTS, now: NOW })).toEqual([])
  })
  it('keeps the host allowlist, the port and the approved DN strict after canonicalisation', () => {
    const certs: PublicCertificateRecord[] = [
      { table: 'platform_actor_certificates', id: 'other-host', companyId: null, pem: at('82', ['ldap://evil.example.invalid/cn=EDIEL%20CA%20v3,o=Expisoft%20AB,c=SE?certificateRevocationList;binary?']) },
      { table: 'platform_actor_certificates', id: 'other-port', companyId: null, pem: at('83', ['ldap://sodir01.expisoft.se:636/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?']) },
      { table: 'platform_actor_certificates', id: 'other-dn', companyId: null, pem: at('84', ['ldap://sodir01.expisoft.se/cn=Evil%20CA,o=X,c=SE?certificateRevocationList;binary?']) },
      // An encoded '?' is not decoded into a new query part.
      { table: 'platform_actor_certificates', id: 'encoded-query', companyId: null, pem: at('85', ['ldap://sodir01.expisoft.se/cn=EDIEL CA v3,o=Expisoft AB,c=SE%3FcertificateRevocationList;binary?']) },
      { table: 'platform_actor_certificates', id: 'http', companyId: null, pem: at('86', ['http://sodir01.expisoft.se/ediel.crl']) },
    ]
    expect(planCrlSourceProposals({ certificates: certs, editions: editions().slice(0, 1), allowedHosts: HOSTS, now: NOW })).toEqual([])
  })
})

describe('runCrlSourceProposalJob', () => {
  it('counts a refused or failing propose call as failed and a null answer (already published) as submitted', async () => {
    const certificates: PublicCertificateRecord[] = [{ table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('41', [LDAP_V3]) }]
    const base = { listCertificates: async () => certificates, listEditions: async () => editions() }
    expect(await runCrlSourceProposalJob({ port: { ...base, propose: async () => null }, allowedHosts: HOSTS, now: NOW }))
      .toEqual({ planned: 2, submitted: 2, failed: 0 })
    expect(await runCrlSourceProposalJob({ port: { ...base, propose: async () => { throw new Error('rpc') } }, allowedHosts: HOSTS, now: NOW }))
      .toEqual({ planned: 2, submitted: 0, failed: 2 })
  })
  it('proposes as the fixed system actor and is idempotent across runs', async () => {
    const store = new Map<string, string>()
    const proposals: PlannedCrlSource[] = []
    const port: CrlSourceProposalPort = {
      listCertificates: async () => [{ table: 'platform_actor_certificates', id: 'a1', companyId: null, pem: leaf('40', [LDAP_V3]) }],
      listEditions: async () => editions().slice(0, 1),
      propose: async plan => { proposals.push(plan); const k = `${plan.authorityVersionId}|${plan.url}`; if (!store.has(k)) store.set(k, `p${store.size}`); return store.get(k)! },
    }
    expect(await runCrlSourceProposalJob({ port, allowedHosts: HOSTS, now: NOW })).toEqual({ planned: 1, submitted: 1, failed: 0 })
    // A second run submits the same plan again; the idempotent RPC returns the existing proposal, so the
    // result reports a submitted call, never a new row.
    const second = await runCrlSourceProposalJob({ port, allowedHosts: HOSTS, now: NOW })
    expect(second).toEqual({ planned: 1, submitted: 1, failed: 0 })
    expect(second).not.toHaveProperty('proposed')
    expect(store.size).toBe(1)
    expect(isSystemAccountId(CRL_SOURCE_SYSTEM_ACTOR_ID)).toBe(true)
  })
})
