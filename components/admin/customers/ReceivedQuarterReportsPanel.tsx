// r443: R18
// R18 (R44.3 rad 251): de mottagna kvartarna i ett av bolagets meddelanden med den separat
// registrerade rapporttiden och dess källa. Raderna innehåller inga namn eller adresser
// (transaktionsreferens, kvart, kvantitet och rapporttid), så skyddade kunders uppgifter
// visas inte här. Läsningen är bolagsbunden i readReceivedQuarterReports.
import { meteringTimeLabel } from '@/lib/admin/meteringTime'
import type { readReceivedQuarterReports } from '@/lib/admin/meteringReportTimes'

export type ReceivedQuarterReports = Awaited<ReturnType<typeof readReceivedQuarterReports>>
const control = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm'
export const RECEIVED_QUARTER_PARAM = 'rapporttider'

export default function ReceivedQuarterReportsPanel({ messageId, rows, invalid }: {
  messageId: string | null; rows: ReceivedQuarterReports | null; invalid?: boolean
}) {
  return <section aria-labelledby="received-quarter-reports-title" className="mx-4 my-4 rounded-2xl border border-slate-200 bg-white p-4">
    <h2 id="received-quarter-reports-title" className="text-lg font-semibold text-slate-950">Rapporttider för mottagna kvartar</h2>
    <form method="get" className="mt-3 flex flex-wrap items-end gap-3">
      <label className="text-sm">Mottaget meddelande (id)<input name={RECEIVED_QUARTER_PARAM} defaultValue={messageId ?? ''} maxLength={36}
        pattern="[0-9a-fA-F-]{36}" className={control}/></label>
      <button className="min-h-11 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Visa kvartar</button>
    </form>
    {invalid ? <p className="mt-3 text-sm text-slate-700">Ange meddelandets id.</p>
      : messageId && rows && rows.length === 0 ? <p className="mt-3 text-sm text-slate-700">Inga mottagna kvartar finns för meddelandet i valt bolag.</p>
      : rows && rows.length > 0 ? <table className="mt-4 w-full text-left text-sm">
        <caption className="sr-only">Mottagna kvartar med rapporttid</caption>
        <thead><tr><th scope="col">Transaktion</th><th scope="col">Kvart</th><th scope="col">kWh</th><th scope="col">Rapporttid enligt källan</th>
          <th scope="col">Rapporttid (Stockholm)</th><th scope="col">Källa</th><th scope="col">Referens</th></tr></thead>
        <tbody>{rows.map(row => <tr key={`${row.seriesId}-${row.readingAt}`}>
          <td className="break-words">{row.transactionReference ?? '–'}</td>
          <td>{row.quarter ? `${meteringTimeLabel(row.quarter.start)}–${meteringTimeLabel(row.quarter.end)}` : meteringTimeLabel(row.readingAt)}</td>
          <td>{row.quantity}</td>
          <td>{row.report ? <time dateTime={row.report.reported_at}>{row.report.reported_at}</time> : 'Ej registrerad'}</td>
          <td>{row.report ? meteringTimeLabel(row.report.reported_at) : '–'}</td>
          <td className="break-words">{row.report?.source ?? '–'}</td>
          <td className="break-words">{row.report?.source_reference ?? '–'}</td>
        </tr>)}</tbody>
      </table> : null}
  </section>
}
