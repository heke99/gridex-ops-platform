'use server'

import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { finalizeOnlineContractSignature, loadOnlineSignatureReceipt, onlineSignatureFailureCode } from '@/lib/customer-contracts/onlineSigning'
import { acknowledgeSigningSalesChannel } from '@/lib/customer-contracts/salesChannelStore'
import { signingRefusalReason } from '@/lib/customer-contracts/signingRefusal'
import { TemplateSigningChoiceError } from '@/lib/customer-contracts/templateSigningChoices'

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
  // A link with a frozen contract document posts its checkbox keys and the document hash it showed.
  const contractDocumentSha256 = typeof formData.get('contract_document_sha256') === 'string'
    ? String(formData.get('contract_document_sha256')).trim().toLowerCase()
    : null
  const contractCheckboxes = formData.getAll('contract_checkbox').filter((value): value is string => typeof value === 'string')

  // N37: what the page showed and the customer agreed to, stored before the signature.
  const acknowledged = await acknowledgeSigningSalesChannel(token, formData)
  if (!acknowledged.ok) redirect(`/sign/contract/${token}?error=${acknowledged.reason === 'consent' ? 'digital_form_consent' : 'not_signed'}`)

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
      contractDocumentSha256,
      contractCheckboxes,
    })
  } catch (error) {
    unstable_rethrow(error)
    // A box the customer must tick (or a changed document): nothing was signed or stored.
    if (error instanceof TemplateSigningChoiceError) {
      redirect(`/sign/contract/${token}?error=contract_checkbox&reason=${encodeURIComponent(error.code)}${error.checkboxKey ? `&checkbox=${encodeURIComponent(error.checkboxKey)}` : ''}`)
    }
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
      const reason = receipt.read ? signingRefusalReason(error) : null
      redirect(`/sign/contract/${token}?error=${receipt.read ? 'not_signed' : 'outcome_unknown'}${reason ? `&reason=${reason}` : ''}`)
    }
  }

  redirect(`/sign/contract/${token}?signed=1`)
}
