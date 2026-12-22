'use client'

import Link from 'next/link'
import { useActionState, useId, useRef } from 'react'
import { rebillAction, type RebillState } from '@/app/admin/billing/rebill-actions'
import type { InvoiceRebillLink } from '@/lib/billing/invoiceRebillLinks'

type Target = { invoiceId: string; underlayId?: undefined } | { underlayId: string; invoiceId?: undefined }

/** "Fakturera om" for a fully credited invoice, or "Räkna om underlaget" for a basis that was never invoiced. */
export function InvoiceRebillForm(target: Target) {
  const id = useId()
  // One key per form: a retry after a lost answer never creates a second basis.
  const key = useRef<string | null>(null)
  const [state, action, pending] = useActionState<RebillState, FormData>((previous, formData) => {
    key.current ??= crypto.randomUUID()
    formData.set('request_key', key.current)
    return rebillAction(previous, formData)
  }, { status: 'idle', message: '', underlays: [] })
  if (state.status === 'success') {
    return (
      <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
        <p>{state.message}</p>
        <UnderlayLinks underlays={state.underlays} />
      </div>
    )
  }
  const invoice = target.invoiceId !== undefined
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-semibold text-slate-950">{invoice ? 'Fakturera om' : 'Räkna om underlaget'}</summary>
      <form action={action} className="mt-2 space-y-2">
        <input type="hidden" name={invoice ? 'invoice_id' : 'underlay_id'} value={target.invoiceId ?? target.underlayId} />
        <p className="text-slate-600">{invoice
          ? 'Skapar ett nytt underlag för samma kund och period med det pris och de mätvärden som gäller nu. Den nya fakturan anger vilken faktura den ersätter. Den krediterade fakturan ändras inte. Kvarvarande kredit dras av på den nya fakturan om den inte redan är avdragen eller återbetald.'
          : 'Ersätter underlaget med ett nytt för samma kund och period, med det pris och de mätvärden som gäller nu. Det går så länge underlaget inte ingår i en godkänd eller utfärdad faktura.'}</p>
        <label htmlFor={id} className="block font-semibold">Skäl</label>
        <textarea id={id} name="reason" required maxLength={1000} rows={2} className="block w-full rounded-lg border border-slate-300 px-3 py-2" />
        {state.status === 'error' ? <p role="alert" className="text-amber-900">{state.message}</p> : null}
        <button disabled={pending} className="rounded-lg bg-slate-950 px-3 py-2 font-semibold text-white disabled:opacity-60">{pending ? 'Räknar …' : invoice ? 'Fakturera om' : 'Räkna om'}</button>
      </form>
    </details>
  )
}

function UnderlayLinks({ underlays }: { underlays: Array<{ underlayId: string; month: string }> }) {
  return (
    <ul className="mt-1 space-y-1">{underlays.map(underlay => (
      <li key={underlay.underlayId}>
        <Link href={`/admin/billing/underlays/${underlay.underlayId}`} className="font-semibold underline">Nytt underlag</Link>
        {', '}faktureras med <Link href={`/admin/billing?month=${underlay.month}`} className="underline">månad {underlay.month}</Link>
      </li>
    ))}</ul>
  )
}

/** Which invoice this one replaces, and which new invoices or bases have replaced it. */
export function InvoiceRebillStatus({ link }: { link: InvoiceRebillLink }) {
  return (
    <div className="space-y-1 text-sm text-slate-700">
      {link.replaces ? <p>Ersätter den krediterade fakturan <Link href={`/admin/billing/invoices/${link.replaces.invoiceId}`} className="font-semibold underline">{link.replaces.invoiceNumber}</Link>.</p> : null}
      {link.replacedBy?.map(next => next.invoiceId && next.invoiceNumber
        ? <p key={next.underlayId}>Ersatt av faktura <Link href={`/admin/billing/invoices/${next.invoiceId}`} className="font-semibold underline">{next.invoiceNumber}</Link>.</p>
        : <p key={next.underlayId}>Faktureras om: <Link href={`/admin/billing/underlays/${next.underlayId}`} className="font-semibold underline">nytt underlag</Link> väntar på fakturering med <Link href={`/admin/billing?month=${next.month}`} className="underline">månad {next.month}</Link>.</p>)}
      {link.rebilled ? <p>Skäl till omfaktureringen: {link.rebilled.reason}</p> : null}
    </div>
  )
}
