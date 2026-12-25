import { selfBillingRpc, type Configuration } from '@/lib/production/selfBilling'
import { saveSelfBillingSettingsAction } from './self-billing-actions'

export default async function SelfBillingSettings({companyId,actorUserId}:{companyId:string;actorUserId:string}) {
  const config = await selfBillingRpc<Configuration>('ediel_read_self_billing_v1',{p_company_id:companyId,p_actor_user_id:actorUserId}).catch(()=>null)
  if (!config) return <p role="alert">Villkoren för självfakturering kunde inte läsas.</p>
  const s = config.settings
  return <section id="self-billing" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-6 text-sm shadow-sm">
    <h2 className="text-lg font-bold">Självfakturering av elproduktion</h2>
    <p>Använd samma avtalstext i mottagningsvillkoren och produktionsavtalet. Kundens medgivande och nummerserie registreras på kundkortet.</p>
    <form action={saveSelfBillingSettingsAction} className="grid gap-4 [&_input]:block [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:p-2 [&_textarea]:block [&_textarea]:w-full [&_textarea]:rounded-lg [&_textarea]:border [&_textarea]:p-2">
      <input type="hidden" name="company_id" value={companyId}/>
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
        <label className="flex items-center gap-2"><input className="!w-auto" type="checkbox" name="objectionFrom" value="issuedOn" defaultChecked={s?.objectionFrom==='issuedOn'}/>Avtalet räknar dagarna från fakturadagen</label>
        <label>Hur invänder kunden?<textarea name="objectionInstructions" defaultValue={s?.objectionInstructions??''}/></label>
      </fieldset>
      <button className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white">Spara ny version</button>
    </form>
  </section>
}
