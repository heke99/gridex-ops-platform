// R44.3 rad 127, 128, 132, 270: plattformsadmins formulär för det valda bolagets
// aktiveringsbevis för S-läget. Inga standardvärden: varje uppgift anges uttryckligen och
// databasen avvisar ett ofullständigt bevis. Bevisen öppnar ingenting före 2027-04-01.
import { recordSModeActivationAction, revokeSModeActivationAction } from './s-mode-actions'

const input = 'block w-full rounded border px-2 py-1'

export function SModeActivationForm() {
  return (
    <section className="space-y-3 rounded border p-4">
      <h2 className="text-lg font-medium">S-läge: bolagets aktiveringsbevis (endast plattformsadmin)</h2>
      <p>Beviset gäller bara det valda bolaget och den valda miljön. Energidelning på tråden öppnas tidigast 2027-04-01 00:00 svensk tid och bara med ett gällande P27-bevis.</p>
      <form action={recordSModeActivationAction} className="grid gap-2 sm:grid-cols-2">
        <label>Miljö<select name="environment" required defaultValue="" className={input}>
          <option value="" disabled>Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option>
        </select></label>
        <label>Utgåva<select name="edition" required defaultValue="" className={input}>
          <option value="" disabled>Välj utgåva</option><option value="P26">P26</option><option value="P27">P27</option>
        </select></label>
        <label>DGI:s Ediel-id<input name="dgi_ediel_id" required className={input} /></label>
        <label>Roll<input name="role" required className={input} /></label>
        <label>Ändamål<input name="purpose" required className={input} /></label>
        <label>Gäller från (datum)<input name="effective_from" type="date" required className={input} /></label>
        <label>Provad version (associationskod)<input name="tested_association_code" required className={input} /></label>
        <label>Provade familjer (kommaseparerade)<input name="tested_families" required className={input} /></label>
        <label>Provade meddelanden (kommaseparerade)<input name="tested_messages" required className={input} /></label>
        <label>Kvartsmätning (referens)<input name="quarter_metering_ref" required className={input} /></label>
        <label>DGI-rollens verifiering (referens)<input name="dgi_role_verification_ref" required className={input} /></label>
        <label>Rättsligt beslut (referens)<input name="legal_authority_decision_ref" required className={input} /></label>
        <label>Processbeslut (referens)<input name="process_authority_decision_ref" required className={input} /></label>
        <label>Förmågeregister (referens)<input name="capability_owner_register_ref" required className={input} /></label>
        <label className="sm:col-span-2">Individuellt prov (referens)<input name="individual_test_result_ref" required className={input} /></label>
        <button type="submit" className="rounded border px-3 py-1 sm:col-span-2">Registrera bevis</button>
      </form>
      <form action={revokeSModeActivationAction} className="flex flex-wrap items-end gap-2">
        <label>Miljö<select name="environment" required defaultValue="" className={input}>
          <option value="" disabled>Välj miljö</option><option value="test">Test</option><option value="production">Produktion</option>
        </select></label>
        <label>Utgåva<select name="edition" required defaultValue="" className={input}>
          <option value="" disabled>Välj utgåva</option><option value="P26">P26</option><option value="P27">P27</option>
        </select></label>
        <button type="submit" className="rounded border px-3 py-1">Återkalla bevis</button>
      </form>
    </section>
  )
}
