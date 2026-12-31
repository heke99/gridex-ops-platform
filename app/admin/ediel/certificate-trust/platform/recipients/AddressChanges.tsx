'use client'

import { startTransition, useActionState } from 'react'
import type { AddressChange } from '@/lib/ediel/security/recipientAddressChange'
import { changeAddressAction, type AddressState } from './address-actions'

function Change({ row }: { row: AddressChange }) {
  const [state, run, waiting] = useActionState<AddressState, AddressChange>(changeAddressAction, null)
  return <li className="space-y-2 py-3">
    <p><strong>Ediel-id {row.receiverEdielId}</strong></p>
    <div aria-busy={waiting}>
      <button type="button" disabled={waiting || state?.ok} onClick={() => startTransition(() => run(row))}
        className="rounded-md border px-4 py-2 font-medium disabled:cursor-wait disabled:opacity-60">
        {waiting ? 'Hämtar …' : `Hämta nytt certifikat för ${row.receiverEdielId}`}
      </button>
    </div>
    <p role="status">{state?.message}</p>
  </li>
}

export default function AddressChanges({ rows }: { rows: AddressChange[] | null }) {
  if (!rows) return <p role="alert">Uppgifterna om nätägare med ny adress kunde inte läsas. Ladda om sidan och prova igen.</p>
  if (!rows.length) return null
  return <section className="space-y-2 rounded-lg border p-4" aria-labelledby="address-changes">
    <h2 id="address-changes" className="text-xl font-semibold">Nätägare som har bytt adress ({rows.length})</h2>
    <p>Den nya adressen är bekräftad i elregistret, men det sparade certifikatet hör till den gamla adressen.
      Hämta certifikatet för den nya adressen. Kör sedan certifikatkontrollen och godkänn nätägaren på nytt.</p>
    <p>Inget meddelande skickas, och den gamla adressen öppnas inte. Det gamla certifikatet sparas i arkivet.</p>
    <ul className="divide-y">{rows.map(row => <Change key={row.key} row={row}/>)}</ul>
  </section>
}
