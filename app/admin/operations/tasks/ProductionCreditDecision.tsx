import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'
import { needsProductionCreditDecision } from '@/lib/billing/productionCreditDecision'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { decideProductionCreditAction } from './productionCreditActions'

const CHOICES = [
  { decision: 'whole', button: 'Hela fakturan är krediterad', text: 'Partnern har krediterat hela fakturan, även höjningen. Höjningen återförs till kundens saldo.' },
  { decision: 'own', button: 'Bara elen är krediterad', text: 'Partnern har registrerat bolagets egen kredit. Höjningen är kvar att betala på fakturan.' },
]

/** Partnern har krediterat en faktura som produktionen har höjt, och bolaget har redan krediterat elen. */
export default function ProductionCreditDecision({ task, canDecide }: { task: CustomerOperationTaskRow; canDecide: boolean }) {
  if (!needsProductionCreditDecision(task)) return null
  if (!canDecide) return <p className="mt-2 text-xs text-slate-600">Beslutet kräver behörighet att ändra fakturaunderlag.</p>
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {CHOICES.map(choice => (
        <form key={choice.decision} action={decideProductionCreditAction} className="rounded-xl border border-slate-200 p-3">
          <input type="hidden" name="task_id" value={task.id} />
          <input type="hidden" name="decision" value={choice.decision} />
          <p className="text-xs text-slate-600">{choice.text}</p>
          <label className="mt-2 block text-xs font-semibold text-slate-800">Motivering
            <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <div className="mt-2"><SubmitButton idleLabel={choice.button} pendingLabel="Sparar…" tone="secondary" /></div>
        </form>
      ))}
    </div>
  )
}
