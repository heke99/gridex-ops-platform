'use client'

import { useActionState } from 'react'
import {
  createManualInvoiceLineAction, decideManualInvoiceLineAction, includeManualInvoiceLineAction, withdrawManualInvoiceLineAction,
  type ManualLineActionState,
} from '@/app/admin/customers/[id]/manual-invoice-line-actions'

type Target = { companyId: string; customerId: string }
const initialState: ManualLineActionState = { status: 'idle', message: '' }
const input = 'w-full rounded-lg border border-slate-300 px-2 py-1 text-sm'
const secondary = 'rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-900 disabled:opacity-60'
const primary = 'justify-self-start rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-60'

function StateMessage({ state }: { state: ManualLineActionState }) {
  if (!state.message) return null
  return (
    <p role={state.status === 'error' ? 'alert' : 'status'}
      className={`mt-2 rounded-xl border px-3 py-2 text-xs ${state.status === 'success'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}>
      {state.message}
    </p>
  )
}

function Hidden({ target, lineId }: { target: Target; lineId?: string }) {
  return (
    <>
      <input type="hidden" name="company_id" value={target.companyId} />
      <input type="hidden" name="customer_id" value={target.customerId} />
      {lineId ? <input type="hidden" name="line_id" value={lineId} /> : null}
    </>
  )
}

/** requestKey is new for every rendered card, so the same form sent twice gives one line. */
export function ManualInvoiceLineCreateForm({ target, contracts, requestKey, feeRequirement, feeTypes }: {
  target: Target; contracts: Array<{ id: string; label: string }>; requestKey: string; feeRequirement: string; feeTypes: Record<string, string>
}) {
  const [state, formAction, pending] = useActionState(createManualInvoiceLineAction, initialState)
  return (
    <details className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-testid="manual-line-create">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">Lägg till en rad på nästa faktura</summary>
      <form action={formAction} className="mt-3 grid gap-3 sm:grid-cols-2">
        <Hidden target={target} />
        <input type="hidden" name="request_key" value={requestKey} />
        <label className="grid gap-1 text-xs font-medium text-slate-900">Avtal
          <select name="contract_id" required className={input} defaultValue={contracts.length === 1 ? contracts[0].id : ''}>
            <option value="" disabled>Välj avtal</option>
            {contracts.map(contract => <option key={contract.id} value={contract.id}>{contract.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900">Slag
          <select name="kind" required className={input} defaultValue="">
            <option value="" disabled>Välj slag</option>
            <option value="fee">Avgift (kunden betalar mer)</option>
            <option value="compensation">Ersättning (kunden betalar mindre)</option>
            <option value="deduction">Avdrag (kunden betalar mindre)</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900 sm:col-span-2">Beskrivning på fakturan
          <input name="description" required maxLength={120} className={input} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900">Belopp exkl. moms (kr, utan minustecken)
          <input name="amount_ex_vat" required inputMode="decimal" className={input} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900">Momssats
          <select name="vat_rate" required className={input} defaultValue="">
            <option value="" disabled>Välj momssats</option>
            <option value="0.25">25 %</option><option value="0.12">12 %</option><option value="0.06">6 %</option><option value="0">0 %</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900 sm:col-span-2">Skäl (visas bara för personalen)
          <textarea name="reason" required maxLength={1000} rows={2} className={input} />
        </label>
        <p className="text-xs text-slate-700 sm:col-span-2">{feeRequirement}</p>
        <label className="grid gap-1 text-xs font-medium text-slate-900">Typ av avgift
          <select name="fee_type" className={input} defaultValue="">
            <option value="">Ingen (ersättning eller avdrag)</option>
            {Object.entries(feeTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-slate-900">Var i avtalet avgiften står
          <input name="support_reference" maxLength={300} className={input} />
        </label>
        <button type="submit" disabled={pending} className={primary}>{pending ? 'Sparar…' : 'Spara för attest'}</button>
        <div className="sm:col-span-2"><StateMessage state={state} /></div>
      </form>
    </details>
  )
}

export function ManualInvoiceLineDecisionForm({ target, lineId }: { target: Target; lineId: string }) {
  const [state, formAction, pending] = useActionState(decideManualInvoiceLineAction, initialState)
  return (
    <form action={formAction} className="mt-2 grid gap-2" data-testid="manual-line-decide">
      <Hidden target={target} lineId={lineId} />
      <label className="grid gap-1 text-xs font-medium text-slate-900">Kommentar (krävs vid avslag)
        <input name="reason" maxLength={1000} className={input} />
      </label>
      <div className="flex gap-2">
        <button type="submit" name="decision" value="approved" disabled={pending} className={primary}>Attestera</button>
        <button type="submit" name="decision" value="rejected" disabled={pending} className={secondary}>Avslå</button>
      </div>
      <StateMessage state={state} />
    </form>
  )
}

export function ManualInvoiceLineWithdrawForm({ target, lineId, onDraft }: { target: Target; lineId: string; onDraft: boolean }) {
  const [state, formAction, pending] = useActionState(withdrawManualInvoiceLineAction, initialState)
  return (
    <details className="mt-2" data-testid="manual-line-withdraw">
      <summary className="cursor-pointer text-xs font-semibold text-slate-900">Ångra raden</summary>
      <form action={formAction} className="mt-2 grid gap-2">
        <Hidden target={target} lineId={lineId} />
        {onDraft ? <p className="text-xs text-slate-700">Raden ligger på ett fakturautkast. Utkastet återkallas och fakturan måste förberedas igen.</p> : null}
        <label className="grid gap-1 text-xs font-medium text-slate-900">Skäl
          <input name="reason" required maxLength={1000} className={input} />
        </label>
        <button type="submit" disabled={pending} className={`${secondary} justify-self-start`}>{pending ? 'Ångrar…' : 'Ångra raden'}</button>
        <StateMessage state={state} />
      </form>
    </details>
  )
}

export function ManualInvoiceLineIncludeForm({ target, lineId }: { target: Target; lineId: string }) {
  const [state, formAction, pending] = useActionState(includeManualInvoiceLineAction, initialState)
  return (
    <form action={formAction} className="mt-2" data-testid="manual-line-include">
      <Hidden target={target} lineId={lineId} />
      <p className="mb-1 text-xs text-slate-700">Ett fakturautkast väntar på godkännande utan raden. Utkastet kan återkallas och förberedas igen med raden.</p>
      <button type="submit" disabled={pending} className={secondary}>{pending ? 'Återkallar…' : 'Ta med på utkastet'}</button>
      <StateMessage state={state} />
    </form>
  )
}
