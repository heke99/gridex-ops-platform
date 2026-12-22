// R44.3 rad 145, 149, 150, 298: egna Z13S-begäranden och Z18S-avslut i S-läget för valt bolag.
// Hållna begäranden avgörs av en person (bakåtdaterad start, Sak.S07, eller 21-dagarsregeln);
// klara begäranden och förberedda avslut lämnas till den befintliga utkorgen med ett förberett
// meddelande i samma bolag. Databasen prövar allt på nytt; ingenting skickas härifrån.
import {
  decideSModeRepeatHoldAction, decideSModeRetroactiveAction, handOffSModeEndAction, handOffSModeRequestAction,
} from './s-mode-actions'

export type SModeRequestRow = {
  id: string
  environment: string
  reference: string
  status: string
  hold_reason: string | null
  hold_until: string | null
  requested_start: string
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

const HOLD_LABELS: Record<string, string> = {
  retroactive_sak_s07: 'Begärd start före sändningsdagen (Sak.S07): kräver ett uttryckligt besked',
  repeat_21_days: 'Ny begäran inom tre veckor efter ett avslag för samma kund och anläggning',
  repeat_answer_pending: 'Tidigare begäran för samma kund och anläggning saknar ännu svar',
}

const field = 'block rounded border px-2 py-1'

function Hidden({ name, value }: { name: string, value: string }) {
  return <input type="hidden" name={name} value={value} />
}

function Reference({ label }: { label: string }) {
  return <label className="text-sm">{label}<input name="decision_ref" required maxLength={200} className={field} /></label>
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
  return (
    <form action={decideSModeRepeatHoldAction} className="flex flex-wrap items-end gap-2">
      <Hidden name="request_id" value={row.id} /><Hidden name="environment" value={row.environment} />
      <label className="text-sm">Beslut
        <select name="decision" required defaultValue="" className={field}>
          <option value="" disabled>Välj beslut</option>
          {row.hold_reason === 'repeat_answer_pending' ? <option value="release">Släpp trots att svar saknas</option> : null}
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
      <label className="text-sm">Förberett meddelande (id)<input name="prepared_message_id" required className={field} /></label>
      <button type="submit" className="rounded border px-3 py-1">Lämna till utkorgen</button>
    </form>
  )
}

export function SModeRequestList({ requests, ends, failed }: { requests: SModeRequestRow[], ends: SModeEndRow[], failed: boolean }) {
  return (
    <section className="space-y-3 rounded border p-4" aria-label="Egna S-begäranden och avslut">
      <h2 className="text-lg font-medium">S-läge: egna begäranden och avslut</h2>
      <p>Hållna begäranden avgörs här. En klar begäran eller ett förberett avslut lämnas till utkorgen med ett förberett meddelande för samma kund; kontrollerna görs om innan något köas.</p>
      {failed ? <p role="alert">Begärandena kunde inte läsas med aktuell bolagsbehörighet.</p> : requests.length === 0 && ends.length === 0 ? <p>Inget väntar.</p> : (
        <ul className="divide-y">
          {requests.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">Z13S · referens {row.reference} · start {row.requested_start} · {row.environment === 'production' ? 'produktion' : 'test'}</p>
              {row.status === 'held' ? (
                <>
                  <p className="text-sm">{HOLD_LABELS[row.hold_reason ?? ''] ?? row.hold_reason}{row.hold_until ? ` · kan skickas tidigast ${row.hold_until}` : ''}</p>
                  <HeldDecision row={row} />
                </>
              ) : <HandOff action={handOffSModeRequestAction} idName="request_id" id={row.id} environment={row.environment} />}
            </li>
          ))}
          {ends.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">Z18S · tillstånd {row.permission_ref} · orsak {row.end_reason ?? '–'} · slut {row.end_time ?? '–'}</p>
              <HandOff action={handOffSModeEndAction} idName="relation_id" id={row.id} environment={row.environment} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
