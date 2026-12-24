import Link from 'next/link'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { operationTaskLabel, taskResponsibility, taskTarget } from '@/lib/operations/taskGuide'
import type { CustomerOperationTaskRow } from '@/lib/operations/types'
import { formatAdminDateTime } from '@/lib/ui/format'

type Access = { permissions: string[]; isPlatformAdmin: boolean; userId: string }
export default function TaskGuide({ task, access }: { task: CustomerOperationTaskRow; access: Access }) {
  if (!operationTaskLabel(task.task_type)) return null
  const destination = taskTarget(task)
  const due = task.due_at ?? task.metadata?.dueAt
  const valid = typeof due === 'string' && Number.isFinite(Date.parse(due))
  const dedicatedOwner = ['ediel_actor_test_watch', 'ediel_response_risk'].includes(task.task_type)
  return <div className="mt-2 space-y-1 text-xs text-slate-800">
    <p>{taskResponsibility(task.task_type)}{dedicatedOwner ? '' : task.assigned_to === access.userId
      ? ' · tilldelad dig' : task.assigned_to ? ' · tilldelad en annan användare' : ' · ingen person tilldelad'}</p>
    <p>{valid ? <>Senast <time dateTime={due}>{formatAdminDateTime(due)}</time></> : 'Ingen frist är registrerad för uppgiften.'}</p>
    {destination && canOpenAdminHref(access, destination.href)
      ? <Link className="inline-block font-semibold underline" href={destination.href}>{destination.label}</Link> : null}
  </div>
}
