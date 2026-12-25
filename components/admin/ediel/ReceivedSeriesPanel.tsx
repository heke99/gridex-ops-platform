import { processEdielOperationalMessageAction } from '@/app/admin/ediel/actions'
import { ApproveAreaSeriesForm } from '@/components/admin/customers/lazyCustomerForms'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { readAreaSeriesStates } from '@/lib/ediel/utilts/areaSeries'
import { describeReceivedSeries, type SeriesAnswer } from '@/lib/ediel/utilts/areaSeriesView'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** R44.5.6. The product code, its Swedish name and what happened to every series in a received UTILTS. */
export default async function ReceivedSeriesPanel({ message }: { message: EdielMessageRow & { company_id: string } }) {
  const area = ['S05', 'E31', 'S03'].includes(message.message_code ?? '')
  const [answers, states] = await Promise.all([
    tenantSelect(message.company_id, 'ediel_ack_transaction_results', 'source_transaction_id,disposition,persistence_status,issue_codes')
      .eq('environment', message.environment).eq('source_message_id', message.id),
    area ? readAreaSeriesStates({ companyId: message.company_id, environment: message.environment, sourceId: message.id }) : null,
  ])
  const rows = describeReceivedSeries(message, (answers.data ?? []) as unknown as SeriesAnswer[], states ?? undefined)
  if (!rows.length) return null
  return (
    <section aria-labelledby="received-series" className="rounded-3xl border border-slate-200 bg-white p-6">
      <h2 id="received-series" className="text-lg font-semibold text-slate-900">Tidsserier i meddelandet</h2>
      {answers.error || (area && !states) ? <p role="alert" className="mt-2 text-sm font-semibold text-amber-900">Status för serierna kunde inte läsas. Läs om sidan.</p> : null}
      <ul className="mt-4 space-y-4">
        {rows.map(row => (
          <li key={row.transactionId} className="rounded-2xl border border-slate-200 p-4 text-sm text-slate-700">
            <h3 className="font-semibold text-slate-900">{[row.code, row.name].filter(Boolean).join(' – ')}</h3>
            <p>{answers.error ? 'Status okänd' : row.status}</p>
            {row.reason ? <p className="mt-1 font-semibold text-amber-900">{row.reason}</p> : null}
            {row.note ? <p className="mt-1">{row.note}</p> : null}
            <p className="mt-1">Transaktion {row.transactionId}. Nätområde {row.area ?? 'saknas'}. Period {row.period ?? 'saknas'}.</p>
            <details className="mt-1">
              <summary className="cursor-pointer">{row.values.length} värden{row.unit ? ` i ${row.unit}` : ''}</summary>
              <p className="mt-1 max-h-48 overflow-y-auto break-words font-mono text-xs">{row.values.join(', ')}</p>
            </details>
            {row.canApprove ? <ApproveAreaSeriesForm companyId={message.company_id} sourceMessageId={message.id} transactionId={row.transactionId} /> : null}
          </li>
        ))}
      </ul>
      {area && rows.some(row => row.held) ? (
        <form action={processEdielOperationalMessageAction} className="mt-4">
          <input type="hidden" name="edielMessageId" value={message.id} />
          <button type="submit" className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800">Kör meddelandet igen</button>
        </form>
      ) : null}
    </section>
  )
}
