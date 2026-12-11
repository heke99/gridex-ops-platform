// masterplan: TR-09, AT-TR-09
// Fel-ID: G2-TLS-KLARTEXT, M-10 (LDAP-CDP för EDIEL CA v2/v3), A-CERT-SERIAL (nyckelcache), steg 4 spår B (proaktiv
// mottagarcertifikatsuppdatering, openssl-kontroll, adminåtgärd). Synthetic material only.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import forge from 'node-forge'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const io = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], rpc: vi.fn(), calls: [] as string[][] }))
vi.mock('@/lib/supabase/service', () => {
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    for (const name of ['select', 'in', 'eq', 'or', 'not']) c[name] = (...args: unknown[]) => { io.calls.push([name, ...args.map(String)]); return c }
    c.limit = async () => ({ data: io.rows, error: null })
    return c
  }
  return { supabaseService: { from: () => chain(), rpc: io.rpc } }
})

import { missingRecipientCertificatePlaintextApplies, recipientCertificatePresent, recordPlaintextNoCertificateAlarm } from '@/lib/ediel/security/recipientCertificatePlaintext'
import { clearInboundPrivateKeyCache, loadInboundPrivateCertificates } from '@/lib/ediel/security/privateCertificateStore'
import { refreshExpiringRecipientCertificates, selectExpiringRecipients } from '@/lib/ediel/certificates/proactiveRecipientRefresh'
import { opensslRuntimeStatus } from '@/lib/ediel/security/opensslRuntime'
import { decideTrustEdition, proposeTrustEdition, readTrustAdminOverview } from '@/lib/ediel/security/trustAdmin'

const dir = mkdtempSync(join(tmpdir(), 'ediel-track-b-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => { io.rows = []; io.calls = []; io.rpc.mockReset() })
const company = '50000000-0000-4000-8000-000000000001', actor = '50000000-0000-4000-8000-000000000002'

describe('G2-TLS-KLARTEXT', () => {
  const base = { environment: 'production', messageFamily: 'PRODAT', hasTransportException: false, hasControlledBinding: false, certificatePresent: false }
  it('sends production PRODAT in plaintext (with alarm) only when no receiver certificate exists', () => {
    expect(missingRecipientCertificatePlaintextApplies(base)).toBe(true)
    expect(missingRecipientCertificatePlaintextApplies({ ...base, certificatePresent: true })).toBe(false)
    expect(missingRecipientCertificatePlaintextApplies({ ...base, environment: 'test' })).toBe(false)
    expect(missingRecipientCertificatePlaintextApplies({ ...base, messageFamily: 'UTILTS' })).toBe(false)
    expect(missingRecipientCertificatePlaintextApplies({ ...base, hasTransportException: true })).toBe(false)
    expect(missingRecipientCertificatePlaintextApplies({ ...base, hasControlledBinding: true })).toBe(false)
  })
  it('presence: route-bound certificate or unknown receiver never downgrades; rows are tenant-filtered', async () => {
    expect(await recipientCertificatePresent({ companyId: company, receiverEdielId: '12345', routeCertificateId: 'x' })).toBe(true)
    expect(await recipientCertificatePresent({ companyId: company, receiverEdielId: null, routeCertificateId: null })).toBe(true)
    expect(await recipientCertificatePresent({ companyId: company, receiverEdielId: '12345', routeCertificateId: null })).toBe(false)
    expect(io.calls).toContainEqual(['or', `company_id.eq.${company},and(company_id.is.null,scope.eq.platform_shared)`])
    // A certificate in any environment counts, like the database predicate (20261208830000).
    expect(io.calls.some(call => call[0] === 'eq' && call[1] === 'environment')).toBe(false)
    io.rows = [{ id: 'c' }]
    expect(await recipientCertificatePresent({ companyId: company, receiverEdielId: '12345', routeCertificateId: null })).toBe(true)
  })
  it('writes the alarm through the protected RPC and fails when it is not recorded', async () => {
    io.rpc.mockResolvedValueOnce({ data: 'alarm-id', error: null })
    expect(await recordPlaintextNoCertificateAlarm({ companyId: company, environment: 'production', messageId: actor, receiverEdielId: '12345' })).toBe('alarm-id')
    expect(io.rpc).toHaveBeenCalledWith('gridex_ediel_plaintext_alarm_record_v1', expect.objectContaining({ p_company_id: company, p_receiver_ediel_id: '12345' }))
    io.rpc.mockResolvedValueOnce({ data: null, error: null })
    await expect(recordPlaintextNoCertificateAlarm({ companyId: company, environment: 'production', messageId: actor, receiverEdielId: '12345' })).rejects.toThrow('not_recorded')
  })
})

describe('decryption key cache (issuer + serial)', () => {
  function p12(serial: string) {
    const key = join(dir, `${serial}.key`), cert = join(dir, `${serial}.pem`), out = join(dir, `${serial}.p12`)
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-set_serial', `0x${serial}`, '-subj', '/CN=Synthetic inbound'], { stdio: 'ignore' })
    execFileSync('openssl', ['pkcs12', '-export', '-inkey', key, '-in', cert, '-out', out, '-passout', 'pass:synthetic', '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1'], { stdio: 'ignore' })
    return readFileSync(out).toString('base64')
  }
  it('decodes only the P12 whose stored serial matches the CMS recipient, and reuses it from cache', async () => {
    process.env.SYNTHETIC_P12_A = p12('0A11'); process.env.SYNTHETIC_P12_B = p12('0B22'); process.env.SYNTHETIC_P12_PASSWORD = 'synthetic'
    io.rows = [
      { id: 'a', company_id: company, serial_number: '0A11', usage: 'inbound_private', status: 'active', p12_secret_reference: 'env:SYNTHETIC_P12_A', p12_password_secret_ref: 'env:SYNTHETIC_P12_PASSWORD' },
      { id: 'b', company_id: company, serial_number: '0B22', usage: 'inbound_private', status: 'active', p12_secret_reference: 'env:SYNTHETIC_P12_B', p12_password_secret_ref: 'env:SYNTHETIC_P12_PASSWORD' },
    ]
    clearInboundPrivateKeyCache()
    const spy = vi.spyOn(forge.pkcs12, 'pkcs12FromAsn1')
    const first = await loadInboundPrivateCertificates({ companyId: company, recipientSerials: ['b22'] })
    expect(first.profiles.map(p => p.id)).toEqual(['b'])
    expect(spy).toHaveBeenCalledTimes(1)
    const second = await loadInboundPrivateCertificates({ companyId: company, recipientSerials: ['0B22'] })
    expect(second.profiles[0]).toBe(first.profiles[0])
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
    delete process.env.SYNTHETIC_P12_A; delete process.env.SYNTHETIC_P12_B; delete process.env.SYNTHETIC_P12_PASSWORD
  })
})

describe('proactive receiver certificate refresh', () => {
  const now = new Date('2026-12-08T00:00:00Z')
  it('selects receivers whose latest certificate expires within 30 days', () => {
    const due = selectExpiringRecipients([
      { company_id: 'c', owner_ediel_id: 'soon', valid_to: '2026-12-20T00:00:00Z', environment: 'production' },
      { company_id: 'c', owner_ediel_id: 'renewed', valid_to: '2026-12-20T00:00:00Z', environment: 'production' },
      { company_id: 'c', owner_ediel_id: 'renewed', valid_to: '2027-12-20T00:00:00Z', environment: 'production' },
      { company_id: 'c', owner_ediel_id: 'later', valid_to: '2027-06-01T00:00:00Z', environment: 'production' },
    ], now)
    expect(due.map(d => d.edielId)).toEqual(['soon'])
  })
  it('refreshes the matching grid owner once and reports receivers without an owner', async () => {
    const refreshGridOwner = vi.fn(async () => undefined)
    const result = await refreshExpiringRecipientCertificates({ now, ports: {
      listRecipientCertificates: async () => [
        { company_id: 'c', owner_ediel_id: 'a', valid_to: '2026-12-10T00:00:00Z', environment: 'production' },
        { company_id: 'c', owner_ediel_id: 'a', valid_to: '2026-12-11T00:00:00Z', environment: 'test' },
        { company_id: 'c', owner_ediel_id: 'x', valid_to: '2026-12-12T00:00:00Z', environment: 'production' }],
      findGridOwnerId: async (_c, e) => e === 'a' ? 'grid-a' : null, refreshGridOwner } })
    expect(refreshGridOwner).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ due: 3, refreshed: 1, skipped: 1, errors: [] })
  })
})

describe('openssl runtime probe', () => {
  it('reports availability and a missing binary', async () => {
    expect(await opensslRuntimeStatus(async () => ({ stdout: 'OpenSSL 3.0.13 30 Jan 2024' }))).toEqual({ available: true, version: 'OpenSSL 3.0.13 30 Jan 2024' })
    expect(await opensslRuntimeStatus(async () => { throw new Error('ENOENT') })).toEqual({ available: false, code: 'openssl_runtime_missing' })
    expect((await opensslRuntimeStatus()).available).toBe(true)
  })
})

describe('trust admin action', () => {
  const proposal = { environment: 'production' as const, receiverEdielId: '12345', registerVersion: 'v1', originalReference: 'r', legalAuthorityReference: 'l',
    processAuthorityReference: 'p', ownerRegisterReference: 'o', validFrom: '2026-12-08T00:00:00Z', validTo: '2027-12-08T00:00:00Z',
    recipientFingerprints: ['a'.repeat(64)], anchors: ['-----BEGIN CERTIFICATE-----\nX\n-----END CERTIFICATE-----'], intermediates: [],
    crls: ['-----BEGIN X509 CRL-----\nX\n-----END X509 CRL-----'], crlDistributionPoints: ['https://crl.synthetic.example.invalid/ca.crl'] }
  it('passes the actor and register bytes to the four-eyes RPC', async () => {
    io.rpc.mockResolvedValueOnce({ data: '50000000-0000-4000-8000-000000000009', error: null })
    await proposeTrustEdition({ companyId: company, actorUserId: actor, proposal, originalRegister: new Uint8Array([1, 2]) })
    expect(io.rpc).toHaveBeenCalledWith('gridex_ediel_certificate_trust_propose_v2', expect.objectContaining({ p_actor_user_id: actor, p_original_register: '\\x0102' }))
  })
  it('refuses invalid material before any RPC', async () => {
    await expect(proposeTrustEdition({ companyId: company, actorUserId: actor, proposal: { ...proposal, crlDistributionPoints: ['http://insecure.example.invalid/x'] }, originalRegister: new Uint8Array([1]) })).rejects.toThrow()
    await expect(proposeTrustEdition({ companyId: company, actorUserId: actor, proposal: { ...proposal, validTo: '2026-01-01T00:00:00Z' }, originalRegister: new Uint8Array([1]) })).rejects.toThrow()
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('accepts an LDAP CDP only for the approved Ediel CA DNs and only when that CA is in the edition (M-10)', async () => {
    const ca = (subj: string, name: string) => {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.pem`), '-days', '2', '-subj', subj], { stdio: 'ignore' })
      return readFileSync(join(dir, `${name}.pem`), 'utf8')
    }
    const v3 = ca('/C=SE/O=Expisoft AB/CN=EDIEL CA v3', 'ediel-v3'), other = ca('/C=SE/O=Other AB/CN=Other CA', 'other')
    const ldapV3 = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    io.rpc.mockResolvedValue({ data: '50000000-0000-4000-8000-000000000009', error: null })
    await proposeTrustEdition({ companyId: company, actorUserId: actor, proposal: { ...proposal, anchors: [v3], crlDistributionPoints: [ldapV3] }, originalRegister: new Uint8Array([1]) })
    expect(io.rpc).toHaveBeenCalledTimes(1)
    io.rpc.mockClear()
    for (const bad of [
      { anchors: [other], crlDistributionPoints: [ldapV3] },
      { anchors: [v3], crlDistributionPoints: ['ldap://sodir01.expisoft.se:389/cn=Other CA,o=Other AB,c=SE?certificateRevocationList;binary?'] },
      { anchors: [v3], crlDistributionPoints: [ldapV3.replace(';binary', '')] },
      { anchors: [v3], crlDistributionPoints: [ldapV3.replace(':389', ':636')] },
      { anchors: [v3], crlDistributionPoints: [ldapV3.replace('ldap:', 'ldaps:')] },
      { anchors: [v3], crlDistributionPoints: [ldapV3.replace('ldap://', 'ldap://anon@')] },
    ]) await expect(proposeTrustEdition({ companyId: company, actorUserId: actor, proposal: { ...proposal, ...bad }, originalRegister: new Uint8Array([1]) })).rejects.toThrow()
    expect(io.rpc).not.toHaveBeenCalled()
  })
  it('routes approve/reject and propagates RPC errors from the overview', async () => {
    io.rpc.mockResolvedValue({ data: null, error: null })
    await decideTrustEdition({ actorUserId: actor, proposalId: actor, decision: 'approve' })
    await decideTrustEdition({ actorUserId: actor, proposalId: actor, decision: 'reject' })
    expect(io.rpc.mock.calls.map(c => c[0])).toEqual(['gridex_ediel_certificate_trust_approve_v2', 'gridex_ediel_certificate_trust_reject_v2'])
    io.rpc.mockResolvedValueOnce({ data: null, error: new Error('ediel_certificate_trust_config_actor_not_authorized') })
    await expect(readTrustAdminOverview({ companyId: company, actorUserId: actor })).rejects.toThrow('not_authorized')
  })
})
