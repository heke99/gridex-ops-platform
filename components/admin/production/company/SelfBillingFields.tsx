import type { Settings } from '@/lib/production/selfBilling'
import NoticeFields from './NoticeFields'

export const selfBillingFormClass = 'grid gap-4 [&_input]:block [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:p-2 [&_textarea]:block [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:p-2'

/** F4: ett enda fält för texten. Den sparas i självfaktureringen och i alla gällande och planerade villkor samtidigt. */
export default function SelfBillingFields({ settings: s, today }: { settings: Settings | null; today: string }) {
  return (
    <>
      <label>Avtalstext<textarea name="termsText" required rows={4} defaultValue={s?.termsText}/></label>
      <label>Hur godkänner kunden varje faktura?
        <select name="approvalMethod" className="block rounded-lg border p-2" required defaultValue={s?.approvalMethod??''}>
          <option value="" disabled>Välj</option><option value="explicit">Aktivt godkännande</option><option value="silent">Tyst godkännande</option>
        </select>
      </label>
      <label>Beskriv hur godkännandet går till<textarea name="approvalInstructions" required defaultValue={s?.approvalInstructions}/></label>
      <fieldset className="grid gap-3 rounded-xl border p-4">
        <legend>Vid tyst godkännande</legend>
        <label>Antal dagar för invändning<input name="objectionDays" inputMode="numeric" pattern="[1-9][0-9]*" defaultValue={s?.objectionDays??''}/></label>
        <label className="flex items-center gap-2"><input className="!w-auto" type="checkbox" name="objectionFrom" value="issuedOn" defaultChecked={s?.objectionFrom==='issuedOn'}/>Avtalet räknar dagarna från den dag fakturan skickas</label>
        <label>Hur invänder kunden?<textarea name="objectionInstructions" defaultValue={s?.objectionInstructions??''}/></label>
      </fieldset>
      <NoticeFields today={today} notifiedOn={null} required={false}/>
      <p>Ändrar du bara hur kunden godkänner eller invänder kan du lämna beskedet tomt. Ändrar du avtalstexten måste du välja vilka som berörs.</p>
      <label>Ny avtalstext gäller från<input type="date" name="valid_from" min={today}/></label>
    </>
  )
}
