// Ångerfunktionen på den signerade sidan (lag 2005:59 2 kap. 10 a §): en tydlig
// länk under hela ångerrätten. Själva ångern bekräftas på /sign/anger.
import { WITHDRAWAL_FUNCTION_LABEL } from '@/lib/customer-legal/withdrawalInformation'
import { withdrawalPagePath } from '@/lib/customer-legal/withdrawalLinks'
import type { SigningPageWithdrawalView } from '@/lib/customer-legal/signingPageWithdrawal'

/** view null: the facts could not be read, so the function is still shown. */
export default function SigningPageWithdrawal({ token, view }: { token: string; view: SigningPageWithdrawalView | null }) {
  if (view && !view.receipt && (view.assessment.kind === 'none' || view.assessment.kind === 'ended')) return null
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-semibold">Ångerrätt</h2>
      <p className="mt-2 text-sm leading-6 text-slate-700">
        {view?.receipt
          ? `Du har ångrat avtalet. Ditt kvittonummer är ${view.receipt.reference}.`
          : view?.assessment.kind === 'review'
            ? 'Den ordinarie ångerfristen har gått ut. Har du inte fått fullständig information om ångerrätten kan du ha rätt att ångra avtalet även senare. Skicka din ånger, så går vi igenom den.'
            : 'Du kan ångra avtalet här utan att logga in. Du får ett kvitto med tidpunkten.'}
      </p>
      <a className="mt-4 inline-block rounded-full border border-slate-900 px-5 py-2.5 text-sm font-semibold text-slate-900" href={withdrawalPagePath(token)}>
        {view?.receipt ? 'Visa kvittot' : WITHDRAWAL_FUNCTION_LABEL}
      </a>
    </section>
  )
}
