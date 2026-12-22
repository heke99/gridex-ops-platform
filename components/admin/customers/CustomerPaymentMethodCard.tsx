// components/admin/customers/CustomerPaymentMethodCard.tsx
import { randomUUID } from 'node:crypto'
import {
  PAYMENT_METHOD_CHANNEL_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHOD_STATUS_LABELS,
  PAYMENT_METHOD_SYNC_LABELS,
} from '@/lib/billing/paymentMethods/catalog'
import {
  readCompanyInvoiceProvider,
  readCustomerPaymentMethod,
  type CustomerPaymentMethodChange,
  type CustomerPaymentMethodView,
} from '@/lib/billing/paymentMethods/customerPaymentMethod'
import { invoiceProviderLabel } from '@/lib/billing/paymentMethods/providerQuestions'
import { listCompanyUsersForGovernance } from '@/lib/tenant/governance'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { PaymentMethodAcknowledgeForm, PaymentMethodChangeForm, PaymentMethodConsentForm } from './CustomerPaymentMethodForms'

/** The customer's payment method (how the customer pays), its history and the invoice provider's part. */

type CardData = { view: CustomerPaymentMethodView; providerLabel: string; names: ReadonlyMap<string, string> }

function changedBy(change: CustomerPaymentMethodChange, names: ReadonlyMap<string, string>): string {
  if (change.changedBy === 'customer') return 'Kunden på Mina sidor'
  const name = names.get(change.actorUserId)
  return name ? `${name} (${PAYMENT_METHOD_CHANNEL_LABELS[change.channel] ?? 'personal'})` : PAYMENT_METHOD_CHANNEL_LABELS[change.channel] ?? 'Personal'
}

export function CustomerPaymentMethodCardView({ data, companyId, customerId, canEdit, requestId }: {
  data: CardData | null; companyId: string; customerId: string; canEdit: boolean; requestId: string
}) {
  const heading = <h3 id="kund-betalsatt" className="text-base font-semibold text-slate-950">Betalsätt</h3>
  if (!data) {
    return (
      <section aria-labelledby="kund-betalsatt" className="rounded-2xl border border-slate-200 bg-white p-4">
        {heading}
        <p role="alert" className="mt-1 text-sm text-rose-800">Betalsättet kunde inte läsas. Läs om kundkortet.</p>
      </section>
    )
  }
  const { view, providerLabel, names } = data
  const target = { companyId, customerId, version: view.version }
  // The method in use can always be chosen again to cancel a change that is not yet carried out.
  const choices = [...new Set([...(view.open && view.active ? [view.active.method] : []), ...view.offered])]
    .filter((method) => method !== view.open?.method && (view.open || method !== view.active?.method))
  return (
    <section aria-labelledby="kund-betalsatt" className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800" data-testid="customer-payment-method">
      <div>
        {heading}
        <p className="mt-1 text-xs text-slate-600">Hur kunden betalar. Hur fakturan skickas (e-post, papper, e-faktura) är en annan inställning.</p>
      </div>
      <dl className="grid gap-2 md:grid-cols-2">
        <div>
          <dt className="font-semibold">Gäller nu</dt>
          <dd>{view.active ? `${PAYMENT_METHOD_LABELS[view.active.method]}, från ${view.active.validFrom}` : 'Inget betalsätt är registrerat.'}</dd>
          {view.active && !view.offered.includes(view.active.method) ? <dd className="text-xs text-amber-900">Bolaget erbjuder inte längre detta betalsätt.</dd> : null}
        </div>
        {view.open ? (
          <div>
            <dt className="font-semibold">Pågående byte</dt>
            <dd>{PAYMENT_METHOD_LABELS[view.open.method]}: {PAYMENT_METHOD_STATUS_LABELS[view.open.status].toLowerCase()}</dd>
            {view.open.sync ? <dd className="text-xs text-slate-600">{PAYMENT_METHOD_SYNC_LABELS[view.open.sync.status]}</dd> : null}
          </div>
        ) : null}
      </dl>
      {canEdit && view.open?.status === 'awaiting_consent' ? <PaymentMethodConsentForm key={view.open.id} target={target} changeId={view.open.id} /> : null}
      {canEdit && view.open?.status === 'requested' ? (
        <PaymentMethodAcknowledgeForm key={view.open.id} target={target} changeId={view.open.id} providerLabel={providerLabel} />
      ) : null}
      {view.offered.length === 0 ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
          Bolaget har inte valt vilka betalsätt kunderna erbjuds. Ägaren eller en administratör fyller i det under{' '}
          <a href="/admin/company-settings/betalsatt" className="font-semibold underline">Bolagsinställningar, Betalsätt</a>.
        </p>
      ) : canEdit && choices.length ? <PaymentMethodChangeForm target={target} methods={choices} requestId={requestId} /> : null}
      <details>
        <summary className="cursor-pointer font-semibold">Historik ({view.history.length})</summary>
        {view.history.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead><tr>
                <th scope="col" className="pr-3">Valt</th><th scope="col" className="pr-3">Betalsätt</th><th scope="col" className="pr-3">Status</th>
                <th scope="col" className="pr-3">Gällde</th><th scope="col" className="pr-3">Ändrat av</th><th scope="col">Hos leverantören</th>
              </tr></thead>
              <tbody>
                {view.history.map((change) => (
                  <tr key={change.id} className="border-t border-slate-200 align-top">
                    <td className="py-1 pr-3">{stockholmDateForInstant(new Date(change.requestedAt))}</td>
                    <td className="py-1 pr-3">
                      {PAYMENT_METHOD_LABELS[change.method]}
                      {change.consentStatus === 'confirmed' ? (
                        <span className="block text-slate-600">Medgivande {change.consentGivenOn}{change.consentReferenceMasked ? `, ${change.consentReferenceMasked}` : ''}</span>
                      ) : null}
                    </td>
                    <td className="py-1 pr-3">
                      {PAYMENT_METHOD_STATUS_LABELS[change.status]}
                      {change.failureReason ? <span className="block text-slate-600">{change.failureReason}</span> : null}
                    </td>
                    <td className="py-1 pr-3">{change.validFrom ? `${change.validFrom} – ${change.validTo ?? ''}` : '–'}</td>
                    <td className="py-1 pr-3">{changedBy(change, names)}</td>
                    <td className="py-1">{change.sync ? PAYMENT_METHOD_SYNC_LABELS[change.sync.status] : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-1 text-xs text-slate-600">Inga byten är registrerade.</p>}
      </details>
    </section>
  )
}

export default async function CustomerPaymentMethodCard({ companyId, customerId, canEdit }: {
  companyId: string | null; customerId: string; canEdit: boolean
}) {
  if (!companyId) return null
  let data: CardData | null = null
  try {
    const [view, provider, users] = await Promise.all([
      readCustomerPaymentMethod(companyId, customerId),
      readCompanyInvoiceProvider(companyId),
      // The names are a convenience; the history is shown without them.
      listCompanyUsersForGovernance(companyId).catch(() => []),
    ])
    data = { view, providerLabel: invoiceProviderLabel(provider), names: new Map(users.map((user) => [user.userId, user.fullName || user.email || 'Personal'])) }
  } catch (error) {
    console.error('customer_payment_method_read_failed', { code: (error as { code?: unknown })?.code ?? null })
  }
  return <CustomerPaymentMethodCardView data={data} companyId={companyId} customerId={customerId} canEdit={canEdit} requestId={randomUUID()} />
}
