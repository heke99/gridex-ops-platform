import { adminProblem } from '@/lib/admin/adminProblem'
// R44.3 rad 145, 149, 150, 298: egna Z13S-begäranden och Z18S-avslut i S-läget för valt bolag.
// Hållna begäranden avgörs av en person (bakåtdaterad start, Sak.S07, eller 21-dagarsregeln).
// En person kontrollerar varje klar begäran och lämnar den till den befintliga utkorgen; meddelandet
// byggs då ur det granskade underlaget. Databasen prövar allt på nytt; ingenting skickas härifrån.
import {
  decideSModeRepeatHoldAction, decideSModeRetroactiveAction, handOffSModeEndAction, handOffSModeRequestAction, withdrawSModeRequestAction,
} from './s-mode-actions'

export type SModeRequestRow = {
  id: string
  environment: string
  reference: string
  status: string
  hold_reason: string | null
  hold_until: string | null
  requested_start: string
  counterpart: string
  points: string[]
}

export type SModeEndRow = {
  id: string
  environment: string
  permission_ref: string
  end_reason: string | null
  end_time: string | null
  end_queue_key: string | null
  end_requested_at: string | null
}

export type SModeActiveRow = { id: string, environment: string, permission_ref: string, metering_point_id: string, relation_start: string }

const HOLD_LABELS: Record<string, string> = {
  retroactive_sak_s07: 'Begärd start före sändningsdagen (Sak.S07): kräver ett uttryckligt besked',
  repeat_21_days: 'Ny begäran inom tre veckor efter ett avslag för samma kund och anläggning',
  repeat_answer_pending: 'Tidigare begäran för samma kund och anläggning saknar ännu svar',
  future_start: 'Begäran väntar till startdagen',
}

const END_REASONS = [
  ['B77', 'Syftet är uppfyllt (B77)'], ['B78', 'Sluttiden är nådd (B78)'], ['B79', 'Kunden har återkallat (B79)'], ['B80', 'Avtalet har upphört (B80)'],
] as const

/** Dagen i ett Ediel-värde (ÅÅÅÅMMDDttmm). */
const day = (value: string | null) => value ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : '–'
const place = (environment: string) => environment === 'production' ? 'produktion' : 'test'

const field = 'block rounded border px-2 py-1'

function Hidden({ name, value }: { name: string, value: string }) {
  return <input type="hidden" name={name} value={value} />
}

function Reference({ label }: { label: string }) {
  return <label className="text-sm">{label}<input name="decision_ref" required maxLength={200} className={field} /></label>
}

function Withdraw({ row }: { row: SModeRequestRow }) {
  return (
    <form action={withdrawSModeRequestAction} className="flex flex-wrap items-end gap-2">
      <Hidden name="request_id" value={row.id} /><Hidden name="environment" value={row.environment} />
      <label className="text-sm">Orsak<input name="reason" required maxLength={200} className={field} /></label>
      <button type="submit" className="rounded border px-3 py-1">Dra tillbaka begäran</button>
    </form>
  )
}

function EndPermission({ row }: { row: SModeActiveRow }) {
  return (
    <form action={handOffSModeEndAction} className="flex flex-wrap items-end gap-2">
      <Hidden name="relation_id" value={row.id} /><Hidden name="environment" value={row.environment} />
      <label className="text-sm">Orsak
        <select name="reason" required defaultValue="" className={field}>
          <option value="" disabled>Välj orsak</option>
          {END_REASONS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      <button type="submit" className="rounded border px-3 py-1">Avsluta i dag</button>
    </form>
  )
}

function HeldDecision({ row }: { row: SModeRequestRow }) {
  if (row.hold_reason === 'retroactive_sak_s07') {
    return (
      <form action={decideSModeRetroactiveAction} className="flex flex-wrap items-end gap-2">
        <Hidden name="request_id" value={row.id} /><Hidden name="environment" value={row.environment} />
        <label className="text-sm">Beslut
          <select name="decision" required defaultValue="" className={field}>
            <option value="" disabled>Välj beslut</option>
            <option value="approved">Godkänn begärd start</option>
            <option value="rejected">Avslå (skickas aldrig)</option>
          </select>
        </label>
        <Reference label="Uttryckligt besked (referens)" />
        <button type="submit" className="rounded border px-3 py-1">Spara beslut</button>
      </form>
    )
  }
  if (row.hold_reason !== 'repeat_answer_pending') return <Withdraw row={row} />
  return (
    <form action={decideSModeRepeatHoldAction} className="flex flex-wrap items-end gap-2">
      <Hidden name="request_id" value={row.id} /><Hidden name="environment" value={row.environment} />
      <label className="text-sm">Beslut
        <select name="decision" required defaultValue="" className={field}>
          <option value="" disabled>Välj beslut</option>
          <option value="release">Släpp trots att svar saknas</option>
          <option value="withdraw">Dra tillbaka begäran</option>
        </select>
      </label>
      <Reference label="Prövat underlag (referens)" />
      <button type="submit" className="rounded border px-3 py-1">Spara beslut</button>
    </form>
  )
}

function HandOff({ action, idName, id, environment }: { action: (formData: FormData) => Promise<void>, idName: string, id: string, environment: string }) {
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <Hidden name={idName} value={id} /><Hidden name="environment" value={environment} />
      <button type="submit" className="rounded border px-3 py-1">Lämna till utkorgen</button>
    </form>
  )
}

export function SModeRequestList({ requests, ends, active, failed }: { requests: SModeRequestRow[], ends: SModeEndRow[], active: SModeActiveRow[], failed: boolean }) {
  return (
    <section className="space-y-3 rounded border p-4" aria-label="Egna S-begäranden och avslut">
      <h2 className="text-lg font-medium">Begäranden och avslut från 1 april 2027</h2>
      <p>Kontrollera nätföretag, anläggning och start innan du lämnar en begäran till utkorgen. Alla kontroller görs om innan något läggs i kön.</p>
      {failed ? <p role="alert">{adminProblem('GX-EDIEL-D92', 'Begärandena kunde inte läsas med aktuell bolagsbehörighet.', 'access')}</p> : requests.length === 0 && ends.length === 0 && active.length === 0 ? <p>Inget väntar.</p> : (
        <ul className="divide-y">
          {requests.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">Begäran om energidelning till nätföretaget {row.counterpart} · {place(row.environment)}</p>
              <p className="text-sm">Anläggning {row.points.join(', ') || 'saknas'} · start {day(row.requested_start)} · referens {row.reference}</p>
              {row.status === 'held' ? (
                <>
                  <p className="text-sm">{HOLD_LABELS[row.hold_reason ?? ''] ?? row.hold_reason}{row.hold_until ? ` · kan skickas tidigast ${row.hold_until}` : ''}</p>
                  <HeldDecision row={row} />
                </>
              ) : <><HandOff action={handOffSModeRequestAction} idName="request_id" id={row.id} environment={row.environment} /><Withdraw row={row} /></>}
            </li>
          ))}
          {ends.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">Avslut av tillstånd {row.permission_ref} · orsak {row.end_reason ?? '–'} · slut {day(row.end_time)} · {place(row.environment)}</p>
              <p className="text-sm">Avslutet har inte skickats. Slutdagen blir den dag du lämnar det.</p>
              <HandOff action={handOffSModeEndAction} idName="relation_id" id={row.id} environment={row.environment} />
            </li>
          ))}
          {active.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">Godkänt tillstånd {row.permission_ref} · {place(row.environment)}</p>
              <p className="text-sm">Anläggning {row.metering_point_id} · från {day(row.relation_start)}</p>
              <EndPermission row={row} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
