// Formulär för det som bara nätföretaget, certifikatutfärdaren eller Ei vet. Vilka uppgifter som
// behövs beror på regeln; tolkningen och kontrollen sker i respektive prövningsmodul.
import { EIFS_2025_1_SOURCE } from '@/lib/ediel/rulebook/eifs20251'
import { stockholmDateTimeInputValue } from '@/lib/time/stockholm'
import { documentRuleReviewAction } from './actions'

const field = 'block rounded border px-2 py-1'
type Documentation = Record<string, unknown>
export type ReportOption = { id: string, label: string }

const text = (documentation: Documentation, key: string) => typeof documentation[key] === 'string' ? documentation[key] : ''
const local = (documentation: Documentation, key: string) => {
  const value = text(documentation, key)
  return value ? stockholmDateTimeInputValue(new Date(value)) : ''
}

export function FactForm({ reviewId, ruleId, documentation, reports }: { reviewId: string, ruleId: string, documentation: Documentation, reports: readonly ReportOption[] }) {
  const energy = (documentation.energy ?? {}) as Documentation
  const fields = ruleId === 'M01' || ruleId === 'M02' ? (
    <label>Värdet blev tillgängligt hos nätföretaget<input name="available_on" type="date" required defaultValue={text(documentation, 'availableOn')} className={field} /></label>
  ) : ruleId === 'M05' ? (
    <>
      <label>Krävdes felavhjälpande besök på platsen?<select name="visit" required defaultValue={documentation.visit === true ? 'yes' : documentation.visit === false ? 'no' : ''} className={field}><option value="" disabled>Välj</option><option value="yes">Ja</option><option value="no">Nej</option></select></label>
      <label>Huvudsäkring på mätdygnet (A)<input name="fuse" type="number" min={1} step="any" defaultValue={typeof documentation.fuse === 'number' ? documentation.fuse : ''} className={field} /></label>
    </>
  ) : ruleId === 'M03' ? (
    <>
      <label>Avläsning<select name="reading" defaultValue={text(documentation, 'reading')} className={field}><option value="">Ordinarie</option><option value="off_cycle">Utanför månadsskiftet</option><option value="disconnected">Frånkopplad anläggning</option></select></label>
      <label>Missat rapporttillfälle (svensk tid)<input name="missed_at" type="datetime-local" defaultValue={local(documentation, 'missedAt')} className={field} /></label>
      <label>Seriens rapporttillfällen (ett per rad, ÅÅÅÅ-MM-DDTTT:MM)<textarea name="occasions" rows={3} defaultValue={Array.isArray(documentation.occasions) ? documentation.occasions.map(at => stockholmDateTimeInputValue(new Date(String(at)))).join('\n') : ''} className={field} /></label>
      <label><input type="checkbox" name="calendar_complete" value="yes" defaultChecked={documentation.calendarComplete === true} /> Nätföretaget har lämnat hela kalendern</label>
    </>
  ) : ruleId === 'M13' ? (
    <label>Nätföretagets preliminära beräkning gjordes (svensk tid)<input name="preliminary_at" type="datetime-local" required defaultValue={local(documentation, 'preliminaryAt')} className={field} /></label>
  ) : ruleId === 'M08' ? (
    <>
      <label>Felet upptäcktes<input name="detected_on" type="date" required defaultValue={text(documentation, 'detectedOn')} className={field} /></label>
      <label>Nästa bedömning senast<input name="review_on" type="date" defaultValue={text(documentation, 'reviewOn')} className={field} /></label>
      <label>Motivering till dagen<input name="rationale" maxLength={1000} defaultValue={text(documentation, 'rationale')} className={field} /></label>
      <label>Felorsak<input name="cause" maxLength={1000} defaultValue={text(documentation, 'cause')} className={field} /></label>
      <label>Energimängd<input name="energy_amount" type="number" step="any" defaultValue={typeof energy.amount === 'number' ? energy.amount : ''} className={field} /></label>
      <label>Enhet<select name="energy_unit" defaultValue={text(energy, 'unit') || 'kWh'} className={field}><option>Wh</option><option>kWh</option><option>MWh</option><option>GWh</option></select></label>
      <label>Mängden är<select name="energy_basis" defaultValue={text(energy, 'basis') || 'measured'} className={field}><option value="measured">uppmätt</option><option value="calculated">beräknad</option></select></label>
      <label>Beräkningsmetod<input name="energy_method" maxLength={300} defaultValue={text(energy, 'methodReference')} className={field} /></label>
      <label>Berörda parter (en per rad, inga personnamn)<textarea name="affected" rows={2} defaultValue={Array.isArray(documentation.affected) ? documentation.affected.join('\n') : ''} className={field} /></label>
      <label>Nätföretagets redovisning<select name="report_message_id" defaultValue={text(documentation, 'reportMessageId')} className={field}><option value="">Inte mottagen</option>{reports.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>
    </>
  ) : ruleId === 'Sak.S07' ? (
    <label>Nätföretaget tog emot begäran (svensk tid)<input name="k02" type="datetime-local" required defaultValue={local(documentation, 'k02')} className={field} /></label>
  ) : ruleId === 'J13' ? (
    <label>Certifikatet utfärdades<input name="issued_on" type="date" required defaultValue={text(documentation, 'issuedOn')} className={field} /></label>
  ) : ruleId === 'J12' ? (
    <>
      <p className="w-full">Lagrad källa: <a className="underline" href={EIFS_2025_1_SOURCE.locator}>{EIFS_2025_1_SOURCE.designation}</a>, beslutad {EIFS_2025_1_SOURCE.decided}. Enligt <a className="underline" href={EIFS_2025_1_SOURCE.amendment.locator}>Ei:s register</a> den {EIFS_2025_1_SOURCE.amendment.registerDate} är den inte ändrad. Kontrollera registret och <a className="underline" href={EIFS_2025_1_SOURCE.transfer.locator}>Ei:s sida om föreskrifter</a> på nytt.</p>
      <label>Kontrollerat hos Ei (svensk tid)<input name="checked_at" type="datetime-local" required min={`${EIFS_2025_1_SOURCE.transfer.effectiveFrom}T00:00`} defaultValue={local(documentation, 'checkedAt')} className={field} /></label>
      <label>Var överföringen framgår (lämna tomt om den inte framgår)<input name="transfer" maxLength={500} defaultValue={text(documentation, 'transfer')} className={field} /></label>
      <label>Gäller föreskriften fortfarande?<select name="applicable" required defaultValue={documentation.applicable === true ? 'yes' : documentation.applicable === false ? 'no' : ''} className={field}><option value="" disabled>Välj</option><option value="yes">Ja</option><option value="no">Nej</option></select></label>
      <label>Ändring<select name="amendment" required defaultValue={text(documentation, 'amendment')} className={field}><option value="" disabled>Välj</option><option value="none">Ingen ändring</option><option value="decided">Ändring är beslutad</option><option value="unknown">Oklart</option></select></label>
    </>
  ) : null
  if (!fields) return null
  return (
    <form action={documentRuleReviewAction} className="flex flex-wrap items-end gap-2 text-sm">
      <input type="hidden" name="review_id" value={reviewId} />
      {fields}
      {ruleId === 'M08' ? null : <label>{ruleId === 'J13' ? 'Utfärdarens besked (referens)' : ruleId === 'J12' ? 'Vad du kontrollerade (till exempel registrets datum)' : 'Nätföretagets besked (referens)'}<input name="reference" required maxLength={300} defaultValue={text(documentation, 'reference')} className={field} /></label>}
      <button type="submit" className="rounded border px-3 py-1">Spara uppgiften och pröva igen</button>
    </form>
  )
}
