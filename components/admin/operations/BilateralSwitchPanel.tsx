'use client'
// r4456: AV05
import { useActionState } from 'react'
import { chooseBilateralSwitchAction } from '@/app/admin/operations/switches/[id]/bilateral-actions'

/** Valet av H på ett byte. Visas bara när bolaget har ett godkänt avtal, eller när H redan är valt. */
export default function BilateralSwitchPanel({ switchRequestId, chosen }: { switchRequestId: string; chosen: boolean }) {
  const [result, action, pending] = useActionState(chooseBilateralSwitchAction, null)
  return <section className="mb-4 rounded-2xl border border-slate-200 bg-white p-4 text-slate-900" aria-labelledby="bilateral-switch-title">
    <h2 id="bilateral-switch-title" className="text-base font-semibold text-slate-950">Byte enligt överenskommelse (H)</h2>
    <p className="mt-2 text-sm">{chosen ? 'H är valt. Anmälan görs enligt överenskommelsen så länge överenskommelsen med nätföretaget gäller.'
      : 'Bytet sänds som ett vanligt byte. Välj H bara om bytet omfattas av er överenskommelse med nätföretaget.'}</p>
    <form action={action} className="mt-3 text-sm">
      <input type="hidden" name="switch_request_id" value={switchRequestId} />
      <button name="choice" value={chosen ? 'remove' : 'use'} disabled={pending} className="min-h-11 rounded-xl border border-slate-300 px-4 py-2 font-semibold">
        {chosen ? 'Ta bort valet av H' : 'Välj H för bytet'}</button>
      {result ? 'error' in result ? <p role="alert" className="mt-2 text-red-800">{result.error}</p>
        : <p role="status" className="mt-2 text-emerald-800">{result.saved === 'H' ? 'H är valt. Anmäl nu leverantörsbytet.' : 'Valet är borttaget. Bytet anmäls som ett vanligt byte.'}</p> : null}
    </form>
  </section>
}
