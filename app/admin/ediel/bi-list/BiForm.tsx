'use client'

import { useActionState, useState } from 'react'
import { inspectBi } from './actions'

const field = 'mt-1 block w-full rounded border border-slate-400 bg-white p-2'

export default function BiForm({ company, today }: { company: string; today: string }) {
  const [state, submit, pending] = useActionState(inspectBi.bind(null, company), null)
  const [offset, setOffset] = useState(0)
  const result = state && 'result' in state ? state.result : null
  return <>
    <p>Välj en mottagen fil och jämför med registret för en viss dag. Vi visar bara anläggningar där bolagets behörighet i den valda rollen har styrkts på ändringsdagen. Förhandsgranskningen sparar inte filen och ändrar inga register.</p>
    <form action={submit} onSubmit={() => setOffset(0)} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
      <label>Miljö<select className={field} name="environment" required defaultValue="">
        <option value="" disabled>Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option>
      </select></label>
      <label>Bolagets roll<select className={field} name="role" required defaultValue="">
        <option value="" disabled>Välj roll</option><option value="DDQ">Elhandlare (DDQ)</option><option value="DGI">Energitjänsteföretag (DGI)</option>
      </select></label>
      <label>Visa uppgifter för<input className={field} required type="date" name="day" defaultValue={today} /></label>
      <label>BI-fil, högst 10 MiB och 500 detaljrader<input className={field} type="file" name="file" required /></label>
      <button disabled={pending} className="rounded bg-slate-900 px-4 py-2 text-white">{pending ? 'Kontrollerar…' : 'Förhandsgranska'}</button>
    </form>
    {!pending && state && 'error' in state && <p role="alert">{state.error}</p>}
    {!pending && result && <section className="space-y-3">
      <h2 className="text-xl font-semibold">Enligt listan den {result.day}</h2>
      <p>Mottagare {result.recipient} · {result.role} · {result.environment === 'production' ? 'Produktion' : 'Test'} · Ändringen gäller från {result.effective}</p>
      {result.needsReview && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-amber-950">
        {result.rows.length ? 'Vissa rader har utelämnats.' : 'Inga rader kunde visas.'} Be en handläggare kontrollera bolagets rätt till anläggningarna på ändringsdagen.
      </p>}
      {result.rows.length > 0 && <>
        <div className="overflow-auto"><table className="w-full text-left">
          <thead><tr><th>Anläggning</th><th>Kodlista</th><th>Nätområde</th><th>Nätföretagets Ediel-id</th></tr></thead>
          <tbody>{result.rows.slice(offset, offset + 50).map((row, i) => <tr key={offset+i} className="border-t">
            <td>{row.point}</td><td>{row.agency}</td><td>{row.area}</td><td>{row.network}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="flex gap-4">
          <button className="underline disabled:opacity-40" disabled={!offset} onClick={() => setOffset(offset - 50)}>Föregående</button>
          <span>{offset + 1}–{Math.min(offset + 50, result.rows.length)} av {result.rows.length}</span>
          <button className="underline disabled:opacity-40" disabled={offset + 50 >= result.rows.length} onClick={() => setOffset(offset + 50)}>Nästa</button>
        </div>
      </>}
    </section>}
  </>
}
