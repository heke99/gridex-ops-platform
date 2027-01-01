'use client'

import { startTransition, useActionState } from 'react'
import type { IssuerListView } from '@/lib/ediel/security/crl/issuerLists'
import { fetchListsAction, type ListFetchState } from './list-actions'

const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', dateStyle: 'short', timeStyle: 'short' })
const at = (value: string) => date.format(new Date(value))

function Operations({ text }: { text: string }) {
  return <details className="text-sm"><summary>Uppgifter till driften</summary><p>{text}</p></details>
}

export default function IssuerLists({ view }: { view: IssuerListView | null }) {
  const [state, run, waiting] = useActionState<ListFetchState>(fetchListsAction, { results: null, error: null })
  return <section className="space-y-3 rounded-lg border p-4" aria-labelledby="issuer-lists">
    <h2 id="issuer-lists" className="text-xl font-semibold">Spärrlistor från certifikatutfärdarna</h2>
    <p>Listorna visar vilka certifikat som är spärrade. De hämtas automatiskt minst en gång per dygn. Båda måste
      vara hämtade och gälla innan en väg kan öppnas för sändning. Går en ny lista inte att hämta används den senaste vidare, och driften får ett larm.</p>
    {view
      ? <>
        <ul className="divide-y">
          {view.lists.map(list => <li key={list.version} className="space-y-1 py-3">
            <p><strong>{list.issuer}</strong>: {list.current ? 'hämtad och gäller' : list.fetchedAt ? 'har gått ut' : 'saknas'}</p>
            {list.fetchedAt && list.nextUpdate &&
              <p className="text-sm text-slate-700">Hämtad {at(list.fetchedAt)}, senast kontrollerad {at(list.checkedAt ?? list.fetchedAt)}, giltig till {at(list.nextUpdate)}</p>}
            {list.problem && <p className="text-sm">{list.problem}{list.failedAt && ` Senaste försöket: ${at(list.failedAt)}.`}</p>}
            {list.operations && <Operations text={list.operations}/>}
          </li>)}
        </ul>
        <p className="font-medium">{view.ready ? 'Båda listorna är hämtade och gäller.' : 'Vägar kan inte öppnas för sändning ännu.'}</p>
      </>
      : <p role="alert">Uppgifterna om spärrlistorna kunde inte läsas. Ladda om sidan och prova igen.</p>}
    <div aria-busy={waiting}>
      <button type="button" onClick={() => startTransition(run)} disabled={waiting}
        className="rounded-md border px-4 py-2 font-medium disabled:cursor-wait disabled:opacity-60">
        {waiting ? 'Hämtar …' : 'Hämta listorna nu'}
      </button>
      <p className="mt-1 text-sm text-slate-700">Inget meddelande skickas till någon.</p>
    </div>
    <div role="status">
      {state.error && <p>{state.error}</p>}
      {state.results?.map(result => <div key={result.version}><p>EDIEL CA {result.version}: {result.message}</p>
        {result.operations && <Operations text={result.operations}/>}</div>)}
    </div>
  </section>
}
