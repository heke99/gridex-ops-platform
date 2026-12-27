import Link from 'next/link'
import RequeueForm from '@/app/admin/ediel/outbox/RequeueForm'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { operationTaskLabel, taskResponsibility, taskTarget } from '@/lib/operations/taskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'

type Access = { permissions: string[]; isPlatformAdmin: boolean; userId: string }
export default function TaskGuide({ task, access }: { task: CustomerOperationTaskRow; access: Access }) {
  if (!operationTaskLabel(task.task_type)) return null
  const destination = taskTarget(task)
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
    <p>{valid ? <>Senast <time dateTime={due}>{formatAdminDateTime(due)}</time></> : 'Ingen fastställd frist'}</p>
    {destination && canOpenAdminHref(access, destination.href)
      ? <Link className="inline-block font-semibold underline" href={destination.href}>{destination.label}</Link> : null}
    {outboxId ? <RequeueForm outboxId={outboxId} /> : null}
  </div>
}
