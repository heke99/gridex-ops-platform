'use client'

import { useActionState } from 'react'
import { saveZ03InvoiceeAction } from '@/app/admin/operations/switches/[id]/invoicee-actions'
import type { Z03InvoiceeChoice } from '@/lib/ediel/production/z03InvoiceeChoice'

const control = 'mt-1 w-full rounded border border-slate-400 bg-white p-2 text-sm text-black'

/** Valet utan mottagarens id. Allt som formuläret får når webbläsaren. */
type ShownChoice = Exclude<Z03InvoiceeChoice, { kind: 'other' }> | Omit<Extract<Z03InvoiceeChoice, { kind: 'other' }>, 'id'> & { id?: never }

/** Valet av fakturamottagare i Z03. Id:t fylls aldrig i på nytt av sidan. */
export default function Z03InvoiceeForm({ switchRequestId, choice }: { switchRequestId: string; choice: ShownChoice | null }) {
  const [result, action, pending] = useActionState(saveZ03InvoiceeAction, null)
  const address = choice && choice.kind !== 'customer' ? choice : null
  const other = choice?.kind === 'other' ? choice : null
  return <form action={action} className="mt-3 space-y-3 text-sm">
    <input type="hidden" name="switch_request_id" value={switchRequestId} />
    <fieldset className="space-y-2">
      <legend className="font-medium text-slate-950">Vem ska ha fakturan?</legend>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="kind" value="customer" required defaultChecked={choice?.kind === 'customer'} />Kunden, till kundens egen adress</label>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="kind" value="address" required defaultChecked={choice?.kind === 'address'} />Kunden, till en annan adress</label>
      <label className="flex min-h-11 items-center gap-2"><input type="radio" name="kind" value="other" required defaultChecked={Boolean(other)} />En annan person eller ett annat företag</label>
    </fieldset>
    <fieldset className="grid gap-3 sm:grid-cols-3">
      <legend className="font-medium text-slate-950">Om någon annan än kunden ska ha fakturan</legend>
      <label>Mottagarens namn<input name="name" maxLength={70} defaultValue={other?.name} autoComplete="off" className={control} /></label>
      <label>Typ av id<select name="id_type" defaultValue={other?.idType ?? ''} className={control}><option value="">Välj</option><option value="SE1">Organisationsnummer</option><option value="SE2">Personnummer</option><option value="1">Födelsedatum</option></select></label>
      <label>Mottagarens eget id<input name="payer_id" maxLength={13} autoComplete="off" className={control} /></label>
      <p className="sm:col-span-3">Personnummer får bara användas om mottagaren har gått med på det.</p>
    </fieldset>
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="font-medium text-slate-950">Adress, om den inte är kundens egen</legend>
      <label>Gata<input name="street" maxLength={35} defaultValue={address?.street} autoComplete="off" className={control} /></label>
      <label>Postnummer<input name="postal_code" maxLength={10} defaultValue={address?.postalCode} autoComplete="off" className={control} /></label>
      <label>Ort<input name="city" maxLength={35} defaultValue={address?.city} autoComplete="off" className={control} /></label>
      <label>Land, två bokstäver<input name="country" maxLength={2} defaultValue={address?.country ?? 'SE'} autoComplete="off" className={control} /></label>
    </fieldset>
    <p>Valet gäller nästa anmälan i ärendet, även en omsändning eller ett återtagande. En anmälan som redan är skickad ändras inte.</p>
    <label className="block">Vad valet bygger på<input name="basis" required minLength={3} maxLength={300} placeholder="Till exempel kundens mejl och datum" autoComplete="off" className={control} /></label>
    <button disabled={pending} className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 font-semibold">Spara fakturamottagare</button>
    {result ? 'error' in result
      ? <p role="alert" className="text-red-800">{result.error}</p>
      : <p role="status" className="text-emerald-800">Valet är sparat. Ligger en anmälan redan i kö måste den göras på nytt.</p> : null}
  </form>
}
