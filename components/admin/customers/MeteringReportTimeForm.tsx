// r443: PROV.A29, R18
// Formulär för det faktiska rapportögonblicket med källa. Visas för metering.write.
import { recordMeteringReportTimeAction } from '@/app/admin/metering/report-time-actions'
import type { MeteringValueRow } from '@/lib/cis/types'
import { meteringTimeLabel } from '@/lib/admin/meteringTime'

const control = 'mt-1 min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm'

export default function MeteringReportTimeForm({ companyId, values }: { companyId: string; values: MeteringValueRow[] }) {
  const open = values.filter(value => !value.report_time)
  return <form action={recordMeteringReportTimeAction} className="grid gap-3 sm:grid-cols-2">
    <input type="hidden" name="company_id" value={companyId}/>
    <p className="text-sm text-slate-700 sm:col-span-2">Ange när mätvärdet faktiskt rapporterades, som det står i källan med offset. Mottagningstid, DTM+597 och skapelsetid godtas inte.</p>
    <label className="text-sm">Mätvärde<select name="metering_value_id" defaultValue="" className={control}>
      <option value="">Ingen, ange transaktion</option>
      {open.map(value => <option key={value.id} value={value.id}>{meteringTimeLabel(value.read_at)} · {value.value_kwh ?? '–'} kWh</option>)}
    </select></label>
    <label className="text-sm">Eller mottagen transaktion (referens)<input name="transaction_reference" maxLength={128} className={control}/></label>
    <label className="text-sm">Rapporttid enligt källan, med offset<input name="reported_at" required maxLength={40} placeholder="2027-07-01T11:00:00+01:00" className={control}/></label>
    <label className="text-sm">Källa<input name="source" required minLength={3} maxLength={300} className={control}/></label>
    <label className="text-sm">Källans referens<input name="source_reference" required maxLength={200} className={control}/></label>
    <button className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white sm:col-span-2">Registrera rapporttid</button>
  </form>
}
