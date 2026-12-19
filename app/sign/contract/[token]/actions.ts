'use server'

import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { finalizeOnlineContractSignature, loadOnlineSignatureReceipt, onlineSignatureFailureCode } from '@/lib/customer-contracts/onlineSigning'

function firstForwardedIp(value: string | null): string | null {
  if (!value) return null
  const first = value.split(',')[0]?.trim()
  return first || null
}

export async function signContractAction(formData: FormData) {
  const token = String(formData.get('token') ?? '').trim().toLowerCase()
  const requestHeaders = await headers()
  const ipAddress =
    firstForwardedIp(requestHeaders.get('x-forwarded-for')) ??
    requestHeaders.get('x-real-ip')?.trim() ??
    null
  const userAgent = requestHeaders.get('user-agent')

  try {
    await finalizeOnlineContractSignature({
      token,
      ipAddress,
      userAgent,
      powerOfAttorneyAccepted: formData.get('power_of_attorney_accepted') === 'yes',
      powerOfAttorneyTermsVersion: String(formData.get('power_of_attorney_terms_version') ?? ''),
      dynamicPriceConsentAccepted: formData.get('dynamic_price_consent') === 'yes',
      dynamicPriceRiskVersion: String(formData.get('dynamic_price_risk_version') ?? ''),
      earlyStartRequested: formData.get('early_start_requested') === 'yes',
      earlyStartTextVersion: typeof formData.get('early_start_text_version') === 'string' ? String(formData.get('early_start_text_version')) : null,
    })
  } catch (error) {
    unstable_rethrow(error)
    // The signature may already be committed (e.g. a double click, or only the
    // confirmation e-mail failed afterwards); only report failure when it is not.
    // An unreadable receipt leaves the outcome unknown: it must not be shown as
    // a verified refusal (OPS-1711-74). The customer re-reads the same link.
    const receipt = await loadOnlineSignatureReceipt(token).then(
      (value) => ({ read: true as const, value }),
      () => ({ read: false as const, value: null }),
    )
    if (!receipt.value?.signed_at) {
      console.error('[contract-signing] finalize_failed', {
        code: onlineSignatureFailureCode(error),
        receiptRead: receipt.read,
      })
      redirect(`/sign/contract/${token}?error=${receipt.read ? 'not_signed' : 'outcome_unknown'}`)
    }
  }

  redirect(`/sign/contract/${token}?signed=1`)
}
