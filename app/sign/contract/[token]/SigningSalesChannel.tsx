import type { ReactNode } from 'react'
import { DIGITAL_FORM_CONSENT_TEXT, SALES_CHANNEL_NOTICE_VERSION, requiresDigitalFormConsent, telephoneSalesNotice } from '@/lib/customer-contracts/salesChannel'
import type { SigningSalesChannelView } from '@/lib/customer-contracts/salesChannelStore'

/**
 * Lag (2005:59) 2 kap. 3 a and 5 §§, right before the signing button (`children`), inside the form:
 * the notice for a contract sold in a call from the company, and the customer's own agreement to a
 * digital form for a sale at the customer. Unreadable: no signing button. The answer is stored
 * before the signature and the database refuses the signature without it.
 */
export default function SigningSalesChannel({ view, token, error, children }: {
  view: SigningSalesChannelView
  token: string
  error?: string
  children: ReactNode
}) {
  if (view.status === 'none') return children
  if (view.status === 'read_failed') {
    return (
      <div role="alert" className="mt-4 text-sm leading-6">
        <p>Uppgifterna om hur avtalet såldes kunde inte hämtas just nu, så avtalet kan inte signeras. Försök igen med samma länk eller kontakta din elhandlare.</p>
        <a className="mt-3 inline-block font-semibold underline" href={`/sign/contract/${encodeURIComponent(token)}`}>
          Försök igen med samma länk
        </a>
      </div>
    )
  }
  const notice = telephoneSalesNotice(view.channel)
  const consent = requiresDigitalFormConsent(view.channel)
  if (!notice && !consent) return children
  return (
    <>
      <input type="hidden" name="sales_channel_notice_version" value={SALES_CHANNEL_NOTICE_VERSION} />
      {notice ? (
        <section className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <h2 className="font-semibold">{notice.heading}</h2>
          {notice.lines.map((line) => <p key={line} className="mt-2">{line}</p>)}
        </section>
      ) : null}
      {consent ? (
        <fieldset className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <legend className="px-1 font-semibold">Information och avtalskopia digitalt</legend>
          <p>Du har rätt att få informationen och din kopia av avtalet på papper. Vill du ha papper: signera inte här, utan kontakta din elhandlare.</p>
          <label className="mt-3 flex items-start gap-3">
            <input type="checkbox" name="digital_form_consent" value="yes" required className="mt-1 size-4 shrink-0" />
            <span>{DIGITAL_FORM_CONSENT_TEXT}</span>
          </label>
          {error === 'digital_form_consent' ? (
            <p role="alert" className="mt-3 font-semibold">Avtalet är inte signerat. Kryssa i rutan för att signera här.</p>
          ) : null}
        </fieldset>
      ) : null}
      {children}
    </>
  )
}
