import { adminProblem } from '@/lib/admin/adminProblem'
import { saveAlarmMailSettingsAction } from './alarm-mail-actions'
import type { AlarmMailStatus } from '@/lib/ediel/operations/alarmMail'

const FEEDBACK: Readonly<Record<string, string>> = {
  saved: 'Larmadressen är sparad.',
  invalid: 'Adressen sparades inte. Ange en giltig e-postadress och välj ett bolag.',
  not_saved: 'Adressen kunde inte bekräftas som sparad. Läs sidan på nytt innan du försöker igen.',
}
const FIELD = 'mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900'

/** Visar om larmen når en person med e-post, och låter en plattformsadministratör ange adressen. */
export default function AlarmMailSettings({ status, companies, feedback }: {
  status: AlarmMailStatus | null; companies: Array<{ id: string; name: string }>; feedback: string | null
}) {
  const missing = status !== null && (!status.recipientEmail || !status.sendingCompanyId)
  return (
    <section id="larm-via-epost" aria-labelledby="larm-via-epost-rubrik" className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6">
      <div>
        <h2 id="larm-via-epost-rubrik" className="text-lg font-semibold text-slate-900">Larm via e-post</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-700">
          Larm går till den som ansvarar för ärendet, annars till bolagets driftkontakt. Larmadressen används när ingen av dem finns eller när bolaget är okänt. Mejlen innehåller inga kunduppgifter.
        </p>
      </div>
      {feedback && Object.hasOwn(FEEDBACK, feedback) ? <p role={feedback === 'saved' ? 'status' : 'alert'} className="text-sm font-semibold text-slate-900">{FEEDBACK[feedback]}</p> : null}
      {status === null ? <p role="alert" className="text-sm font-semibold text-red-800">{adminProblem('GX-EDIEL-D108', 'Larmens e-postinställning kunde inte läsas.')}</p> : null}
      {missing ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-900">
          {status.recipientEmail
            ? 'Larm utan känt bolag skickas inte med e-post. Välj ett avsändande bolag.'
            : 'Larm utan ansvarig person har ingen e-postmottagare. De visas bara i systemet tills en larmadress är sparad.'}
        </p>
      ) : null}
      {status && status.withoutRecipient > 0 ? <p role="alert" className="text-sm font-semibold text-red-900">Öppna larm utan mottagare just nu: {status.withoutRecipient}.</p> : null}
      {status?.senderMissing ? <p role="alert" className="text-sm font-semibold text-red-900">Plattformens avsändaradress saknas. Inga larm skickas med e-post.</p> : null}
      {status && status.notDelivered > 0 ? (
        <p role="alert" className="text-sm font-semibold text-red-900">
          Det saknas bekräftad leverans för {status.notDelivered} larmmejl från de senaste sju dagarna.
          {status.queuedAfterAttempt > 0 ? (
            <> {status.queuedAfterAttempt} ligger kvar i kön efter ett sändningsförsök. Ett sådant mejl skickas inte automatiskt till en ny mottagare. Kontrollera leveransen innan du försöker igen.</>
          ) : ' Se Systemstatus.'}
        </p>
      ) : null}
      <form action={saveAlarmMailSettingsAction} className="grid gap-4 sm:grid-cols-2">
        <label htmlFor="alarm-mail-recipient" className="text-sm font-semibold text-slate-900">Larmadress
          <input id="alarm-mail-recipient" name="recipientEmail" type="email" required maxLength={320} defaultValue={status?.recipientEmail ?? ''} className={FIELD} />
        </label>
        <label htmlFor="alarm-mail-company" className="text-sm font-semibold text-slate-900">Avsändande bolag när bolaget är okänt
          <select id="alarm-mail-company" name="sendingCompanyId" required defaultValue={status?.sendingCompanyId ?? ''} className={FIELD}>
            <option value="" disabled>Välj bolag</option>
            {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
        </label>
        <div><button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white">Spara larmadress</button></div>
      </form>
    </section>
  )
}
