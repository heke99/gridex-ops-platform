'use server'

import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { SignatureEvidenceSecretMissingError, evidenceIpHashStrict, signatureEvidenceSecretDiagnostic } from '@/lib/security/signatureEvidence'
import { IdentityChangeError, decideIdentityChangeByToken } from '@/lib/customer-service/identityChange'

function firstForwardedIp(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim()
  return first || null
}

/** The customer's explicit decision. Opening the link alone never changes anything. */
export async function decideIdentityChangeAction(formData: FormData) {
  const token = String(formData.get('token') ?? '').trim().toLowerCase()
  const decision = formData.get('decision') === 'approve' ? 'approve' : 'reject'
  const requestHeaders = await headers()
  const ip = firstForwardedIp(requestHeaders.get('x-forwarded-for')) ?? requestHeaders.get('x-real-ip')?.trim() ?? null
  // 6B: the evidence secret is mandatory; without it nothing is decided (presence-only log).
  let ipHash: string | null
  try {
    ipHash = evidenceIpHashStrict(ip)
  } catch (error) {
    if (!(error instanceof SignatureEvidenceSecretMissingError)) throw error
    console.error('[identity-change] evidence secret unavailable', signatureEvidenceSecretDiagnostic())
    redirect(`/confirm/identity/${encodeURIComponent(token)}?result=evidence_unavailable`)
  }
  let outcome: string
  try {
    outcome = await decideIdentityChangeByToken(token, decision, {
      samePartyConfirmed: formData.get('confirm_same_party') === 'yes',
      ipHash,
      userAgent: requestHeaders.get('user-agent'),
    })
  } catch (error) {
    if (error instanceof IdentityChangeError) outcome = error.code
    else throw error
  }
  redirect(`/confirm/identity/${encodeURIComponent(token)}?result=${encodeURIComponent(outcome)}`)
}
