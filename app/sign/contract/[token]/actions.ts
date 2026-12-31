'use server'

import { readSwitchStartBasis } from '@/lib/customer-contracts/receiptSwitchStart'
import { readPaymentOrder } from '@/components/website/WebsitePaymentOrder'
import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { PRODUCTION_OFFERS_CLOSED } from '@/lib/production/offerGate'
import { INVOICE_FEE_REFUSAL_CODE } from '@/lib/customer-contracts/invoiceFeeRule'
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

  // The unchecked box submits nothing. Ignore malformed or duplicate choices.
  const choices = formData.getAll('early_start_request')
  const version = choices.length === 1 && typeof choices[0] === 'string' && /^[1-9][0-9]*$/.test(choices[0])
    ? Number(choices[0]) : null
  const methods = formData.getAll('requested_metering_method')
  const method = methods.length === 1 ? methods[0] : null
  let waiting = false
  try {
    const result = await finalizeOnlineContractSignature({
      token,
      switchStartBasis: readSwitchStartBasis(formData),
      orderConfirmation: readPaymentOrder(formData),
      ipAddress,
      userAgent,
      requestedMeteringMethod: method === 'Z03' || method === 'Z04' ? method : null,
      earlyStartVersion: Number.isSafeInteger(version) ? version : null,
      powerOfAttorneyAccepted: formData.get('power_of_attorney_accepted') === 'yes',
      powerOfAttorneyTermsVersion: String(formData.get('power_of_attorney_terms_version') ?? ''),
      companySigner: formData.has('company_signer_name') ? {
        name: String(formData.get('company_signer_name')), role: String(formData.get('company_signer_role') ?? ''),
        confirmed: formData.get('company_signer_confirmed') === 'yes',
      } : null,
      dynamicPriceConsentAccepted: formData.get('dynamic_price_consent') === 'yes',
      dynamicPriceRiskVersion: String(formData.get('dynamic_price_risk_version') ?? ''),
    })
    // Sidan läser själv att godkännandet är sparat och att avtalet väntar.
    waiting = result?.waiting === true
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
      const code = onlineSignatureFailureCode(error)
      console.error('[contract-signing] finalize_failed', {
        code,
        receiptRead: receipt.read,
      })
      // Only a verified pending receipt supplies the tenant and request. Never
      // attach an unknown outcome to a company or change the customer's result.
      if (code === 'signature_finalization_failed' && receipt.value) {
        try {
          const { recordSigningFailure } = await import('@/lib/ops/contractHealth')
          await recordSigningFailure(receipt.value)
        } catch {
          console.error('[contract-signing] failure_record_unavailable')
        }
      }
      redirect(`/sign/contract/${token}?error=${!receipt.read ? 'outcome_unknown' : code === 'signature_switch_date_unconfirmed' ? 'review_start' : code === PRODUCTION_OFFERS_CLOSED ? 'offer_closed' : code === INVOICE_FEE_REFUSAL_CODE ? 'new_agreement_needed' : 'not_signed'}`)
    }
  }

  redirect(waiting ? `/sign/contract/${token}` : `/sign/contract/${token}?signed=1`)
}
