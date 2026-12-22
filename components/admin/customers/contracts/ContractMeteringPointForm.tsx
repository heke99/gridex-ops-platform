'use client'

import { useActionState } from 'react'
import { chooseContractMeteringPointAction, type ContractMeteringPointState } from '@/app/admin/customers/[id]/contracts/[contractId]/contract-metering-point-actions'

const initialState: ContractMeteringPointState = { status: 'idle' }

/** A signed contract without a metering point: staff choose among the points of its site. */
export default function ContractMeteringPointForm({ customerId, contractId, points, canChoose }: {
  customerId: string
  contractId: string
  points: Array<{ id: string; label: string }>
  canChoose: boolean
}) {
  const [state, formAction, pending] = useActionState(chooseContractMeteringPointAction, initialState)
  return (
    <section aria-label="Mätpunkt för avtalet" className="mt-4 grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-slate-800">
      <div>
        <h4 className="text-sm font-semibold text-slate-900">Avtalet saknar mätpunkt</h4>
        <p className="mt-1">{points.length
          ? 'Avtalet signerades utan mätpunkt. Välj den som avtalet gäller, så fortsätter leverantörsbytet. Valet kan inte ändras efteråt.'
          : 'Avtalet signerades utan mätpunkt. Den kopplas automatiskt när nätägaren har svarat eller anläggnings-ID:t är registrerat på anläggningen.'}</p>
      </div>
      {canChoose && points.length ? (
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="customer_contract_id" value={contractId} />
          <label className="grid gap-1">
            Mätpunkt
            <select name="metering_point_id" required defaultValue="" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900">
              <option value="" disabled>Välj mätpunkt</option>
              {points.map((point) => <option key={point.id} value={point.id}>{point.label}</option>)}
            </select>
          </label>
          <button type="submit" disabled={pending} className="w-fit rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">{pending ? 'Kontrollerar …' : 'Koppla mätpunkten till avtalet'}</button>
        </form>
      ) : null}
      {state.status !== 'idle' ? <p role="status" className={state.status === 'done' ? 'font-medium text-emerald-800' : 'font-medium text-rose-800'}>{state.message}</p> : null}
    </section>
  )
}
