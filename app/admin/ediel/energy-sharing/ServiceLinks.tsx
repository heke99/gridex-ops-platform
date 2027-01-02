import { adminProblem } from '@/lib/admin/adminProblem'
// D26, SV.10: kopplingen mellan delningsärendet och tjänsteuppdraget som begär mätvärden.
// Databasen avgör läget (gridex_energy_sharing_link_overview_v1).
import Link from 'next/link'
import { formatAdminDate, formatAdminDateTime } from '@/lib/ui/format'
import { linkEnergySharingServiceAction } from './actions'
import { createSModeRequestAction } from './s-mode-actions'

export type ServiceLinkOverview = {
  links: { caseId: string; assignmentId: string; startDate: string; caseStartDate: string | null; status: string; missing: string[]; sendDay: string | null; reason: string | null; lastAttemptAt: string | null; lastHold: string[] }[]
  options: { caseId: string; assignmentId: string; environment: string; startDate: string }[]
}

const HOLD_LABELS: Record<string, string> = {
  energy_sharing_case_not_confirmed: 'Ärendet är inte bekräftat.',
  energy_sharing_case_start_missing: 'Ärendet saknar startdatum. Fyll i det.',
  energy_sharing_case_start_mismatch: 'Ärendet och uppdraget har olika startdatum. Rätta det som är fel.',
  energy_sharing_link_scope_mismatch: 'Uppdraget passar inte längre ärendet. Kontrollera kund, miljö och anläggning.',
  energy_sharing_start_outside_window: 'Starten är för tidig. Den får ligga högst tre år bakåt och varken före nätavtalets start eller före den 1 januari 2027. Rätta datumet i uppdraget.',
  sharing_s19_required: 'Från den 1 april 2027 görs begäran på ett nytt sätt. Den gamla begäran sänds inte.',
  energy_sharing_activation_required: 'Energidelning är inte aktiverad för bolaget.',
  energy_sharing_quarter_metering_required: 'Uppdraget måste gälla mätvärden per kvart.',
  z13_repeat_within_21_days: 'Samma begäran har redan sänts och får inte upprepas inom 21 dagar.',
  sharing_start_question_open: 'Frågan om startdatumet är inte avgjord.',
  energy_sharing_request_failed: 'Sändningen misslyckades. Driften har fått ett larm.',
  energy_sharing_role_unknown: 'Rollen är okänd. Lägg till anläggningen som uttags- eller inmatningspunkt och kontrollera kund och nätföretag för kundens övriga punkter.',
}

const Reasons = ({ codes }: { codes: string[] }) => codes.length
  ? <ul className="list-disc pl-5">{[...new Set(codes.map((code) => HOLD_LABELS[code] ?? 'Begäran behöver kontrolleras.'))].map((label) => <li key={label}>{label}</li>)}</ul> : null

/** Knappen visas när inget annat saknas. Servern prövar allt på nytt. */
function NewRequest({ link, open }: { link: ServiceLinkOverview['links'][number]; open: boolean }) {
  if (!link.missing.includes('sharing_s19_required')) return null
  if (!open) return <p>Den nya begäran om energidelning kan göras från den 1 april 2027.</p>
  if (link.missing.some((code) => code !== 'sharing_s19_required' && code !== 'energy_sharing_waiting_for_start_day')) return null
  return (
    <form action={createSModeRequestAction} className="mt-1">
      <input type="hidden" name="assignment_id" value={link.assignmentId} />
      <button type="submit" className="rounded border px-3 py-1">Gör ny begäran om energidelning</button>
      <p>Begäran sparas överst på sidan. Du kontrollerar den och lämnar den till utkorgen där.</p>
    </form>
  )
}

function LinkStatus({ link, open }: { link: ServiceLinkOverview['links'][number]; open: boolean }) {
  const dates = <p>Start i ärendet: {link.caseStartDate ? formatAdminDate(link.caseStartDate) : 'saknas'}. Start i uppdraget: {formatAdminDate(link.startDate)}.</p>
  const settled = {
    requested: 'Mätvärden är begärda.',
    queued: 'Begäran ligger i kön men har inte sänts ännu.',
    cancelled: 'Begäran är annullerad och har inte sänts. Nätföretaget får ingen begäran, och en ny begäran för samma tillstånd ger tillbaka den annullerade.',
    failed: 'Sändningen av begäran misslyckades. Mätvärden är inte begärda.',
  }[link.status]
  if (settled) {
    return (
      <div className="text-sm">
        <p>{settled}</p>{dates}
        {link.status === 'cancelled' || link.status === 'failed'
          ? <p>Orsak: {link.reason ? HOLD_LABELS[link.reason] ?? link.reason : 'ingen orsak är sparad på meddelandet'}.</p> : null}
      </div>
    )
  }
  if (link.status === 'authorized') {
    return (
      <div className="text-sm">
        <p>Begäran kan sändas i dag. <Link href="/admin/customer-info-requests" className="underline">Öppna begäran om mätvärden</Link></p>
        {dates}
        {link.lastHold.length ? <p>Senaste försöket{link.lastAttemptAt ? ` ${formatAdminDateTime(link.lastAttemptAt)}` : ''} hölls:</p> : null}
        <Reasons codes={link.lastHold} />
      </div>
    )
  }
  const reasons = link.missing.filter((code) => code !== 'energy_sharing_waiting_for_start_day')
  return (
    <div className="text-sm">
      {/* Från april sänds den här begäran aldrig, så den väntar inte på något. */}
      {link.sendDay && link.missing.includes('energy_sharing_waiting_for_start_day') && !link.missing.includes('sharing_s19_required')
        ? <p>Väntar. Begäran {reasons.length ? 'kan sändas' : 'sänds'} tidigast {formatAdminDate(link.sendDay)}.</p>
        : <p>{link.status === 'stopped' ? 'Begäran i kön är stoppad och har inte sänts.' : 'Begäran hålls.'}</p>}
      {dates}
      <Reasons codes={reasons} />
      <NewRequest link={link} open={open} />
    </div>
  )
}

export function ServiceLinks({ caseId, overview, failed, open }: { caseId: string; overview: ServiceLinkOverview | null; failed: boolean; open: boolean }) {
  if (failed || !overview) return <p role="alert" className="text-sm">{adminProblem('GX-EDIEL-D93', 'Kopplade uppdrag kunde inte läsas.')}</p>
  const links = overview.links.filter((link) => link.caseId === caseId)
  const options = overview.options.filter((option) => option.caseId === caseId)
  return (
    <section className="space-y-2" aria-label="Begäran om mätvärden">
      {links.length ? null : <p className="text-sm">Ärendet är inte kopplat till något uppdrag. Mätvärden begärs inte för energidelningen förrän det är kopplat.{options.length ? '' : ' Det finns inget uppdrag som passar ärendet.'}</p>}
      {links.map((link) => <LinkStatus key={link.assignmentId} link={link} open={open} />)}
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
