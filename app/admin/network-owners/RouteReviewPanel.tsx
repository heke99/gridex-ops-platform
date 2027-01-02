'use client'

import { useActionState } from 'react'
import { reviewGridOwnerRoutes } from './route-review-actions'

const reasons = {
  duplicate: 'En annan post kan vara samma nätägare. Jämför organisationsnummer, Ediel-id och kopplade kunder innan du ändrar något.',
  address: 'Kontaktadressen skiljer sig. Kontrollera adressen med nätägaren via en känd kontaktväg.',
  subaddress: 'Underadressen för avtalsärenden skiljer sig. Kontrollera den med nätägaren via en känd kontaktväg.',
  address_and_subaddress: 'Både kontaktadress och underadress skiljer sig. Kontrollera båda med nätägaren via en känd kontaktväg.',
  ambiguous: 'Det finns flera besked för samma Ediel-id. Kontrollera nätägarens uppgifter och vägar.',
}

export default function RouteReviewPanel() {
  const [state, run, pending] = useActionState(reviewGridOwnerRoutes, null)
  return <section className="space-y-3 rounded-3xl border p-6 text-sm" aria-labelledby="owner-routes">
    <h2 id="owner-routes" className="text-lg font-semibold">Nätägarens väg i elregistret</h2>
    <p>Kontrollera gamla certifikatkopplingar, möjliga dubbletter och avvikande adresser. Inget meddelande skickas.</p>
    <form action={run} className="space-y-3" aria-busy={pending}>
      <button name="action" value="preview" type="submit" className="rounded-md border px-4 py-2" disabled={pending}>
        {pending ? 'Arbetar …' : 'Kontrollera nätägarnas vägar'}
      </button>
      {state?.kind === 'error' && <p role="alert">{state.message}</p>}
      {state?.kind === 'preview' && <>
        {!state.moves.length && !state.holds.length && <p role="status">Kontrollen hittade inga sådana fall.</p>}
        {state.moves.length > 0 && <>
          <h3 className="font-semibold">Kan flyttas till den verifierade vägen</h3>
          <p>Aktör, Ediel-id, adress och underadress stämmer. Bara kopplingen flyttas. Certifikatet och rätten att skicka ändras inte.</p>
          <ul>{state.moves.map(row => <li key={row.receiverEdielId}>Ediel-id {row.receiverEdielId} · {row.certificates} certifikat</li>)}</ul>
          {state.remaining > 0 && <p>Ytterligare {state.remaining} nätägare kan granskas vid nästa kontroll.</p>}
          <input type="hidden" name="proof" value={state.proof} />
          <button name="action" value="approve" type="submit" className="rounded-md border px-4 py-2 font-semibold" disabled={pending}>
            Godkänn och flytta kopplingarna för dessa {state.moves.length} nätägare
          </button>
        </>}
        {state.holds.length > 0 && <>
          <h3 className="font-semibold">Behöver granskas separat ({state.holds.length})</h3>
          <ul className="space-y-2">{state.holds.map(row => <li key={row.receiverEdielId}>
            <strong>Ediel-id {row.receiverEdielId}</strong> · {reasons[row.problem]}
          </li>)}</ul>
        </>}
      </>}
      {state?.kind === 'result' && <>
        {state.confirmed.length > 0 && <p role="status">Kvitto finns för Ediel-id {state.confirmed.join(', ')}. Kör certifikatkontrollen.</p>}
        {state.uncertain && <p role="alert">Flytten för Ediel-id {state.uncertain} kunde inte bekräftas. Vi stannade där. Kontrollera listan på nytt.</p>}
      </>}
    </form>
  </section>
}
