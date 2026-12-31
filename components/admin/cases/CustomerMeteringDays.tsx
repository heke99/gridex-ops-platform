import Link from 'next/link'
import { readResult } from '@/lib/read-models/readResult'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type MeteringDays = { metering_point_id: string; facility: string | null; month: string; days: number; complete_days: number; kwh: number | string | null; month_done: boolean }
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>
const monthName = (month: string) => new Intl.DateTimeFormat('sv-SE', { month: 'long', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
const energy = (kwh: number | string) => `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 }).format(Number(kwh))} kWh`

/** Mätvärdenas läge på kundkortet: hur många leveransdagar som har värden, den här och förra månaden. */
export default async function CustomerMeteringDays({ companyId, customerId }: { companyId: string; customerId: string }) {
  const result = await readResult(async () => {
    const client = await createSupabaseServerClient()
    const { data, error } = await (client.rpc.bind(client) as unknown as Rpc)('gridex_customer_metering_days_v1', { p_company_id: companyId, p_customer_id: customerId })
    if (error) throw error
    return (data ?? []) as MeteringDays[]
  }, { definitionVersion: 'customer_metering_days_v1', errorCode: 'CUSTOMER_METERING_DAYS_UNAVAILABLE' })
  if (result.kind === 'unavailable') return <p role="alert" className="text-sm text-red-800">Mätvärdenas läge kunde inte läsas. Ladda om sidan om en stund.</p>
  const several = new Set(result.data.map(row => row.metering_point_id)).size > 1
  return (
    <section aria-label="Mätvärden" className="space-y-2">
      <h3 className="text-base font-semibold text-slate-950">Mätvärden</h3>
      {result.data.length === 0 ? <p className="text-sm text-slate-700">Ingen leverans den här eller förra månaden.</p> : (
        <ul className="space-y-1 text-sm text-slate-800">
          {result.data.map(row => (
            <li key={`${row.metering_point_id}:${row.month}`}>
              Mätvärden för {monthName(row.month)}{several && row.facility ? `, anläggning ${row.facility}` : ''}: <strong>{row.complete_days} av {row.days} dagar{row.month_done ? '' : ' hittills'}</strong>
              {row.kwh === null ? '' : ` · ${energy(row.kwh)}`}
            </li>
          ))}
        </ul>
      )}
      <Link href={`/admin/customers/${customerId}?tab=billing-metering`} className="text-sm font-semibold text-emerald-800 underline">Visa mätvärdena</Link>
    </section>
  )
}
