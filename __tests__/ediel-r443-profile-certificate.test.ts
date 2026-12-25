import { expect, it, vi } from 'vitest'
import {
  outboundRecipientCertificateScopeBlocker,
  routeReceiverSubaddress,
  verifyRequiredRecipientCertificateSet,
} from '@/lib/ediel/security/outboundRecipientCertificate'
import { createSyntheticEdielRecipientFixture } from './helpers/syntheticEdielRecipientFixture'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const owner = {
  companyId: '10000000-0000-4000-8000-000000000001',
  environment: 'test',
  receiverEdielId: '12003',
} as const
const profile = {
  receiver_message_subaddress: ' E73 ',
  receiver_subaddress: 'SHARED',
  receiver_sub_address: 'LEGACY',
}
const target = 'synthetic-e73@example.invalid'
const scope = {
  ...owner,
  certificateEnvironment: owner.environment,
  messageFamily: 'UTILTS',
  businessCode: 'E73',
  smtpTo: target,
}
const certificate = {
  id: 'synthetic-e73',
  company_id: owner.companyId,
  scope: 'tenant_owned',
  environment: owner.environment,
  usage: 'outbound_recipient',
  purpose: 'encryption',
  owner_ediel_id: owner.receiverEdielId,
  owner_subaddress: 'E73',
  message_family: 'UTILTS',
  business_code: 'E73',
  status: 'active',
}

it.each([
  [' E73 ', 'SHARED', 'LEGACY', 'E73'],
  [' E73 ', null, 'LEGACY', 'E73'],
  [' ', ' SHARED ', 'LEGACY', 'SHARED'],
  [null, ' ', ' LEGACY ', 'LEGACY'],
  [null, '', '  ', null],
])('matches the certificate to the effective profile address %s / %s / %s', (message, shared, legacy, expected) => {
  const receiverSubaddress = routeReceiverSubaddress({
    receiver_message_subaddress: message,
    receiver_subaddress: shared,
    receiver_sub_address: legacy,
  })
  expect(receiverSubaddress).toBe(expected)
  for (const owner_subaddress of ['E73', 'SHARED', 'LEGACY']) {
    expect(
      outboundRecipientCertificateScopeBlocker({ ...certificate, owner_subaddress }, { ...scope, receiverSubaddress }),
    ).toBe(owner_subaddress === expected ? null : 'receiver_certificate_subaddress_mismatch')
  }
})

it('preserves tenant, actor, environment and process checks when E73 is selected', () => {
  const receiver = { ...scope, receiverSubaddress: routeReceiverSubaddress(profile) }
  for (const [patch, code] of [
    [{ company_id: '10000000-0000-4000-8000-000000000002' }, 'receiver_certificate_tenant_scope_mismatch'],
    [{ owner_ediel_id: '12004' }, 'receiver_certificate_owner_mismatch'],
    [{ environment: 'production' }, 'receiver_certificate_environment_mismatch'],
    [{ message_family: 'PRODAT', message_type: 'Z01' }, 'receiver_certificate_message_family_mismatch'],
    [{ business_code: 'E74' }, 'receiver_certificate_message_code_mismatch'],
  ] as const) {
    expect(outboundRecipientCertificateScopeBlocker({ ...certificate, ...patch }, receiver)).toBe(code)
  }
})

// Local X.509, signed SAN and CRLs. The same guard is used before S/MIME
// and by route readiness. A conflicting alias cannot select a different leaf.
it('verifies a registered E73 recipient and rejects alternate scopes, wrong SMTP and revocation', async () => {
  const fixture = createSyntheticEdielRecipientFixture({ caCommonName: 'Synthetic E73 CA', subjectAltEmails: [target] })
  try {
    const row = {
      ...certificate,
      public_certificate_pem: fixture.leafPem,
      valid_from: fixture.leaf.validFrom,
      valid_to: fixture.leaf.validTo,
    }
    const authority = {
      ...owner,
      registrationId: 'synthetic-e73-recipient',
      registerVersion: 'synthetic-v1',
      originalReference: 'synthetic://e73/source',
      originalSha256: 'a'.repeat(64),
      authorizationReference: 'synthetic://e73/authorization',
      validFrom: new Date(Date.now() - 60_000).toISOString(),
      validTo: new Date(Date.now() + 86_400_000).toISOString(),
      recipientFingerprints: [fixture.fingerprint],
      anchors: [fixture.anchorPem],
      intermediates: [],
      crls: [fixture.cleanCrl],
    }
    const receiver = { ...scope, receiverSubaddress: routeReceiverSubaddress(profile) }
    const request = { scope: receiver, authority, rows: [row] }
    const leaves = await verifyRequiredRecipientCertificateSet(request)
    expect(leaves).toHaveLength(1)
    expect(leaves[0]).toMatchObject({
      id: certificate.id,
      ownerEdielId: owner.receiverEdielId,
      ownerSubaddress: 'E73',
      fingerprintSha256: fixture.fingerprint,
      trustEvidence: { verified: true },
    })
    for (const owner_subaddress of ['SHARED', 'LEGACY']) {
      await expect(
        verifyRequiredRecipientCertificateSet({ ...request, rows: [{ ...row, owner_subaddress }] }),
      ).rejects.toThrow('receiver_certificate_subaddress_mismatch')
    }
    await expect(
      verifyRequiredRecipientCertificateSet({ ...request, scope: { ...receiver, smtpTo: 'other@example.invalid' } }),
    ).rejects.toThrow('receiver_certificate_smtp_identity_unqualified')
    await expect(
      verifyRequiredRecipientCertificateSet({ ...request, authority: { ...authority, crls: [fixture.revokedCrl] } }),
    ).rejects.toThrow(/pkix_or_fresh_authenticated_crl_failed/)
  } finally {
    fixture.dispose()
  }
})

// r4456: TR.07, TR.15, NY.55. The directory registers the receiver's certificate as PRODAT. It belongs to the mail address.
it('E73 uses the certificate registered as PRODAT when it is for the address, and only then', async () => {
  const fixture = createSyntheticEdielRecipientFixture({ caCommonName: 'Synthetic shared CA', subjectAltEmails: [target] })
  try {
    const row = { ...certificate, id: 'synthetic-prodat', owner_subaddress: 'PRODAT', message_family: 'PRODAT', message_type: 'PRODAT', business_code: null, public_certificate_pem: fixture.leafPem, valid_from: fixture.leaf.validFrom, valid_to: fixture.leaf.validTo }
    const authority = { ...owner, registrationId: 'synthetic-shared', registerVersion: 'synthetic-v1', originalReference: 'synthetic://shared/source', originalSha256: 'a'.repeat(64), authorizationReference: 'synthetic://shared/authorization',
      validFrom: new Date(Date.now() - 60_000).toISOString(), validTo: new Date(Date.now() + 86_400_000).toISOString(), recipientFingerprints: [fixture.fingerprint], anchors: [fixture.anchorPem], intermediates: [], crls: [fixture.cleanCrl] }
    const select = (more: object = {}, smtpTo = target) => verifyRequiredRecipientCertificateSet({ authority, rows: [{ ...row, ...more }], scope: { ...scope, receiverSubaddress: null, smtpTo } })
    expect(await select()).toEqual([expect.objectContaining({ id: 'synthetic-prodat', fingerprintSha256: fixture.fingerprint })])
    await expect(select({}, 'other@example.invalid')).rejects.toThrow('receiver_certificate_smtp_identity_unqualified')
    await expect(select({ message_type: 'Z01' })).rejects.toThrow('receiver_certificate_subaddress_mismatch')
    await expect(select({ message_type: 'Z01', owner_subaddress: null })).rejects.toThrow('receiver_certificate_message_family_mismatch')
    await expect(select({ business_code: 'E66' })).rejects.toThrow('receiver_certificate_message_code_mismatch')
    await expect(select({ company_id: '10000000-0000-4000-8000-000000000002' })).rejects.toThrow('saknas eller är tvetydigt')
  } finally { fixture.dispose() }
})
