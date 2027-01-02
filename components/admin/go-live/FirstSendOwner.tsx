import Link from 'next/link'
import { assignFirstSendOwnerAction } from '@/app/admin/platform/go-live/first-mail-actions'
import PendingButton from '@/components/admin/PendingButton'
import type { FirstSendOwnerView } from '@/lib/email/firstSendOwner'

/** En superadmin utser vem i bolaget som godkänner. Gäller tills valet ändras. */
export function FirstSendOwner({ companyId, view }: { companyId: string; view: FirstSendOwnerView | null }) {
  return <section id="godkannare" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-800">
    <h2 className="text-lg font-semibold text-slate-950">Utse den som godkänner</h2>
    <p>En person i bolaget godkänner det första mejlet av varje slag och den första anmälan om leverantörsbyte. Valet gäller tills du ändrar det.</p>
    {!view ? <p role="alert">Det gick inte att läsa vem som är utsedd. Läs in sidan igen.</p> : <>
      <p>{view.currentName ? <>Utsedd nu: <strong>{view.currentName}</strong></> : 'Ingen är utsedd. De första mejlen till kunder väntar tills någon är det.'}</p>
      {view.candidates.length ? <form action={assignFirstSendOwnerAction.bind(null, companyId)} className="space-y-3">
        <label className="block font-medium">Person som får godkänna
          <select name="owner_membership" required defaultValue={view.currentMembershipId ?? (view.candidates.length === 1 ? view.candidates[0].membershipId : '')} className="mt-1 block w-full max-w-xl rounded-xl border border-slate-300 px-3 py-2 font-normal">
            <option value="" disabled>Välj person</option>
            {view.candidates.map(person => <option key={person.membershipId} value={person.membershipId}>{person.name}{person.self ? ' (du)' : ''}</option>)}
          </select>
        </label>
        {view.startsOver ? <p className="text-amber-900">Byter du person måste den nya godkänna en första anmälan igen. Innan dess kan inga nya elavtal signeras.</p> : null}
        <PendingButton className="min-h-11 rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white" pendingLabel="Sparar">Utse den som godkänner</PendingButton>
      </form> : <p>Ingen person är klar att godkänna. Kontrollera att den första bolagsansvariga har godkänt inbjudan och har rätt att hantera byten. <Link href={`/admin/companies/${companyId}/users`} className="font-semibold underline">Kontrollera bolagets användare</Link>.</p>}
    </>}
  </section>
}
