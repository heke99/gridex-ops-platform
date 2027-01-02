import { adminProblem } from '@/lib/admin/adminProblem'
// R44.3 rad 146–149: mottagna S-svar (Z14S/Z14N/Z15S/Z18S) som hålls för en persons beslut.
// Inget tillämpas utan beslutet. Z14N med anläggnings-id (A209) väntar på ägarens besked och
// mottagen Z18S saknar källdefinierad verkan; den kan bara avslutas.
import { decideSModeInboundAction } from './s-mode-actions'

export type SModeInboundRow = {
  id: string
  environment: string
  profile: string
  hold_reason: string
  fields: Record<string, string>
  created_at: string
}

const REASON_LABELS: Record<string, string> = {
  awaiting_person: 'Väntar på ditt beslut',
  a209_owner_question: 'Avslag med anläggnings-id: väntar på ägarens besked',
  inbound_z18s_without_source_effect: 'Avslutet har ingen verkan. Ärendet kan bara stängas.',
}

export function SModeInboundList({ rows, failed }: { rows: SModeInboundRow[], failed: boolean }) {
  return (
    <section className="space-y-3 rounded border p-4" aria-label="Mottagna svar om energidelning">
      <h2 className="text-lg font-medium">Svar som väntar på beslut</h2>
      <p>Ange vilket underlag du har prövat (part och fullmakt, kommunikation och tillståndsgrund). Tillämpa jämför svaret med bolagets egen skickade begäran; Avsluta lämnar svaret utan verkan. Meddelandet sparas i båda fallen.</p>
      {failed ? <p role="alert">{adminProblem('GX-EDIEL-D91', 'Svaren kunde inte läsas med aktuell bolagsbehörighet.', 'access')}</p> : rows.length === 0 ? <p>Inga svar väntar.</p> : (
        <ul className="divide-y">
          {rows.map(row => (
            <li key={row.id} className="space-y-2 py-2">
              <p className="font-medium">{row.profile} · referens {row.fields['226'] ?? '–'} · {row.environment === 'production' ? 'produktion' : 'test'}</p>
              <p className="text-sm">{REASON_LABELS[row.hold_reason] ?? row.hold_reason}</p>
              {row.hold_reason === 'a209_owner_question' ? null : (
                <form action={decideSModeInboundAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="inbound_id" value={row.id} />
                  <input type="hidden" name="environment" value={row.environment} />
                  <label className="text-sm">Beslut
                    <select name="decision" required defaultValue="" className="block rounded border px-2 py-1">
                      <option value="" disabled>Välj beslut</option>
                      {row.hold_reason === 'awaiting_person' ? <option value="apply">Tillämpa</option> : null}
                      <option value="dismiss">Avsluta utan verkan</option>
                    </select>
                  </label>
                  <label className="text-sm">Prövat underlag (referens)<input name="decision_ref" required maxLength={200} className="block rounded border px-2 py-1" /></label>
                  <button type="submit" className="rounded border px-3 py-1">Spara beslut</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
