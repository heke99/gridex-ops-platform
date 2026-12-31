'use client'

import Link from 'next/link'
import { startTransition, useActionState, type ReactNode } from 'react'
import type { RouteProblem, RouteReviews } from '@/lib/ediel/security/certificateRouteMoves'
import { moveRouteAction, type MoveState } from './move-actions'

const owners = 'Nätägare'
const verify = <Link className="underline" href="/admin/ediel/actors">verifieringen av importerade nätägare</Link>
const problems: { kinds: RouteProblem[]; title: string; why: string; steps: ReactNode[] }[] = [
  { kinds: ['duplicate'], title: 'Nätägaren finns i två poster',
    why: 'Systemet vet inte vilken post som gäller och öppnar därför inte vägen.',
    steps: [`Öppna sidan ${owners} och sök på nätägarens namn.`,
      'Behåll posten som har Ediel-id. Kontrollera att kopian saknar Ediel-id och inte används av någon kund.',
      'Byt namn på kopian så att det tydligt framgår att den är en dubblett. Ändra inte posten med Ediel-id.',
      <>Kör {verify} igen.</>] },
  { kinds: ['address', 'subaddress', 'address_and_subaddress'], title: 'Adressen skiljer sig från elregistret',
    why: 'Den sparade adressen för nätägaren är inte den som står i elregistret. Certifikatet gäller den gamla adressen.',
    steps: ['Fråga nätägaren vilken adress som gäller. Använd en kontaktväg som du redan känner till.',
      <>Gäller registrets adress: ändra adressen på sidan {owners} och kör {verify} igen. Kontrollera sedan certifikatet för den nya adressen.</>,
      'Gäller den gamla adressen: ändra inget här. Be nätägaren rätta uppgiften i elregistret.'] },
]
const differs: Record<RouteProblem, string> = {
  duplicate: '', address: 'adressen', subaddress: 'underadressen', address_and_subaddress: 'adressen och underadressen',
}

function Move({ row }: { row: RouteReviews['moves'][number] }) {
  const [state, run, waiting] = useActionState<MoveState, { receiverEdielId: string; key: string }>(moveRouteAction, null)
  return <li className="space-y-2 py-3">
    <p><strong>Ediel-id {row.receiverEdielId}</strong> · {row.certificates === 1 ? 'ett certifikat' : `${row.certificates} certifikat`}</p>
    <div aria-busy={waiting}>
      <button type="button" disabled={waiting || state?.ok}
        onClick={() => startTransition(() => run({ receiverEdielId: row.receiverEdielId, key: row.key }))}
        className="rounded-md border px-4 py-2 font-medium disabled:cursor-wait disabled:opacity-60">
        {waiting ? 'Flyttar …' : `Flytta kopplingen för ${row.receiverEdielId}`}
      </button>
    </div>
    <p role="status">{state?.message}</p>
  </li>
}

export default function RouteMoves({ view }: { view: RouteReviews | null }) {
  if (!view) return <p role="alert">Uppgifterna om nätägarnas vägar kunde inte läsas. Ladda om sidan och prova igen.</p>
  return <section className="space-y-5 rounded-lg border p-4" aria-labelledby="route-moves">
    <h2 id="route-moves" className="text-xl font-semibold">Nätägare som behöver en åtgärd</h2>
    {view.moves.length > 0 && <div className="space-y-2">
      <h3 className="font-semibold">Certifikatet pekar på en gammal väg</h3>
      <p>Nätägare, Ediel-id, adress och underadress är desamma på den nya vägen, och den nya vägen är verifierad.
        Du kan flytta kopplingen. Certifikatet ändras inte och inget meddelande skickas. Den gamla kopplingen sparas.</p>
      <ul className="divide-y">{view.moves.map(row => <Move key={row.key} row={row}/>)}</ul>
    </div>}
    {problems.map(({ kinds, title, why, steps }) => {
      const rows = view.reviews.filter(row => kinds.includes(row.problem))
      return rows.length > 0 && <div key={title} className="space-y-2">
        <h3 className="font-semibold">{title} ({rows.length})</h3>
        <p>{why}</p>
        <ul className="list-disc pl-5">{rows.map(row => <li key={row.receiverEdielId}>
          Ediel-id {row.receiverEdielId}{differs[row.problem] && `: ${differs[row.problem]} skiljer sig`}</li>)}</ul>
        <p className="font-medium">Gör så här:</p>
        <ol className="list-decimal pl-5">{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      </div>
    })}
    {view.moves.length + view.reviews.length === 0 && <p>Inga nätägare behöver en åtgärd här.</p>}
  </section>
}
