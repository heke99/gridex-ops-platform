import Link from 'next/link'
import { finalInvoiceDeadline } from '@/lib/admin/supplyEndTaskReview'
import { formatAdminDateTime } from '@/lib/ui/format'
import { caseTypeLabel, type CaseItem } from '@/lib/cases/caseTypes'

const link = 'font-semibold text-emerald-800 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700'

function Deadline({ item }: { item: CaseItem }) {
  const due = item.dueAt
  if (!due || !Number.isFinite(Date.parse(due))) return <p className="mt-1 text-slate-600">Ingen tidsfrist angiven</p>
  const invoice = item.finalInvoice ? finalInvoiceDeadline(due) : null
  const late = Date.parse(due) <= Date.now()
  return <p className={late || invoice?.urgent ? 'mt-1 font-semibold text-amber-900' : 'mt-1 text-slate-600'}>
    {invoice?.text ?? <>{late ? 'Försenat' : 'Senast'}: <time dateTime={due}>{formatAdminDateTime(due)}</time> (svensk tid)</>}
  </p>
}

/** Ärenderaderna. Samma lista på sidan Ärenden och på kundkortet. */
export default function CaseItems({ items, showCustomer, showCompany, empty }: {
  items: CaseItem[]; showCustomer: boolean; showCompany: boolean; empty: string
}) {
  if (items.length === 0) return <p className="rounded-2xl border border-slate-200 bg-white px-5 py-8 text-center text-sm text-slate-600">{empty}</p>
  return (
    <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
      {items.map(item => (
        <li key={item.key} className="grid gap-3 px-5 py-4 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1.3fr)]">
          <div className="min-w-0">
            <p className="break-words font-semibold text-slate-950">{item.title}</p>
            <p className="mt-1 text-sm text-slate-600">{caseTypeLabel(item.type)}{item.gridOwnerName ? ` · ${item.gridOwnerName}` : ''}</p>
            {showCustomer ? (
              <p className="mt-1 text-sm text-slate-700">
                {item.customerId ? [item.customerName ?? 'Kund utan namn', item.customerNumber].filter(Boolean).join(' · ') : item.companyId ? 'Gäller bolaget, ingen kund' : 'Ingen kund kopplad'}{item.customerArchived ? ' · arkiverad kund' : ''}
              </p>
            ) : null}
            {showCompany ? <p className="mt-1 text-sm text-slate-600">{item.companyName ?? (item.companyId ? 'Bolaget kunde inte läsas' : 'Inget bolag kopplat')}</p> : null}
          </div>
          <div className="min-w-0 text-sm">
            <p className="font-semibold text-slate-900">{item.status}</p>
            {item.tab === 'arkiv' ? (
              <p className="mt-1 text-slate-700">
                Löst: {item.resolvedAt ? formatAdminDateTime(item.resolvedAt) : 'tid saknas'}. Av: {item.resolvedBy}
              </p>
            ) : (
              <>
                {item.reason ? <p className="mt-1 text-slate-700">Skäl: {item.reason}</p> : null}
                <p className="mt-1 text-slate-700">Nästa steg: {item.step}</p>
                {item.who !== 'Ingen' ? <p className="mt-1 text-slate-600">Görs av: {item.who}</p> : null}
                <Deadline item={item} />
              </>
            )}
          </div>
          <div className="text-sm md:text-right">
            <p className="text-slate-600">Ändrad: {formatAdminDateTime(item.updatedAt)}</p>
            {item.href ? <Link href={item.href} className={`mt-2 inline-block ${link}`} aria-label={`Öppna: ${item.title}`}>Öppna</Link> : null}
          </div>
          {item.technical ? (
            <details className="text-sm text-slate-600 md:col-span-3">
              <summary className="cursor-pointer font-medium">Teknisk information</summary>
              <dl className="mt-2 grid gap-1">
                {item.technical.map(entry => <div key={entry.label} className="flex gap-2"><dt className="font-medium">{entry.label}:</dt><dd className="min-w-0 break-words">{entry.value}</dd></div>)}
              </dl>
            </details>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

export function CaseListNotice({ missing }: { missing: string[] }) {
  return missing.length > 0 ? (
    <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      Listan är ofullständig. Det här kunde inte läsas: {[...new Set(missing)].join(', ')}. Ladda om sidan om en stund.
    </p>
  ) : null
}
