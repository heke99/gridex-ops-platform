// V2-ED-DDQ: manuellt register för energidelning (anmälan → granskning → komplettering → bekräftelse).
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  ENERGY_SHARING_PERMISSION,
  ENERGY_SHARING_STATUS_LABELS,
  energySharingNextStatuses,
  isEnergySharingStatus,
} from '@/lib/ediel/energySharing/manualCases'
import { registerEnergySharingCaseAction, transitionEnergySharingCaseAction } from './actions'

export const dynamic = 'force-dynamic'

const title = 'Energidelning (manuell rutin)'

type CaseRow = {
  id: string
  customer_id: string | null
  metering_point_id: string
  status: string
  notified_at: string
  sharing_start_date: string | null
  handler_note: string | null
  confirmed_at: string | null
  retain_until: string | null
}

export default async function EnergySharingPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const guard = await requireAdminPageAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const params = await searchParams
  if (!guard.companyId) {
    return <main className="p-6"><h1 className="text-2xl font-semibold">{title}</h1><p>Välj ett bolag där du har behörighet att hantera energidelning.</p></main>
  }
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase
    .from('energy_sharing_cases' as never)
    .select('id,customer_id,metering_point_id,status,notified_at,sharing_start_date,handler_note,confirmed_at,retain_until')
    .eq('company_id', guard.companyId)
    .order('notified_at', { ascending: false })
    .limit(200)
  const rows = (data ?? []) as CaseRow[]
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p>Anmälningar om energidelning tas emot, granskas, kompletteras och bekräftas här för valt bolag. Avdrag per kvart och DGI är fortfarande spärrade och görs inte automatiskt. Ärenden gallras 36 månader efter att de avslutats eller avvisats.</p>
      {params.error ? <p role="alert" className="text-red-700">Åtgärden nekades: {params.error}</p> : null}
      {params.ok ? <p role="status">Sparat.</p> : null}

      <form action={registerEnergySharingCaseAction} className="grid gap-2 rounded border p-4 sm:grid-cols-2">
        <h2 className="text-lg font-medium sm:col-span-2">Registrera anmälan</h2>
        <label>Anläggnings-id (18 siffror)<input name="metering_point_id" required pattern="[0-9]{18}" className="block w-full rounded border px-2 py-1" /></label>
        <label>Kund-id (valfritt)<input name="customer_id" className="block w-full rounded border px-2 py-1" /></label>
        <label>Anmälan mottagen (svensk tid)<input name="notified_at" type="datetime-local" required className="block w-full rounded border px-2 py-1" /></label>
        <label>Delning från (valfritt)<input name="sharing_start_date" type="date" className="block w-full rounded border px-2 py-1" /></label>
        <label className="sm:col-span-2">Anteckning (inga personnummer)<textarea name="note" maxLength={1000} className="block w-full rounded border px-2 py-1" /></label>
        <button type="submit" className="rounded border px-3 py-1 sm:col-span-2">Registrera</button>
      </form>

      {error ? (
        <p role="alert">Registret kunde inte läsas med aktuell bolagsbehörighet.</p>
      ) : rows.length === 0 ? (
        <p>Inga ärenden om energidelning.</p>
      ) : (
        <ul className="divide-y rounded border" aria-label="Ärenden om energidelning">
          {rows.map((row) => (
            <li key={row.id} className="space-y-2 p-3">
              <p className="font-medium">{row.metering_point_id} · {isEnergySharingStatus(row.status) ? ENERGY_SHARING_STATUS_LABELS[row.status] : row.status}</p>
              <p className="text-sm">Anmäld {row.notified_at}{row.sharing_start_date ? ` · delning från ${row.sharing_start_date}` : ''}{row.confirmed_at ? ` · bekräftad ${row.confirmed_at}` : ''}{row.retain_until ? ` · gallras efter ${row.retain_until}` : ''}{row.customer_id ? ` · kund ${row.customer_id}` : ''}</p>
              {row.handler_note ? <p className="text-sm">{row.handler_note}</p> : null}
              {isEnergySharingStatus(row.status) && energySharingNextStatuses(row.status).length > 0 ? (
                <form action={transitionEnergySharingCaseAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="case_id" value={row.id} />
                  <label className="text-sm">Ny status
                    <select name="to_status" className="block rounded border px-2 py-1">
                      {energySharingNextStatuses(row.status).map((next) => <option key={next} value={next}>{ENERGY_SHARING_STATUS_LABELS[next]}</option>)}
                    </select>
                  </label>
                  <label className="text-sm">Anteckning (krävs vid komplettering och avvisning)<input name="note" maxLength={1000} className="block rounded border px-2 py-1" /></label>
                  <button type="submit" className="rounded border px-3 py-1">Spara</button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
