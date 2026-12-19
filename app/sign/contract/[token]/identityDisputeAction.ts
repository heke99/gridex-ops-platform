'use server'

import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { disputeSigningIdentity, signingIdentityDisputeFailureCode } from '@/lib/customer-contracts/signingIdentity'

// 6B: the "Stämmer inte" button next to the masked personal number. The token
// alone decides the company and contract (in the database), where the contract
// moves to signature_failed; the result page is the signing page, which shows
// "Signeringen misslyckades" only when the link is revoked.

function firstForwardedIp(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim()
  return first || null
}

export async function disputeSigningIdentityAction(formData: FormData) {
  const token = String(formData.get('token') ?? '').trim().toLowerCase()
  const requestHeaders = await headers()
  const ipAddress = firstForwardedIp(requestHeaders.get('x-forwarded-for')) ?? requestHeaders.get('x-real-ip')?.trim() ?? null
  try {
    await disputeSigningIdentity({
      token,
      reasonCode: String(formData.get('identity_dispute_reason') ?? ''),
      comment: typeof formData.get('identity_dispute_comment') === 'string' ? String(formData.get('identity_dispute_comment')) : null,
      ipAddress,
      userAgent: requestHeaders.get('user-agent'),
    })
  } catch (error) {
    unstable_rethrow(error)
    const code = signingIdentityDisputeFailureCode(error)
    console.error('[contract-signing] identity_dispute_failed', { code })
    const reason = code === 'signature_identity_dispute_comment_required' ? 'comment_required' : 'failed'
    redirect(`/sign/contract/${encodeURIComponent(token)}?identity=${reason}`)
  }
  redirect(`/sign/contract/${encodeURIComponent(token)}?identity=disputed`)
}
