'use client'

import { useFormStatus } from 'react-dom'

/** The binding wording (AVT-095, lag 2005:59 2 kap. 9 §), always shown directly under the button. */
export const SIGN_BUTTON_LABEL = 'Teckna elavtal med betalningsskyldighet'
export const SIGN_BUTTON_PENDING_LABEL = 'Tecknar…'
export const SIGN_PAYMENT_OBLIGATION_TEXT =
  'Genom att trycka på Teckna elavtal med betalningsskyldighet ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren ovan.'

/** Disabled while the signature is being submitted so a double click cannot sign twice. */
export default function SignSubmitButton() {
  const { pending } = useFormStatus()
  return (
    <div>
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending}
        aria-describedby="sign-payment-obligation"
        className="w-full rounded-2xl bg-white px-5 py-4 text-base font-semibold text-slate-950 hover:bg-slate-100 disabled:cursor-wait disabled:opacity-70"
      >
        {pending ? SIGN_BUTTON_PENDING_LABEL : SIGN_BUTTON_LABEL}
      </button>
      <p id="sign-payment-obligation" className="mt-2 text-xs leading-5 text-slate-200">
        {SIGN_PAYMENT_OBLIGATION_TEXT}
      </p>
    </div>
  )
}
