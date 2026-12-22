import { POA_VALIDITY_DEFAULT_MONTHS, POA_VALIDITY_MAX_MONTHS, type PoaValidityField } from '@/lib/customers/poaValidity'

/**
 * Staff choice of how long a fullmakt is valid, sent with a contract for
 * online signing or with a separate fullmakt link. Plain form fields (no
 * client state); the server validates them (normalizePoaValidityChoice and
 * the database) and freezes the choice with the send.
 */
export default function PoaValidityFields({ today, initial = {} }: {
  today: string
  /** Entered values to show again after a refused save. */
  initial?: Partial<Record<PoaValidityField, string>>
}) {
  const input = 'rounded-xl border border-slate-300 px-3 py-2 text-sm'
  return (
    <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4 text-sm">
      <legend className="px-1 font-medium">Fullmaktens giltighet</legend>
      <div className="grid gap-2">
        <span className="text-slate-600">Gäller från</span>
        <label className="flex items-center gap-2">
          <input type="radio" name="poa_validity_starts" value="on_signing" defaultChecked={initial.poa_validity_starts !== 'fixed_date'} />
          <span>Signeringsdagen</span>
        </label>
        <label className="flex flex-wrap items-center gap-2">
          <input type="radio" name="poa_validity_starts" value="fixed_date" defaultChecked={initial.poa_validity_starts === 'fixed_date'} />
          <span>Datum</span>
          <input type="date" name="poa_validity_start_date" min={today} defaultValue={initial.poa_validity_start_date} aria-label="Startdatum för fullmakten" className={input} />
        </label>
      </div>
      <div className="grid gap-2">
        <span className="text-slate-600">Gäller till</span>
        <label className="flex flex-wrap items-center gap-2">
          <input type="radio" name="poa_validity_ends" value="months" defaultChecked={initial.poa_validity_ends !== 'end_date'} />
          <input type="number" name="poa_validity_months" min={1} max={POA_VALIDITY_MAX_MONTHS} step={1}
            defaultValue={initial.poa_validity_months || POA_VALIDITY_DEFAULT_MONTHS} aria-label="Antal månader" className={`${input} w-20`} />
          <span>månader</span>
        </label>
        <label className="flex flex-wrap items-center gap-2">
          <input type="radio" name="poa_validity_ends" value="end_date" defaultChecked={initial.poa_validity_ends === 'end_date'} />
          <span>Till och med</span>
          <input type="date" name="poa_validity_end_date" min={today} defaultValue={initial.poa_validity_end_date} aria-label="Sista giltighetsdag för fullmakten" className={input} />
        </label>
      </div>
      <p className="text-xs text-slate-500">
        Standard är {POA_VALIDITY_DEFAULT_MONTHS} månader från signeringsdagen. Högst {POA_VALIDITY_MAX_MONTHS} månader.
        Valet följer med utskicket och kan inte ändras i efterhand.
      </p>
    </fieldset>
  )
}
