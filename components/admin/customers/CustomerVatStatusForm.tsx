'use client'

import { useActionState } from 'react'
import { IDLE_CUSTOMER_ACTION_STATE } from '@/app/admin/customers/[id]/customer-action-state'
import { registerCustomerVatStatusAction } from '@/app/admin/customers/[id]/vat-status-actions'
import { VAT_STATUS_LABELS } from '@/lib/production/vatStatus'

const field = 'w-full rounded-2xl border border-slate-300 px-3 py-2 text-sm', label = 'text-xs font-semibold text-slate-700'

export default function CustomerVatStatusForm({ customerId, companyId, today }: { customerId: string; companyId: string; today: string }) {
  const [state, action, pending] = useActionState(registerCustomerVatStatusAction, IDLE_CUSTOMER_ACTION_STATE)
  return (
    <form action={action} className="mt-4 grid gap-3 md:grid-cols-2">
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="expected_company_id" value={companyId} />
      <p className="text-sm text-slate-600 md:col-span-2">Uppgiften ska komma från kunden. En rättelse registreras som en ny rad med samma startdatum.</p>
      <label className="grid gap-1"><span className={label}>Momsstatus</span>
        <select name="status" required defaultValue="" className={field}><option value="" disabled>Välj</option>{Object.entries(VAT_STATUS_LABELS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
      <label className="grid gap-1"><span className={label}>Gäller från</span><input type="date" name="valid_from" required className={field} /></label>
      <label className="grid gap-1"><span className={label}>Är kunden momsregistrerad för annan verksamhet?</span>
        <select name="registered_for_other_business" required defaultValue="" className={field}><option value="" disabled>Välj</option><option value="no">Nej</option><option value="yes">Ja</option></select></label>
      <label className="grid gap-1"><span className={label}>Momsnummer (krävs för momspliktig)</span><input name="vat_number" autoComplete="off" className={field} /></label>
      <label className="grid gap-1"><span className={label}>Skatteverkets beslut om undantag, datum</span><input type="date" name="decision_date" className={field} /></label>
      <label className="grid gap-1"><span className={label}>Beslutets beteckning</span><input name="decision_ref" maxLength={200} className={field} /></label>
      <label className="grid gap-1"><span className={label}>Vem lämnade uppgiften?</span><input name="stated_by" required minLength={2} maxLength={200} className={field} /></label>
      <label className="grid gap-1"><span className={label}>När lämnades den?</span><input type="date" name="stated_at" required max={today} defaultValue={today} className={field} /></label>
      {state.status !== 'idle' ? <p role={state.status === 'error' ? 'alert' : 'status'} className={`rounded-2xl p-3 text-sm md:col-span-2 ${state.status === 'error' ? 'bg-red-50 text-red-900' : 'bg-emerald-50 text-emerald-900'}`}>{state.message}</p> : null}
      <div className="md:col-span-2"><button disabled={pending} className="rounded-2xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{pending ? 'Sparar…' : 'Registrera momsstatus'}</button></div>
    </form>
  )
}
