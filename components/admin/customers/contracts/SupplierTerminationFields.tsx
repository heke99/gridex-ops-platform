/** N35: whose termination it is. The server and the database stop the supplier's while a complaint about the ground is unanswered.
 * `askInitiator` false: the form already asks "Vem avslutar avtalet", so the question is not repeated. */
export function SupplierTerminationFields({ askInitiator = true }: { askInitiator?: boolean }) {
  const inputClass = "mt-1 w-full rounded-2xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900";
  return (
    <fieldset className="mt-4 grid gap-4 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700 md:grid-cols-2">
      <legend className="px-1 font-semibold text-slate-900">{askInitiator ? "Vem säger upp avtalet?" : "Grund för vår uppsägning"}</legend>
      <p className="md:col-span-2">
        Kundens uppsägning går alltid att registrera. Vi får inte säga upp avtalet medan kunden väntar på svar på ett klagomål om grunden,
        eller medan grunden prövas av till exempel Allmänna reklamationsnämnden.
      </p>
      {askInitiator ? <label>
        Uppsägningen kommer från
        <select name="termination_initiator" defaultValue="" className={inputClass}>
          <option value="">Välj vid uppsägning</option>
          <option value="customer">Kunden</option>
          <option value="supplier">Oss som elleverantör</option>
        </select>
      </label> : null}
      <label>
        Grund för vår uppsägning
        <input name="supplier_termination_ground" maxLength={2000} placeholder="Ex. obetald faktura" className={inputClass} />
      </label>
      <label>
        Om kunden har ett öppet klagomål eller en tvist
        <select name="complaint_assessment" defaultValue="" className={inputClass}>
          <option value="">Ingen bedömning gjord</option>
          <option value="unrelated">Det gäller något annat än grunden</option>
          <option value="improper_purpose">Det är inlämnat i otillbörligt syfte</option>
        </select>
      </label>
      <label>
        Motivering till bedömningen
        <input name="complaint_assessment_reason" maxLength={2000} className={inputClass} />
      </label>
    </fieldset>
  );
}
