'use client'

import { useActionState } from 'react'
import { changeSupplyContractAction, type SupplyContractChangeState } from '@/app/admin/customers/[id]/contracts/[contractId]/supply-contract-change-actions'
import { supplyContractChangeText, withdrawnSupplyContractOpen, type SupplyContractChange } from '@/lib/customer-contracts/supplyContractChange'

// N7: ett signerat avtal kopplas till kundens pågående leverans från ett månadsskifte.

const initialState: SupplyContractChangeState = { status: 'idle' }
const button = 'w-fit rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60'
const input = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900'

export default function SupplyContractChangeForm({ customerId, contractId, change, unavailable, canChange, canDecide }: {
  customerId: string
  contractId: string
  change: SupplyContractChange | null
  /** The change could not be read; nothing is shown as known. */
  unavailable: boolean
  canChange: boolean
  /** May choose what applies after the customer withdrew from a contract already in use. */
  canDecide: boolean
}) {
  const [state, formAction, pending] = useActionState(changeSupplyContractAction, initialState)
  if (!change && !canChange) return null
  const open = change?.status === 'planned' || change?.status === 'requested' || change?.status === 'needs_review'
  return (
    <section aria-label="Avtal för pågående leverans" className="mt-4 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
      <div>
        <h4 className="text-sm font-semibold text-slate-900">Avtal för pågående leverans</h4>
        <p className="mt-1">{unavailable ? 'Uppgiften om avtalsbyte kunde inte hämtas. Ladda om sidan för att försöka igen.'
          : change ? supplyContractChangeText(change)
          : 'Kunden har redan el från oss på den här mätpunkten. Koppla avtalet till leveransen, så gäller det från ett månadsskifte utan avbrott i leveransen.'}</p>
      </div>
      {canChange ? (
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="customer_contract_id" value={contractId} />
          <label className="grid gap-1">
            Från och med den första i (lämna tomt för tidigast möjliga)
            <input type="month" name="month" placeholder="ÅÅÅÅ-MM" className={input} />
          </label>
          <button type="submit" disabled={pending} className={button}>{pending ? 'Kontrollerar …' : 'Koppla avtalet till leveransen'}</button>
        </form>
      ) : null}
      {canChange && change && open ? (
        <form action={formAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="intent" value="cancel" />
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="customer_contract_id" value={contractId} />
          <input type="hidden" name="change_id" value={change.id} />
          <label className="grid gap-1">
            Varför avbryts bytet?
            <input type="text" name="reason" required minLength={3} maxLength={500} className={input} />
          </label>
          <button type="submit" disabled={pending} className={button}>Avbryt bytet</button>
        </form>
      ) : null}
      {canDecide && change && withdrawnSupplyContractOpen(change) ? (
        <form action={formAction} className="grid gap-3">
          <input type="hidden" name="intent" value="withdrawal" />
          <input type="hidden" name="customer_id" value={customerId} />
          <input type="hidden" name="customer_contract_id" value={contractId} />
          <input type="hidden" name="change_id" value={change.id} />
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-semibold text-slate-900">Vad ska gälla nu?</legend>
            {([['restore_old', 'Det tidigare avtalet gäller åter från bytesdagen'], ['new_contract', 'Kunden ska teckna ett nytt avtal'],
              ['end_supply', 'Leveransen ska avslutas'], ['withdrawal_invalid', 'Kunden hade inte rätt att ångra avtalet, eller har tagit tillbaka ångern']] as const).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2"><input type="radio" name="decision" value={value} required />{label}</label>
            ))}
          </fieldset>
          <label className="grid gap-1">
            Skäl till valet
            <input type="text" name="reason" required minLength={3} maxLength={500} className={input} />
          </label>
          <button type="submit" disabled={pending} className={button}>Spara valet</button>
        </form>
      ) : null}
      {state.status !== 'idle' ? (
        <p role={state.status === 'refused' ? 'alert' : 'status'} className={`rounded-xl border px-3 py-2 ${state.status === 'refused'
          ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{state.message}</p>
      ) : null}
    </section>
  )
}
