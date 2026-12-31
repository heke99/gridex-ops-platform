import Link from 'next/link'
import { saveAnswerAlarmRecipientAction } from '@/app/admin/platform/go-live/answer-alarm-actions'
import PendingButton from '@/components/admin/PendingButton'
import type { AnswerAlarmRecipientView } from '@/lib/ediel/operations/answerAlarm'

const warning = 'rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900'

/** En superadmin väljer vem i bolaget som får mejl när ett meddelande måste besvaras inom 30 minuter. */
export function AnswerAlarmRecipient({ companyId, view }: { companyId: string; view: AnswerAlarmRecipientView | null }) {
  return <section id="svarslarm" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-lg font-semibold text-slate-950">Mejl när ett meddelande måste besvaras</h2>
    <p>Vissa meddelanden måste en person besvara inom 30 minuter. Då går ett mejl direkt. Om det skickades före de sista 10 minuterna och svar fortfarande saknas får samma mottagare en påminnelse.</p>
    <p>En bekräftelse på byte eller inflyttning som inte hör till något byte hos oss går alltid till bolagets ägare. Det går inte att välja bort.</p>
    {!view ? <p role="alert">Det gick inte att läsa vem som får mejlen. Läs in sidan igen.</p> : <>
      {view.owners.length ? <p>Aktiva ägare: <strong>{view.owners.join(', ')}</strong></p>
        : <p role="alert" className={warning}>Bolaget har ingen aktiv ägare med inloggning. <Link href={`/admin/companies/${companyId}/users`} className="font-semibold underline">Lägg till en ägare</Link>.{view.currentUserId ? ' Till dess går bekräftelserna till bolagets driftkontakt eller plattformens larmadress. Övriga mejl går till den valda personen.' : ' Till dess går mejlen till bolagets driftkontakt eller plattformens larmadress.'}</p>}
      {view.chosenUnavailable ? <p role="alert" className={warning}>Den valda personen är inte längre aktiv eller får inte längre svara. Välj en annan.</p>
        : !view.currentUserId ? <p role="alert" className={warning}>Ingen är vald. {view.owners.length ? 'Alla mejl går till bolagets ägare.' : 'Välj en person.'}</p> : null}
      {view.notSent > 0 ? <p role="alert" className={warning}>{view.notSent} mejl de senaste sju dagarna har inte gått iväg som de ska. Kontrollera uppgifterna i bolaget.</p> : null}
      {view.candidates.length ? <form action={saveAnswerAlarmRecipientAction.bind(null, companyId)} className="space-y-3">
        <label className="block font-medium">Vem ska få övriga mejl?
          <select name="answer_alarm_person" defaultValue={view.currentUserId ?? ''} className="mt-1 block w-full max-w-xl rounded-xl border border-slate-300 px-3 py-2 font-normal">
            <option value="">Ingen vald: bolagets ägare</option>
            {view.candidates.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
          </select>
        </label>
        <PendingButton className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" pendingLabel="Sparar">Spara valet</PendingButton>
      </form> : <p>Ingen i bolaget har rätt att svara på meddelanden. Ge en person den rätten först.</p>}
    </>}
  </section>
}
