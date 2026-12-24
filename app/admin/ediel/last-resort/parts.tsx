import { CREDIT_CONDITIONS } from './feedback'
import type { LastResortState } from '@/lib/ediel/lastResort/caseModel'

const control = 'mt-1 block min-h-11 w-full min-w-0 rounded border border-slate-400 bg-white px-3 font-normal'
export const field = {
  label: 'block min-w-0 text-sm font-medium',
  wide: 'block min-w-0 text-sm font-medium sm:col-span-2',
  control,
  submit: 'min-h-11 rounded bg-blue-700 px-4 py-2 font-medium text-white sm:col-span-2 sm:justify-self-start',
}

export function Feedback({ value }: { value: { kind: 'ok' | 'error'; text: string } | null }) {
  if (!value) return null
  return value.kind === 'error'
    ? <p role="alert" className="rounded bg-red-50 p-3 text-red-800">{value.text}</p>
    : <p role="status" className="rounded bg-emerald-50 p-3 text-emerald-800">{value.text}</p>
}

export function ForecastFields({ value }: { value: LastResortState['forecast'] }) {
  return (
    <fieldset className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
      <legend className="text-sm">Förväntad årsförbrukning. Lämna tomt om den är okänd eller om punkten matar in el.</legend>
      <label className={field.label}>Årsprognos (kWh)
        <input name="forecast_kwh" inputMode="decimal" autoComplete="off" maxLength={200} placeholder="Exempelvis 99999,5"
          defaultValue={value?.kwh.replace('.', ',') ?? ''} className={control} />
      </label>
      <label className={field.label}>Prognosens källa
        <input name="forecast_source" autoComplete="off" maxLength={200} defaultValue={value?.source ?? ''} className={control} />
      </label>
      <label className={field.label}>Prognosens referens
        <input name="forecast_reference" autoComplete="off" maxLength={200} defaultValue={value?.reference ?? ''} className={control} />
      </label>
    </fieldset>
  )
}

export function RequestFields({ agreement, condition }: { agreement?: string | null; condition?: keyof typeof CREDIT_CONDITIONS }) {
  return (
    <fieldset className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
      <legend className="font-medium">Vid begäran om leverans</legend>
      <label className={field.label}>Referens till nätavtalet för uttagspunkten
        <input name="grid_agreement_reference" defaultValue={agreement ?? ''} maxLength={500} autoComplete="off" className={field.control} />
      </label>
      <label className={field.label}>Betalningsvillkor efter kreditprövning
        <select name="credit_condition" defaultValue={condition ?? ''} className={field.control}>
          <option value="" disabled={!!condition}>Ej angivet</option>
          {Object.entries(CREDIT_CONDITIONS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <p className="text-sm sm:col-span-2">En negativ kreditprövning får aldrig leda till avslag. Bolaget kan begära säkerhet eller förskott.</p>
    </fieldset>
  )
}
