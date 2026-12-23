// D26, SV.10: kopplingen mellan delningsärendet och tjänsteuppdraget som begär mätvärden.
// Databasen avgör läget (gridex_energy_sharing_link_overview_v1).
import { formatAdminDate } from '@/lib/ui/format'
import { linkEnergySharingServiceAction } from './actions'

export type ServiceLinkOverview = {
  links: { caseId: string; assignmentId: string; startDate: string; status: string; missing: string[]; sendDay: string | null }[]
  options: { caseId: string; assignmentId: string; environment: string; startDate: string }[]
}

const HOLD_LABELS: Record<string, string> = {
  energy_sharing_case_not_confirmed: 'Ärendet är inte bekräftat.',
  energy_sharing_link_scope_mismatch: 'Uppdraget passar inte längre ärendet. Kontrollera kund, miljö och anläggning.',
  energy_sharing_start_outside_window: 'Starten är för tidig. Den får ligga högst tre år bakåt och varken före nätavtalets start eller före den 1 januari 2027. Rätta datumet i uppdraget.',
  sharing_s19_required: 'Från den 1 april 2027 begärs mätvärden för energidelning på ett annat sätt (Z13S). Den här begäran sänds inte.',
  energy_sharing_activation_required: 'Energidelning är inte aktiverad för bolaget.',
  energy_sharing_quarter_metering_required: 'Uppdraget måste gälla mätvärden per kvart.',
  energy_sharing_role_unknown: 'Rollen är okänd. Lägg till anläggningen som uttags- eller inmatningspunkt och kontrollera kund och nätföretag för kundens övriga punkter.',
}

function LinkStatus({ link }: { link: ServiceLinkOverview['links'][number] }) {
  if (link.status === 'requested') return <p className="text-sm">Mätvärden är begärda, start {formatAdminDate(link.startDate)}.</p>
  if (link.status === 'authorized') return <p className="text-sm">Begäran kan sändas i dag, start {formatAdminDate(link.startDate)}.</p>
  const reasons = link.missing.filter((code) => code !== 'energy_sharing_waiting_for_start_day')
  return (
    <div className="text-sm">
      {link.sendDay && link.missing.includes('energy_sharing_waiting_for_start_day')
        ? <p>Väntar. Begäran {reasons.length ? 'kan sändas' : 'sänds'} tidigast {formatAdminDate(link.sendDay)}.</p>
        : <p>Begäran hålls, start {formatAdminDate(link.startDate)}.</p>}
      {reasons.length ? <ul className="list-disc pl-5">{reasons.map((code) => <li key={code}>{HOLD_LABELS[code] ?? 'Begäran behöver kontrolleras.'}</li>)}</ul> : null}
    </div>
  )
}

export function ServiceLinks({ caseId, overview, failed }: { caseId: string; overview: ServiceLinkOverview | null; failed: boolean }) {
  if (failed || !overview) return <p role="alert" className="text-sm">Kopplade uppdrag kunde inte läsas.</p>
  const links = overview.links.filter((link) => link.caseId === caseId)
  const options = overview.options.filter((option) => option.caseId === caseId)
  return (
    <section className="space-y-2" aria-label="Begäran om mätvärden">
      {links.map((link) => <LinkStatus key={link.assignmentId} link={link} />)}
      {options.length ? (
        <form action={linkEnergySharingServiceAction} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="case_id" value={caseId} />
          <label className="text-sm">Koppla uppdrag för mätvärden
            <select name="assignment_id" className="block rounded border px-2 py-1">
              {options.map((option) => (
                <option key={option.assignmentId} value={option.assignmentId}>
                  Start {formatAdminDate(option.startDate)}{option.environment === 'test' ? ' (test)' : ''} · {option.assignmentId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded border px-3 py-1">Koppla</button>
          <p className="w-full text-sm">Ligger starten framåt sänds begäran automatiskt på startdagen.</p>
        </form>
      ) : null}
    </section>
  )
}
