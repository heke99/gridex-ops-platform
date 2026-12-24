import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'
import type { CorrectedUnderlayExit } from '@/lib/billing/correctedInvoiceHolds'
import { needsUnderlayCorrectionDecision, UNDERLAY_CORRECTION_TASK_TYPE } from '@/lib/billing/underlayCorrectionTask'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { decideUnderlayCorrectionAction, releaseCorrectedUnderlayAction } from './correctionActions'

const input = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm'

function ReleaseForms({ taskId, underlayId, exit }: { taskId: string; underlayId: string; exit: CorrectedUnderlayExit }) {
  return (
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {exit.drafts > 0 ? (
        <form action={releaseCorrectedUnderlayAction} className="rounded-xl border border-slate-200 p-3">
          <input type="hidden" name="task_id" value={taskId} />
          <input type="hidden" name="underlay_id" value={underlayId} />
          <input type="hidden" name="action" value="void_draft" />
          <p className="text-xs text-slate-600">Fakturan är ett utkast med den gamla mängden och har inte utfärdats. Makulera det och beräkna sedan månaden på nytt.</p>
          <label className="mt-2 block text-xs font-semibold text-slate-800">Motivering
            <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
          </label>
          <div className="mt-2"><SubmitButton idleLabel="Makulera utkastet" pendingLabel="Makulerar…" tone="secondary" /></div>
        </form>
      ) : null}
      {exit.exports > 0 ? (
        <form action={releaseCorrectedUnderlayAction} className="rounded-xl border border-slate-200 p-3">
          <input type="hidden" name="task_id" value={taskId} />
          <input type="hidden" name="underlay_id" value={underlayId} />
          <input type="hidden" name="action" value="cancel_export" />
          <p className="text-xs text-slate-600">Exporten till fakturapartnern bär den gamla mängden och skickas inte. Avbryt den och beräkna sedan månaden på nytt.</p>
          {exit.uncertainExports > 0 ? (
            <label className="mt-2 flex items-start gap-2 text-xs font-semibold text-slate-800">
              <input type="checkbox" name="partner_checked" value="yes" required className="mt-0.5" />
              Ett tidigare försök kan ha nått fakturapartnern. Jag har kontrollerat med partnern att raden inte är mottagen.
            </label>
          ) : null}
          <label className="mt-2 block text-xs font-semibold text-slate-800">Motivering
            <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
          </label>
          <div className="mt-2"><SubmitButton idleLabel="Avbryt exporten" pendingLabel="Avbryter…" tone="secondary" /></div>
        </form>
      ) : null}
      {exit.lockedPrices > 0 ? (
        <form action={releaseCorrectedUnderlayAction} className="rounded-xl border border-slate-200 p-3">
          <input type="hidden" name="task_id" value={taskId} />
          <input type="hidden" name="underlay_id" value={underlayId} />
          <input type="hidden" name="action" value="release_price" />
          <p className="text-xs text-slate-600">Ingen faktura eller export finns, men priset är låst för den gamla mängden. Släpp det och beräkna sedan månaden på nytt.</p>
          <label className="mt-2 block text-xs font-semibold text-slate-800">Motivering
            <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
          </label>
          <div className="mt-2"><SubmitButton idleLabel="Släpp priset" pendingLabel="Släpper…" tone="secondary" /></div>
        </form>
      ) : null}
    </div>
  )
}

/** De två besluten en person kan fatta när en faktura redan bygger på det gamla mätvärdet, och vägen ut för ett
 * utkast eller en stoppad export. Ett utkast kan varken stå fast eller krediteras, så då visas bara makuleringen. */
export default function UnderlayCorrectionDecision({ task, canDecide, exit }: { task: CustomerOperationTaskRow; canDecide: boolean; exit?: CorrectedUnderlayExit }) {
  const pending = needsUnderlayCorrectionDecision(task)
  // Låst utan utfärdad faktura eller skickad export: det finns inget som kan stå fast eller krediteras.
  const locked = pending && task.metadata?.reason === 'locked', decide = pending && !locked
  const release = task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status) ? exit : undefined
  if (!pending && !release) return null
  if (!canDecide) return <p className="mt-2 text-xs text-slate-600">Beslutet kräver behörighet att ändra fakturaunderlag.</p>
  return (<>
    {locked && !release ? <p className="mt-2 text-xs text-slate-600">Perioden är låst och månaden är inte fakturerad. Öppna perioden och beräkna månadens underlag på nytt.</p> : null}
    {release ? <ReleaseForms taskId={task.id} underlayId={String(task.metadata?.billingUnderlayId)} exit={release} /> : null}
    {decide && !release?.drafts ? <div className="mt-3 grid gap-3 sm:grid-cols-2">
      <form action={decideUnderlayCorrectionAction} className="rounded-xl border border-slate-200 p-3">
        <input type="hidden" name="task_id" value={task.id} />
        <input type="hidden" name="decision" value="invoice_stands" />
        <label className="block text-xs font-semibold text-slate-800">Motivering
          <textarea name="reason" required minLength={5} maxLength={1000} rows={2} className={input} />
        </label>
        <div className="mt-2"><SubmitButton idleLabel="Fakturan står fast" pendingLabel="Sparar…" tone="secondary" /></div>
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
        <div className="mt-2"><SubmitButton idleLabel="Fakturan är krediterad" pendingLabel="Sparar…" tone="secondary" /></div>
      </form>
    </div> : null}
  </>)
}
