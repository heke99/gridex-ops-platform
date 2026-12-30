import React from "react"
import type { OrderTerms, publicWebsiteTerms } from '@/lib/customer-contracts/productionReceiptTerms'

/** Place immediately before the final submit button. The button must say
 * exactly what is being confirmed, even when the solar option is empty. */
export function WebsitePaymentOrder({ terms }: { terms: OrderTerms | ReturnType<typeof publicWebsiteTerms> }) {
  const offer = terms.production_receipt_terms
  const payment = terms.payment_obligation
  return (
    <div className="mb-5 space-y-4 text-sm leading-6">
      {offer && <fieldset className="space-y-3 rounded-2xl border p-4">
        <legend className="px-1 font-bold">El som du matar in på nätet</legend>
        <p className="whitespace-pre-line">{offer.terms_text}</p>
        <p>Villkor {offer.sequence_number}, gäller från {offer.valid_from}.</p>
        {offer.examples && <p>{offer.examples}</p>}
        {"id" in offer && <input type="hidden" name="receipt_version" value={offer.id} />}
        <input type="hidden" name="receipt_sha256" value={offer.sha256} />
        {offer.optional_payment &&
          <label className="flex items-start gap-3">
            <input key={offer.sha256} type="checkbox" name="negative_spot_payment" value="yes" className="mt-1 size-4 shrink-0" />
            <span>{offer.optional_payment}</span>
          </label>}
      </fieldset>}
      <label className="flex items-start gap-3 font-semibold">
        <input key={offer?.sha256 ?? payment.version} type="checkbox" name="payment_obligation" value={payment.version} required className="mt-1 size-4 shrink-0" />
        <span>{payment.text}</span>
      </label>
    </div>
  )
}

/** Use the exact values displayed on this page. Never substitute newer terms. */
export function readPaymentOrder(form: FormData) {
  const one = (key: string) => {
    const values = form.getAll(key)
    if (values.length > 1 || (values.length && typeof values[0] !== 'string')) throw new Error('ambiguous_order')
    return values[0] as string | undefined
  }
  const version = one('payment_obligation')
  const id = one('receipt_version')
  const sha256 = one('receipt_sha256')
  const accepted = one('negative_spot_payment')
  if (accepted !== undefined && accepted !== 'yes') throw new Error('ambiguous_order')
  return {
    payment_obligation: { version, accepted: Boolean(version) },
    ...(id || sha256 || accepted ? { production_receipt_terms: { ...(id === undefined ? {} : { id }), sha256, accepted: accepted === 'yes' } } : {}),
  }
}
