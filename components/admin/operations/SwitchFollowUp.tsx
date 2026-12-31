import { registerSwitchFollowUp } from '@/app/admin/operations/switches/[id]/follow-up'

export default function SwitchFollowUp({ companyId, requestId, originalId, canRecord }: {
  companyId:string|null, requestId:string, originalId:string|null, canRecord:boolean
}) {
  if (!canRecord || !companyId || !originalId) return null
  return <details className="my-4 rounded-lg border p-4">
    <summary className="cursor-pointer font-semibold">Följ upp med nätföretaget</summary>
    <p className="my-2">Kontakta nätföretaget direkt om bekräftelsen saknas när fristen gått ut. Registrera även hinder som nätföretaget meddelar på annat sätt under de tre dagarna efter att anmälan godkändes.</p>
    <form action={registerSwitchFollowUp} className="grid gap-3">
      <input type="hidden" name="company" value={companyId}/>
      <input type="hidden" name="request" value={requestId}/>
      <input type="hidden" name="original" value={originalId}/>
      <label>Åtgärd <select name="kind" required defaultValue="">
        <option value="" disabled>Välj åtgärd</option>
        <option value="contact">Jag har kontaktat nätföretaget</option>
        <option value="obstacle">Nätföretaget har anmält hinder. Pausa bytet</option>
        <option value="waiting">Bevaka svar på fullständig inflyttningsanmälan utan bekräftelse</option>
        <option value="monthly">Högre upplösning begärd men bekräftelsen anger månad. Bevaka i 40 dagar</option>
        <option value="answer">Jag har kontrollerat att nätföretagets svar gäller begäran om upplösning</option>
      </select></label>
      <label>Vid ny bevakning, när fick nätföretaget den fullständiga anmälan? <input type="date" name="received"/></label>
      <label>Vid svar om upplösning, ange meddelandets interna id <input name="answer"/></label>
      <label>Referens till underlaget <input required maxLength={240} name="reference"/></label>
      <button type="submit" className="justify-self-start rounded bg-slate-900 px-4 py-2 text-white">Registrera på bytet</button>
    </form>
  </details>
}
