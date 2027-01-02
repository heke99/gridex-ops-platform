import { adminProblem } from '@/lib/admin/adminProblem'
import { saveWrongRecipientErasureAction } from './wrong-recipient-erasure-actions'
import type { WrongRecipientErasureSetting } from '@/lib/ediel/operations/wrongRecipientErasure'

const FEEDBACK: Readonly<Record<string, string>> = {
  saved: 'Inställningen är sparad.',
  invalid: 'Inställningen sparades inte. Skriv ett skäl med minst fem tecken.',
  not_saved: 'Inställningen kunde inte bekräftas som sparad. Läs sidan på nytt innan du försöker igen.',
}

/** SV.11: om innehållet i ett PRODAT till fel mottagare ska tas bort när svaret är sänt. */
export default function WrongRecipientErasureSettings({ setting, feedback }: { setting: WrongRecipientErasureSetting | null; feedback: string | null }) {
  return (
    <section id="fel-mottagare" aria-labelledby="fel-mottagare-rubrik" className="space-y-4 rounded-3xl border border-slate-200 bg-white p-6">
      <div>
        <h2 id="fel-mottagare-rubrik" className="text-lg font-semibold text-slate-900">Meddelanden till fel mottagare</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-700">
          När den är på tas innehållet i ett avtalsmeddelande till fel mottagare bort så snart svaret är sänt, och brevet tas bort ur brevlådan. Det går inte att ångra. Tider, hash, svar och händelser behålls.
        </p>
        <p className="mt-1 max-w-3xl text-sm font-semibold text-slate-900">Innehållet tas då bort även ur ändringsloggen. Loggen behåller tid, avsändare, kontrollsumma och vårt svar.</p>
        <p className="mt-1 max-w-3xl text-sm text-slate-700">Bär mejlet även annat, till exempel text eller en bilaga, tas inget bort. Det blir ett ärende och brevet ligger kvar.</p>
      </div>
      {feedback && Object.hasOwn(FEEDBACK, feedback) ? <p role={feedback === 'saved' ? 'status' : 'alert'} className="text-sm font-semibold text-slate-900">{FEEDBACK[feedback]}</p> : null}
      {setting === null ? <p role="alert" className="text-sm font-semibold text-red-800">{adminProblem('GX-EDIEL-D109', 'Inställningen kunde inte läsas.')}</p> : (
        <form action={saveWrongRecipientErasureAction} className="space-y-3">
          <p className="text-sm text-slate-900">Borttagning: <strong>{setting.enabled ? 'På' : 'Av'}</strong></p>
          <input type="hidden" name="enabled" value={setting.enabled ? 'false' : 'true'} />
          <label htmlFor="wrong-recipient-reason" className="block max-w-xl text-sm font-semibold text-slate-900">Skäl
            <input id="wrong-recipient-reason" name="reason" required minLength={5} maxLength={500} className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-900" />
          </label>
          <button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2 text-sm font-semibold text-white">{setting.enabled ? 'Stäng av borttagningen' : 'Slå på borttagningen'}</button>
        </form>
      )}
    </section>
  )
}
