'use client'

import { useActionState } from 'react'
import { reviewCatalogReceipt } from './reviewCatalogReceipt'

export default function CatalogReceiptReview({ companyId, customerId, contractId, snapshotId, fixed, dynamic }: {
  companyId: string; customerId: string; contractId: string; snapshotId: string; fixed: boolean; dynamic: boolean
}) {
  const [message, submit, pending] = useActionState(
    (_previous: string, form: FormData) => reviewCatalogReceipt(companyId, customerId, contractId, snapshotId, form), '')
  return (
    <details className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
      <summary className="cursor-pointer font-semibold">Kontrollera ofullständigt prisunderlag</summary>
      <form className="mt-3 grid gap-3" action={submit}>
        <p>Kontrollera kund, avtal, elområde, datum och alla prisdelar mot det signerade originalet.
          Vid avvikelse lämnas avtalet till granskning. Vid överensstämmelse sparas ett nytt priskvitto och avtalet registreras som signerat.</p>
        <label>Signerad PDF <input type="file" name="agreement" required accept="application/pdf" /></label>
        <label>Signeringsdatum <input type="date" name="signedDate" required /></label>
        {fixed && <label>Fast pris enligt originalet i öre/kWh <input type="text" name="fixedOre" inputMode="decimal" /></label>}
        {dynamic && <label><input type="checkbox" name="consent" /> Originalet innehåller kundens samtycke till dynamiskt elpris.</label>}
        <label>Jämförelse
          <select name="decision" required defaultValue="">
            <option value="">Välj resultat</option>
            <option value="review">Avvikelse eller osäkerhet, skapa ärende</option>
            <option value="match">Alla uppgifter stämmer, registrera signerat avtal</option>
          </select>
        </label>
        <button type="submit" className="rounded-xl border bg-white p-2 font-semibold" disabled={pending}>
          {pending ? 'Kontrollerar…' : 'Spara bedömning'}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  )
}
