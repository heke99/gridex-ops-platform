import { ENERGY_SHARING_POINT_TYPES, ENERGY_SHARING_POINT_TYPE_LABELS } from '@/lib/ediel/energySharing/manualCases'
import { addEnergySharingPointAction } from './actions'

const field = 'block rounded border px-2 py-1'
function PointForm({caseId, externalCompanyId}: {caseId: string; externalCompanyId?: string}) {
  return (
    <form action={addEnergySharingPointAction} className="flex flex-wrap items-end gap-2 text-sm">
      <input type="hidden" name="case_id" value={caseId} />
      <label>Mätpunkts-id (18 siffror)<input name="metering_point_id" required pattern="[0-9]{18}" className={field} /></label>
      {externalCompanyId ? <>
        <input type="hidden" name="company_id" value={externalCompanyId} />
        <input type="hidden" name="external_supplier" value="yes" />
        <input type="hidden" name="point_type" value="uttag" />
        <label>Referens till anmälan<input name="note" required maxLength={1000} className={field} /></label>
      </> : (
        <label>Typ
          <select name="point_type" className={field}>
            {ENERGY_SHARING_POINT_TYPES.map(type => <option key={type} value={type}>{ENERGY_SHARING_POINT_TYPE_LABELS[type]}</option>)}
          </select>
        </label>
      )}
      <label>Andel (0–1)<input name="share" required inputMode="decimal" className={field + ' w-24'} /></label>
      <label>Giltig från<input name="valid_from" type="date" required className={field} /></label>
      <label>Giltig till (valfritt)<input name="valid_to" type="date" className={field} /></label>
      <button type="submit" className="rounded border px-3 py-1">{externalCompanyId ? 'Lägg till externt uttag' : 'Lägg till punkt'}</button>
    </form>
  )
}

export function PointRegistration({caseId, companyId}: {caseId: string; companyId: string}) {
  return <>
    <PointForm caseId={caseId} />
    <details className="space-y-2 rounded border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Lägg till uttagspunkt hos en annan elhandlare</summary>
      <p>Hämta mätpunkts-id och andel från anmälan. Ange en referens som gör att en handläggare kan hitta underlaget. Utelämna personnummer.</p>
      <PointForm caseId={caseId} externalCompanyId={companyId} />
    </details>
  </>
}
