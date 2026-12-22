import { randomUUID } from 'node:crypto'
import { PAYMENT_METHOD_DESCRIPTIONS, PAYMENT_METHOD_LABELS, PAYMENT_METHOD_STATUS_LABELS } from '@/lib/billing/paymentMethods/catalog'
import { getCustomerPortalContext } from '@/lib/customer-portal/db'
import { formatDate } from '@/lib/customer-portal/format'
import { listPortalPaymentMethods, type PortalPaymentMethod } from '@/lib/customer-portal/portalPaymentMethod'
import { changePortalPaymentMethodAction } from './actions'

export const dynamic = 'force-dynamic'

const NOTICES: Record<string, { tone: 'ok' | 'error'; text: string }> = {
  klar: { tone: 'ok', text: 'Tack, vi har tagit emot ditt val. Ditt nuvarande betalsätt gäller tills bytet är klart.' },
  medgivande: { tone: 'ok', text: 'Tack, vi har tagit emot ditt val. Kundtjänst kontaktar dig om medgivandet till autogiro. Inget dras från ditt konto innan du har lämnat det.' },
  avbrutet: { tone: 'ok', text: 'Bytet är avbrutet. Ditt nuvarande betalsätt gäller som tidigare.' },
  redan: { tone: 'ok', text: 'Du har redan valt det betalsättet.' },
  valj: { tone: 'error', text: 'Välj ett betalsätt.' },
  'erbjuds-inte': { tone: 'error', text: 'Betalsättet erbjuds inte längre. Välj ett annat.' },
  andrat: { tone: 'error', text: 'Ditt betalsätt har ändrats sedan du öppnade sidan. Kontrollera uppgifterna och försök igen.' },
  saknas: { tone: 'error', text: 'Ditt konto får inte ändra betalsättet.' },
  fel: { tone: 'error', text: 'Betalsättet kunde inte ändras. Försök igen eller kontakta kundtjänst.' },
}

function PaymentMethodSection({ item, position, total }: { item: PortalPaymentMethod; position: number; total: number }) {
  const { view, customerId } = item
  // The method in use can be chosen again to cancel a change that is not carried out.
  const choices = [...new Set([...(view.open && view.active ? [view.active.method] : []), ...view.offered])]
  const selected = view.open?.method ?? view.active?.method
  return (
    <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      {total > 1 ? <h2 className="text-lg font-semibold text-slate-950">Kund {position} av {total}</h2> : null}
      <dl className="grid gap-3 text-sm text-slate-700 md:grid-cols-2">
        <div>
          <dt className="font-semibold text-slate-950">Gäller nu</dt>
          <dd>{view.active ? `${PAYMENT_METHOD_LABELS[view.active.method]}, från ${formatDate(view.active.validFrom)}` : 'Du betalar enligt uppgifterna på din faktura.'}</dd>
        </div>
        {view.open ? (
          <div>
            <dt className="font-semibold text-slate-950">Pågående byte</dt>
            <dd>
              {PAYMENT_METHOD_LABELS[view.open.method]}, begärt {formatDate(view.open.requestedAt)}.{' '}
              {view.open.status === 'awaiting_consent'
                ? 'Vi väntar på ditt medgivande till autogiro. Kundtjänst kontaktar dig.'
                : 'Bytet är på väg. Betala som vanligt tills det är klart.'}
            </dd>
          </div>
        ) : null}
      </dl>
      {choices.length ? (
        <form action={changePortalPaymentMethodAction} className="space-y-3">
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="expected_version" value={view.version} />
          <input type="hidden" name="request_id" value={randomUUID()} />
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold text-slate-950">Välj betalsätt</legend>
            {choices.map((method) => (
              <label key={method} className="flex items-start gap-3 rounded-2xl border border-slate-200 p-3 text-sm text-slate-800">
                <input type="radio" name="method" value={method} required defaultChecked={method === selected} className="mt-1" />
                <span>
                  <span className="font-semibold">{PAYMENT_METHOD_LABELS[method]}</span>
                  <span className="block text-slate-600">{PAYMENT_METHOD_DESCRIPTIONS[method]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-black">Spara betalsätt</button>
        </form>
      ) : <p className="text-sm text-slate-700">Du kan inte byta betalsätt här ännu. Kontakta kundtjänst om du vill byta.</p>}
      {view.history.length ? (
        <details className="text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold">Tidigare val</summary>
          <ul className="mt-2 space-y-1">
            {view.history.map((change) => (
              <li key={change.id}>
                {formatDate(change.requestedAt)}: {PAYMENT_METHOD_LABELS[change.method]}, {PAYMENT_METHOD_STATUS_LABELS[change.status].toLowerCase()},{' '}
                {change.changedBy === 'customer' ? 'ändrat på Mina sidor' : 'ändrat av kundtjänst'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}

export default async function PortalPaymentMethodPage({ searchParams }: { searchParams?: Promise<{ byte?: string | string[] }> } = {}) {
  const context = await getCustomerPortalContext()
  const { byte } = await searchParams ?? {}
  const notice = typeof byte === 'string' && Object.hasOwn(NOTICES, byte) ? NOTICES[byte] : null
  let items: PortalPaymentMethod[] | null = null
  try {
    items = await listPortalPaymentMethods(context)
  } catch {
    items = null
  }
  return (
    <div className="space-y-6">
      <section className="rounded-[32px] border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Betalsätt</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Här väljer du hur du vill betala. Alla betalsätt är utan avgift från oss och ditt val påverkar inte ditt avtal.
          Fakturor som redan är skapade betalar du enligt uppgifterna på fakturan.
        </p>
      </section>
      {notice ? (
        <p role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-2xl border p-4 text-sm ${notice.tone === 'error' ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          {notice.text}
        </p>
      ) : null}
      {items === null ? <p role="alert" className="text-sm text-slate-700">Betalsättet kan inte visas just nu. Försök igen.</p> : null}
      {items?.map((item, index) => <PaymentMethodSection key={item.customerId} item={item} position={index + 1} total={items.length} />)}
      {items?.length === 0 ? (
        <p className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Bara den som äger kundkontot kan se och ändra betalsättet.
        </p>
      ) : null}
    </div>
  )
}
