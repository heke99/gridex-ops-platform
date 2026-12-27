import Link from 'next/link'
import RequeueForm from '@/app/admin/ediel/outbox/RequeueForm'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import type { PortalWithdrawals } from '@/lib/operations/portalWithdrawalGuide'
import { operationTaskLabel, PORTAL_WITHDRAWAL_TASK, taskNextStep, taskResponsibility, taskTarget } from '@/lib/operations/taskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'

type Access = { permissions: string[]; isPlatformAdmin: boolean; userId: string }
type Props = { task: CustomerOperationTaskRow; access: Access; withdrawals?: PortalWithdrawals }

export default function TaskGuide({ task, access, withdrawals }: Props) {
  if (!operationTaskLabel(task.task_type)) return null
  const isWithdrawal = task.task_type === PORTAL_WITHDRAWAL_TASK
  const evidence = withdrawals?.get(task)
  const destination = isWithdrawal ? evidence?.destination : taskTarget(task)
  const nextStep = ['open','in_progress','blocked','action_required'].includes(task.status) ? taskNextStep(task.task_type) : null
  const due = task.due_at ?? task.metadata?.dueAt
  const valid = typeof due === 'string' && Number.isFinite(Date.parse(due))
  const dedicatedOwner = ['ediel_actor_test_watch', 'ediel_response_risk'].includes(task.task_type)
  // Databasen anger om en ny sändning av samma innehåll kan hjälpa. Utkorgens åtgärder är plattformens.
  const rowId = task.metadata?.outboxId
  const outboxId = task.task_type === 'ediel_outbox_unsent' && access.isPlatformAdmin && task.metadata?.requeue === true
    && ['open', 'in_progress', 'blocked', 'action_required'].includes(task.status) && typeof rowId === 'string' && isUuid(rowId) ? rowId : null
  return <div className="mt-2 space-y-1 text-xs text-slate-800">
    <p>{taskResponsibility(task.task_type)}{dedicatedOwner ? '' : task.assigned_to === access.userId
      ? ' · tilldelad dig' : task.assigned_to ? ' · tilldelad en annan användare' : ' · ingen person tilldelad'}</p>
    {isWithdrawal ? <>
      <p>Kunden har begärt att få ångra sitt avtal på Mina sidor.</p>
      {evidence ? <>
        <p>{evidence.receivedAt
          ? <>Begäran kom in <time dateTime={evidence.receivedAt}>{formatAdminDateTime(evidence.receivedAt)}</time> (svensk tid)</>
          : 'Kontrollera när begäran kom in.'}</p>
        <p>{evidence.lastDay
          ? <>Kundens sista ångerdag är <time dateTime={evidence.lastDay}>{evidence.lastDay}</time>.</>
          : 'Sista ångerdag saknas. Kontrollera ångerfristen manuellt.'}</p>
      </> : <p>Ärendets datum kunde inte bekräftas. Be en behörig handläggare kontrollera underlaget.</p>}
      <p>Kontrollera vilken ångerinformation kunden fick och om anmälan om leverantörsbytet har skickats.
        Att stänga uppgiften häver inte spärren.</p>
    </> : null}
    {nextStep ? <p><strong>Nästa steg</strong> {nextStep}</p> : null}
    {valid
      ? <p>{isWithdrawal ? 'Handlägg senast' : 'Senast'} <time dateTime={due}>{formatAdminDateTime(due)}</time></p>
      : isWithdrawal ? null : <p>Ingen fastställd frist</p>}
    {destination && canOpenAdminHref(access, destination.href)
      ? <Link className="inline-block font-semibold underline" href={destination.href}>{destination.label}</Link> : null}
    {outboxId ? <RequeueForm outboxId={outboxId} /> : null}
  </div>
}
