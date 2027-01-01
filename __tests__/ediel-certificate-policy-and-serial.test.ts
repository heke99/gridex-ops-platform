// Fel-ID: A-CERT-POLICY, A-CERT-SERIAL. Synthetic certificates generated per run.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { checkSvkCertificatePolicy } from '@/lib/ediel/security/certificatePolicy'
import { recipientMatchesProfile } from '@/lib/ediel/transport/smime'

const dir = mkdtempSync(join(tmpdir(), 'ediel-cert-policy-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const cert = (key: string, extra: string[] = []) => execFileSync('openssl', ['req', '-x509', '-newkey', key, '-nodes', '-keyout', join(dir, 'k.pem'), '-days', '2', '-subj', '/CN=Synthetic policy', ...extra],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const policy = ['-addext', 'certificatePolicies=1.2.752.54.9.2.16.1']

describe('checkSvkCertificatePolicy', () => {
  it('accepts RSA 2048 with the Svk policy OID in production', () => {
    expect(checkSvkCertificatePolicy(cert('rsa:2048', policy), { requirePolicyOid: true })).toEqual({ ok: true })
  })
  it('holds a production certificate without the policy OID or with another OID', () => {
    expect(checkSvkCertificatePolicy(cert('rsa:2048'), { requirePolicyOid: true })).toEqual({ ok: false, code: 'certificate_policy_oid_missing' })
    expect(checkSvkCertificatePolicy(cert('rsa:2048', ['-addext', 'certificatePolicies=1.2.752.54.9.2.16.2']), { requirePolicyOid: true })).toEqual({ ok: false, code: 'certificate_policy_oid_missing' })
  })
  it('requires the policy of the issuing CA: EDIEL CA v3 uses its own', () => {
    const v3 = (oid: string, subject = '/C=SE/O=Expisoft AB/CN=EDIEL CA v3') => checkSvkCertificatePolicy(
      cert('rsa:2048', ['-subj', subject, '-addext', `certificatePolicies=1.2.752.54.9.2.16.${oid}`]), { requirePolicyOid: true })
    expect(v3('2')).toEqual({ ok: true })
    expect(v3('1')).toEqual({ ok: false, code: 'certificate_policy_oid_missing' })
    expect(v3('2', '/C=SE/O=Steria AB/CN=EDIEL CA v2')).toEqual({ ok: false, code: 'certificate_policy_oid_missing' })
  })
  it('holds keys other than RSA 2048/4096', () => {
    expect(checkSvkCertificatePolicy(cert('rsa:3072', policy), { requirePolicyOid: true })).toEqual({ ok: false, code: 'certificate_policy_key_not_rsa_2048_or_4096' })
    expect(checkSvkCertificatePolicy(cert('ec', ['-pkeyopt', 'ec_paramgen_curve:prime256v1', ...policy]), { requirePolicyOid: true })).toEqual({ ok: false, code: 'certificate_policy_key_not_rsa_2048_or_4096' })
  })
  it('does not require the OID outside production', () => {
    expect(checkSvkCertificatePolicy(cert('rsa:2048'), { requirePolicyOid: false })).toEqual({ ok: true })
  })
})

describe('recipientMatchesProfile (CERT-SERIAL)', () => {
  const issuerA = [{ type: '2.5.4.3', value: 'Synthetic CA A' }], issuerB = [{ type: '2.5.4.3', value: 'Synthetic CA B' }]
  const profile = { certificate: { issuer: { attributes: issuerA } }, serialNumber: '00AB12' } as unknown as Parameters<typeof recipientMatchesProfile>[1]
  it('matches on issuer and serial together, tolerating leading zeros and case', () => {
    expect(recipientMatchesProfile({ issuer: issuerA, serialNumber: 'ab12' }, profile)).toBe(true)
  })
  it('refuses the same serial from another issuer', () => {
    expect(recipientMatchesProfile({ issuer: issuerB, serialNumber: 'ab12' }, profile)).toBe(false)
    expect(recipientMatchesProfile({ serialNumber: 'ab12' }, profile)).toBe(false)
  })
})
