// components/admin/customers/CustomerPendingCreditCard.tsx
// QB8-2 (owner decision 2026-12-19): on the customer card staff see the credit that will be deducted from
// the customer's next invoice: credit notes not yet (fully) deducted with what remains, the credit note and
// original invoice number and date, and on which invoice each part was deducted once it has been.

import {
  readCustomerCreditBalance,
  type CustomerCreditBalance,
  type CustomerCreditNoteBalance,
} from '@/lib/billing/customerCreditBalance'
import { formatSek } from '@/lib/customer-portal/format'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { SectionCard } from './billing-metering/shared'

type CardProps = {
  /** The customer's own company; every read is scoped to it. */
  companyId: string | null | undefined
  customerId: string
  /** The page's billing read permission (billing_underlay.read or platform admin). */
  canReadBilling: boolean
}

type ViewState = { kind: 'ready'; balance: CustomerCreditBalance } | { kind: 'unavailable' } | { kind: 'failed' }

function noteStatus(note: CustomerCreditNoteBalance): string {
  if (note.remainingIncVat <= 0) return 'Helt avdragen'
  if (!note.deductible) return 'Dras inte av automatiskt (originalfakturan skickades inte via Capway)'
  return note.deductedIncVat > 0 ? 'Delvis avdragen, resten dras på nästa faktura' : 'Dras på nästa faktura'
}

/** Presentational part, rendered from an already scoped read. */
export function CustomerPendingCreditView({ state }: { state: ViewState }) {
  const description = 'Kreditnotor dras av på kundens nästa faktura. Originalfakturan visar alltid sitt fulla belopp för kunden.'
  if (state.kind !== 'ready') {
    return (
      <section data-testid="customer-pending-credit">
        <SectionCard title="Kredit till nästa faktura" description={description}>
          <p className="text-sm text-slate-700" role="status">
            {state.kind === 'unavailable' ? 'Kreditsaldot är inte tillgängligt ännu.' : 'Kreditsaldot kunde inte läsas just nu.'}
          </p>
        </SectionCard>
      </section>
    )
  }
  const { notes, pendingIncVat } = state.balance
  return (
    <section data-testid="customer-pending-credit">
      <SectionCard title="Kredit till nästa faktura" description={description}>
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-600">Dras på nästa faktura</div>
            <div className="mt-2 text-xl font-semibold text-slate-950" data-testid="customer-pending-credit-total">{formatSek(pendingIncVat)}</div>
          </div>
          {notes.length === 0 ? (
            <p className="text-sm text-slate-700">Kunden har inga kreditnotor.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th scope="col" className="py-2 pr-4">Kreditnota</th>
                    <th scope="col" className="py-2 pr-4">Datum</th>
                    <th scope="col" className="py-2 pr-4">Originalfaktura</th>
                    <th scope="col" className="py-2 pr-4 text-right">Belopp</th>
                    <th scope="col" className="py-2 pr-4 text-right">Kvar att dra av</th>
                    <th scope="col" className="py-2">Status och avdrag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {notes.map(note => (
                    <tr key={note.creditNoteId} data-credit-number={note.creditNumber} className="align-top">
                      <td className="py-2 pr-4 font-semibold text-slate-950">{note.creditNumber}</td>
                      <td className="py-2 pr-4"><time dateTime={note.issuedAt}>{stockholmDateForInstant(note.issuedAt)}</time></td>
                      <td className="py-2 pr-4">{note.originalInvoiceNumber}</td>
                      <td className="py-2 pr-4 text-right tabular-nums">{formatSek(note.noteAmountIncVat)}</td>
                      <td className="py-2 pr-4 text-right font-semibold tabular-nums">{formatSek(note.remainingIncVat)}</td>
                      <td className="py-2">
                        <div>{noteStatus(note)}</div>
                        {note.allocations.length > 0 ? (
                          <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                            {note.allocations.map(allocation => (
                              <li key={`${allocation.targetInvoiceId}-${allocation.allocatedAt}`}>
                                {allocation.releasedAt
                                  ? `Frigjord ${stockholmDateForInstant(allocation.releasedAt)}: ${formatSek(allocation.amountIncVat)} från faktura ${allocation.targetInvoiceNumber ?? 'utan nummer'} (makulerad)`
                                  : `Avdragen ${stockholmDateForInstant(allocation.allocatedAt)}: ${formatSek(allocation.amountIncVat)} på faktura ${allocation.targetInvoiceNumber ?? 'utan nummer'}`}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </SectionCard>
    </section>
  )
}

/**
 * Server component: reads the customer's credit balance in the customer's own company and renders it.
 * Renders nothing without billing read permission or a company.
 */
export default async function CustomerPendingCreditCard({ companyId, customerId, canReadBilling }: CardProps) {
  if (!canReadBilling || !companyId) return null
  let state: ViewState
  try {
    const balance = await readCustomerCreditBalance(companyId, customerId)
    state = balance ? { kind: 'ready', balance } : { kind: 'unavailable' }
  } catch (error) {
    // The rest of the customer card stays usable; the failure is visible in the card and in the server log.
    console.error('customer_pending_credit_read_failed', { code: (error as { code?: unknown })?.code ?? null })
    state = { kind: 'failed' }
  }
  return <CustomerPendingCreditView state={state} />
}
