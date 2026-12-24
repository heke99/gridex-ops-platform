import Link from 'next/link'
import SubmitButton from '@/components/admin/customers/document-card/SubmitButton'
import { ACTOR_TEST_TASK_TYPE } from '@/lib/ediel/sla/actorTestWatch'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { closeActorTestCaseAction } from './actorTestActions'

const input = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm'
const label = 'block text-xs font-semibold text-slate-700'

function CloseForm({ taskId, outcome, title, noteLabel, withDate = false }: { taskId: string; outcome: string; title: string; noteLabel: string; withDate?: boolean }) {
  return (
    <form action={closeActorTestCaseAction} className="mt-3 space-y-2 rounded-xl border border-slate-200 p-3">
      <input type="hidden" name="task_id" value={taskId} />
      <input type="hidden" name="outcome" value={outcome} />
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {withDate ? <label className={label}>Datum för anmälan<input type="date" name="notified_on" required className={input} /></label> : null}
      <label className={label}>{noteLabel}<input name="note" required minLength={3} maxLength={500} className={input} /></label>
      <SubmitButton idleLabel="Avsluta ärendet" pendingLabel="Sparar…" tone="secondary" />
    </form>
  )
}

/** Vem som bevakar, vägen till meddelandet och formulären som avslutar ärendet (NY.68). Ett formulär sänder inget. */
export default function ActorTestCase({ task, userId, canClose }: { task: CustomerOperationTaskRow; userId: string; canClose: boolean }) {
  if (task.task_type !== ACTOR_TEST_TASK_TYPE) return null
  const { kind, edielMessageId, aperakMessageId } = task.metadata ?? {}
  const messageId = typeof aperakMessageId === 'string' ? aperakMessageId : typeof edielMessageId === 'string' ? edielMessageId : null
  const open = !['done', 'completed', 'cancelled'].includes(task.status)
  const link = 'underline focus-visible:outline'
  return (
    <div className="mt-2 text-xs text-slate-900">
      <p className="font-semibold">
        {task.assigned_to === userId ? 'Tilldelad dig.' : task.assigned_to ? 'Tilldelad en annan användare.' : 'Ingen ansvarig är registrerad.'}{' '}
        {kind === 'retest_deadline' ? <Link href="/admin/ediel/readiness" className={link}>Öppna aktörsberedskap</Link>
          : messageId ? <Link href={`/admin/messages/${encodeURIComponent(messageId)}`} className={link}>Öppna meddelandet</Link> : null}
      </p>
      {open && canClose && kind === 'held_message' ? (
        <details><summary className="mt-2 cursor-pointer font-semibold">Registrera vad som gjordes</summary>
          <p className="mt-2">Skriv inga personuppgifter. Inget sänds härifrån.</p>
          <CloseForm taskId={task.id} outcome="notified_in_writing" title="Anmält skriftligt till nätföretaget" noteLabel="Referens till anmälan" withDate />
          <CloseForm taskId={task.id} outcome="not_needed" title="Behövs inte längre" noteLabel="Varför" />
        </details>
      ) : null}
      {open && canClose && kind === 'sender_rejected' ? (
        <details><summary className="mt-2 cursor-pointer font-semibold">Registrera vad som gjordes</summary>
          <CloseForm taskId={task.id} outcome="handled" title="Orsaken är utredd och åtgärdad" noteLabel="Vad som var fel och vad som gjordes, utan personuppgifter" />
        </details>
      ) : null}
      {open && kind === 'retest_deadline' ? <p className="mt-1">Ärendet avslutas av sig självt när aktörstestet är godkänt.</p> : null}
    </div>
  )
}
