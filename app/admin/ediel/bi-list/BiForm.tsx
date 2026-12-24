'use client'

import { lazy, Suspense, useActionState } from 'react'
import { inspectBi } from './actions'

const BiResult = lazy(() => import('./BiResult'))

const field = 'mt-1 block w-full rounded border border-slate-400 bg-white p-2'

export default function BiForm({ company, today }: { company: string; today: string }) {
  const [state, submit, pending] = useActionState(inspectBi.bind(null, company), null)
  const result = state && 'result' in state ? state.result : null
  return <>
    <p>Välj en mottagen fil och jämför med registret för en viss dag. Vi visar bara anläggningar där bolagets behörighet i den valda rollen har styrkts på ändringsdagen. Förhandsgranskningen sparar inte filen och ändrar inga register.</p>
    <form action={submit} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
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
    {!pending && result && <Suspense fallback={<p role="status">Läser resultatet…</p>}>
      <BiResult result={result} />
    </Suspense>}
  </>
}
