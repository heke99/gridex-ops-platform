import Link from 'next/link'
import { readCaseAddress, type CaseQuery } from '@/lib/cases/caseFilter'
import { isCaseTab } from '@/lib/cases/caseTypes'
import type { MeteringPointRow } from '@/lib/masterdata/types'
import { readResult } from '@/lib/read-models/readResult'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const SIZE = 48
const time = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Stockholm', timeZoneName: 'shortOffset',
})
const energy = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 12 })
const field = 'case-filter-field mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2'
const link = 'font-semibold text-emerald-800 underline'
type Point = Pick<MeteringPointRow, 'id' | 'site_facility_id' | 'meter_point_id' | 'customer_id' | 'company_id'> & { metering_point_id?: string | null }
type Value = { id: string; metering_point_id: string; period_start: string; period_end: string; value_kwh: string | number; reading_type: string }
const facility = (point: Point) => point.site_facility_id || point.meter_point_id || point.metering_point_id || 'Anläggnings-id saknas'

/** En sida i taget, även för äldre månader och kunder med många kvartsvärden. */
export default async function CustomerMeteringValues({ companyId, customerId, points, query, tab }: {
  companyId: string; customerId: string; points: Point[]; query: CaseQuery; tab: 'cases' | 'billing-metering'
}) {
  const path = `/admin/customers/${customerId}`
  const month = typeof query.matmanad === 'string' ? query.matmanad : ''
  const own = points.filter(item => (!item.company_id || item.company_id === companyId) && (!item.customer_id || item.customer_id === customerId))
  const point = own.find(item => item.id === query.matpunkt)
  const kind = query.matslag === 'production' || query.matslag === 'consumption' ? query.matslag : ''
  const requested = typeof query.matsida === 'string' ? Number(query.matsida) : 1
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100_000 ? requested : 1
  const filter = readCaseAddress(query)
  const cases = tab === 'cases' ? Object.entries({
    flik: isCaseTab(query.flik) ? filter.tab : null, typ: filter.type, sok: filter.search,
    natagare: filter.gridOwnerId, fran: filter.from, till: filter.to,
  }).filter((entry): entry is [string, string] => Boolean(entry[1])) : []
  const href = (number: number) => {
    const params = new URLSearchParams({ tab, matsida: String(number) })
    if (month) params.set('matmanad', month)
    if (point) params.set('matpunkt', point.id)
    if (kind) params.set('matslag', kind)
    for (const [name, value] of cases) params.set(name, value)
    return `${path}?${params}#matserier`
  }
  if (!query.matsida && !month && !kind && !point) {
    return <Link className={link} href={href(1)}>Visa och filtrera alla mätvärden</Link>
  }
  const result = await readResult(async () => {
    const client = await createSupabaseServerClient()
    let values = client.from('metering_values').select('id,metering_point_id,period_start,period_end,value_kwh,reading_type')
      .eq('company_id', companyId).eq('customer_id', customerId)
      .eq('is_current', true).eq('revision_status', 'current').or('status.is.null,status.neq.quarantined')
      .not('value_kwh', 'is', null).not('period_start', 'is', null).not('period_end', 'is', null)
    if (month) {
      const { start, end } = stockholmMonthBounds(month)
      values = values.gte('period_start', start).lt('period_start', end)
    }
    if (kind) values = values.eq('reading_type', kind)
    if (point) values = values.eq('metering_point_id', point.id)
    const { data, error } = await values.order('period_start', { ascending: false }).order('id').range((page - 1) * SIZE, page * SIZE)
    if (error || !data) throw error ?? new Error('Mätvärden saknas i svaret.')
    return data as Value[]
  }, { definitionVersion: 'customer_metering_values_v1', errorCode: 'CUSTOMER_METERING_VALUES_UNAVAILABLE' })
  const names = new Map(own.map(item => [item.id, facility(item)]))
  return (
    <section id="matserier" aria-label="Mätserier" className="space-y-3 text-sm text-slate-800">
      <h3 className="font-semibold">Aktuella mätvärden</h3>
      <form method="get" action={`${path}#matserier`} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input type="hidden" name="tab" value={tab} />
        <input type="hidden" name="matsida" value="1" />
        {cases.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <label>Månad<input className={field} type="month" name="matmanad" defaultValue={month} /></label>
        <label>Anläggning<select className={field} name="matpunkt" defaultValue={point?.id ?? ''}>
          <option value="">Alla anläggningar</option>
          {own.map(item => <option key={item.id} value={item.id}>{facility(item)}</option>)}
        </select></label>
        <label>Mätning<select className={field} name="matslag" defaultValue={kind}>
          <option value="">Alla mätningar</option>
          <option value="consumption">Förbrukning</option>
          <option value="production">Produktion</option>
        </select></label>
        <button type="submit" className="self-end rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white">Filtrera mätvärden</button>
      </form>
      {result.kind === 'unavailable' ? <p role="alert">Mätvärdena kunde inte läsas. Kontrollera månaden och försök igen.</p> : (
        <>
          {!result.data.length ? <p>Inga mätvärden på den här sidan.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-left">
                <thead><tr><th>Från</th><th>Till</th><th>Anläggning</th><th>Mätning</th><th>kWh</th></tr></thead>
                <tbody>{result.data.slice(0, SIZE).map(row => (
                  <tr key={row.id} className="border-t">
                    <td>{time.format(new Date(row.period_start))}</td><td>{time.format(new Date(row.period_end))}</td>
                    <td>{names.get(row.metering_point_id) ?? 'Anläggnings-id saknas'}</td>
                    <td>{row.reading_type === 'production' ? 'Produktion' : row.reading_type === 'consumption' ? 'Förbrukning' : 'Övrig mätning'}</td>
                    <td>{energy.format(Number(row.value_kwh))}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <nav aria-label="Sidor med mätvärden" className="flex gap-4">
            {page > 1 ? <Link className={link} href={href(page - 1)}>Föregående</Link> : null}
            Sida {page}
            {result.data.length > SIZE ? <Link className={link} href={href(page + 1)}>Nästa</Link> : null}
          </nav>
        </>
      )}
    </section>
  )
}
