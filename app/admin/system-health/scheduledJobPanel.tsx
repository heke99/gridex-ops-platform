import { adminProblem } from '@/lib/admin/adminProblem'
import { supabaseService } from '@/lib/supabase/service'
import { scheduledJobIssues } from '@/lib/ops/scheduledJobStatus'
import { isUuid } from '@/lib/validation/uuid'

const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Stockholm',
  dateStyle: 'short',
  timeStyle: 'short',
})

export async function scheduledJobPanel(actorUserId: string) {
  if (!isUuid(actorUserId)) return null
  try {
    const { data, error } = await supabaseService.rpc(
      'gridex_admin_scheduled_outcomes_v1' as never,
      {
        p_actor_user_id: actorUserId,
      } as never,
    )
    if (error?.code === '42501') return null
    if (error || !data) throw Error('scheduled_status_unavailable')
    const issues = scheduledJobIssues(data)
    return (
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
        <h2 className="text-lg font-semibold">Schemalagda körningar</h2>
        <p>
          En rad visas per avbrott tills körningen lyckas. Saknade svar visas efter fem minuter. Tiderna är svensk tid.
        </p>
        {issues.length === 0 ? (
          <p>Inga pågående avbrott.</p>
        ) : (
          <ul className="space-y-3">
            {issues.map((issue) => (
              <li key={issue.path} className="rounded border border-amber-400 bg-amber-50 p-3">
                <strong>{issue.title}</strong>
                <p>
                  {issue.failed ? 'Körningen har rapporterat fel sedan ' : 'Kvitto saknas för körningen '}
                  <time dateTime={new Date(issue.since).toISOString()}>{local.format(issue.since)}</time>.
                </p>
                <p>{issue.action}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  } catch {
    return <p role="alert">{adminProblem('GX-SYSTEM-HEALTH-D164', 'Körningarnas status kunde inte läsas. Kontrollera databasanslutningen och ladda om sidan.')}</p>
  }
}
