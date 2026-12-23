import Link from 'next/link'
import { needsUnderlayCorrectionDecision, underlayToRecalculate } from '@/lib/billing/underlayCorrectionTask'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { decideUnderlayCorrectionAction } from './correctionActions'

const input = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm'
const button = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50'

/** De två besluten en person kan fatta när en faktura redan bygger på det gamla mätvärdet. */
export default function UnderlayCorrectionDecision({ task, canDecide }: { task: CustomerOperationTaskRow; canDecide: boolean }) {
  const recalculate = underlayToRecalculate(task)
  if (recalculate) return <Link href={`/admin/billing/underlays/${recalculate}`} className="mt-2 inline-block text-sm font-semibold text-slate-900 underline">Öppna underlaget och räkna om det</Link>
  if (!needsUnderlayCorrectionDecision(task)) return null
  if (!canDecide) return <p className="mt-2 text-xs text-slate-600">Beslutet kräver behörighet att ändra fakturaunderlag.</p>
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <form action={decideUnderlayCorrectionAction} className="rounded-xl border border-slate-200 p-3">
        <input type="hidden" name="task_id" value={task.id} />
        <input type="hidden" name="decision" value="invoice_stands" />
        <label className="block text-xs font-semibold text-slate-800">Motivering
          <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
        </label>
        <button className={`mt-2 ${button}`}>Fakturan står fast</button>
      </form>
      <form action={decideUnderlayCorrectionAction} className="rounded-xl border border-slate-200 p-3">
        <input type="hidden" name="task_id" value={task.id} />
        <input type="hidden" name="decision" value="credited" />
        <label className="block text-xs font-semibold text-slate-800">Kreditfakturans nummer
          <input name="credit_reference" required maxLength={100} className={input} />
        </label>
        <label className="mt-2 block text-xs font-semibold text-slate-800">Motivering
          <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
        </label>
        <button className={`mt-2 ${button}`}>Fakturan är krediterad</button>
      </form>
    </div>
  )
}
