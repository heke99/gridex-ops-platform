import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { CUSTOMER_DETAIL_PAGE_READ, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { GRID_TERMINATION_NOTICE_TASK_TYPE } from '@/lib/customer-contracts/terminationGridNotice'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { formatAdminDateTime } from '@/lib/ui/format'
import { ASSIGNED_SUPPLY_INFO_TASK_TYPE } from '@/lib/customer-notifications/assignedSupplyInformation'
import { registerGridTerminationNoticeReceiptAction, sendAssignedSupplyQuarterlyInformationAction } from './actions'

export const dynamic = 'force-dynamic'

type Task = {
  id: string
  customer_id: string | null
  task_type: string
  status: string
  priority: string
  title: string
  due_at: string | null
  metadata: Record<string, unknown> | null
}

const OPEN = ['open', 'in_progress', 'blocked']

export default async function LagkravPage({ searchParams }: { searchParams: Promise<{ status?: string; message?: string }> }) {
  const access = await requireAdminPageKeyAccess('operations.tasks')
  const params = await searchParams
  // Both actions require masterdata.write; other roles follow the tasks read-only.
  const canWrite = await canPresentAdminAction([MASTERDATA_PERMISSIONS.WRITE])
  const canOpenCustomer = access.isPlatformAdmin || hasPermissionRequirement(access.permissions, CUSTOMER_DETAIL_PAGE_READ)
  if (!access.companyId) {
    return <main className="p-6"><h1 className="text-xl font-semibold">Lagkrav mot kund och nät</h1><p>Välj ett bolag för att se och utföra uppgifterna.</p></main>
  }
  const db = await createSupabaseServerClient()
  const { data, error } = await db.from('customer_operation_tasks')
    .select('id,customer_id,task_type,status,priority,title,due_at,metadata')
    .eq('company_id', access.companyId)
    .in('task_type', [GRID_TERMINATION_NOTICE_TASK_TYPE, ASSIGNED_SUPPLY_INFO_TASK_TYPE])
    .in('status', OPEN)
    .order('due_at', { ascending: true })
    .limit(200)
  const tasks = (data ?? []) as Task[]
  const terminations = tasks.filter((task) => task.task_type === GRID_TERMINATION_NOTICE_TASK_TYPE)
  const assigned = tasks.filter((task) => task.task_type === ASSIGNED_SUPPLY_INFO_TASK_TYPE)

  return (
    <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Lagkrav mot kund och nät" subtitle="Anmälan av uppsägning till nätföretaget samma dag (elmarknadslagen 12 kap. 12 §) och kvartalsinformation till kunder med anvisat avtal." />
      {params.message && (
        <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>
          {params.message}
        </p>
      )}
      {error && <p role="alert">Uppgifterna kunde inte läsas med aktuell behörighet.</p>}

      <section aria-labelledby="uppsagning" className="space-y-3">
        <h2 id="uppsagning" className="text-lg font-semibold">Uppsägningar att anmäla till nätföretaget</h2>
        <p className="text-sm text-slate-600">Anmälan görs manuellt tills kanal och format är fastställda. Registrera när och hur den gjordes, med kvittoreferens.</p>
        {!terminations.length && <p className="text-sm text-slate-600">Inga öppna anmälningar.</p>}
        {terminations.map((task) => (
          <article key={task.id} className="rounded border border-slate-300 p-4">
            <h3 className="font-medium">{task.title}</h3>
            <p className="text-sm">Uppsägning registrerad {formatAdminDateTime(String(task.metadata?.registeredAt ?? ''))} · frist {task.due_at ? formatAdminDateTime(task.due_at) : 'saknas'}{task.priority === 'urgent' ? ' · fristen har passerat' : ''}</p>
            {canWrite ? <form action={registerGridTerminationNoticeReceiptAction} className="mt-3 grid gap-3 sm:grid-cols-2">
              <input type="hidden" name="task_id" value={task.id} />
              <label className="text-sm">Anmäld (svensk tid)
                <input required type="datetime-local" name="notified_at" className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm">Kanal
                <input required name="channel" maxLength={200} placeholder="t.ex. e-post till nätföretaget" className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <label className="text-sm sm:col-span-2">Kvittoreferens
                <input required name="receipt_reference" maxLength={500} className="mt-1 block w-full rounded border border-slate-400 p-2" />
              </label>
              <div className="sm:col-span-2"><button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Registrera anmälan</button></div>
            </form> : null}
            {task.customer_id && canOpenCustomer ? <Link href={`/admin/customers/${task.customer_id}`} className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
          </article>
        ))}
      </section>

      <section aria-labelledby="anvisad" className="space-y-3">
        <h2 id="anvisad" className="text-lg font-semibold">Kvartalsinformation till kunder med anvisat avtal</h2>
        <p className="text-sm text-slate-600">Den första informationen skickas automatiskt vid anvisningen. Här skickas informationen om utbud och jämförelse varje kvartal.</p>
        {!assigned.length && <p className="text-sm text-slate-600">Ingen kvartalsinformation väntar.</p>}
        {assigned.map((task) => (
          <article key={task.id} className="rounded border border-slate-300 p-4">
            <h3 className="font-medium">{task.title}</h3>
            <p className="text-sm">Anvisad {formatAdminDateTime(String(task.metadata?.assignedAt ?? ''))} · senast {task.due_at ? formatAdminDateTime(task.due_at) : 'saknas'}</p>
            {canWrite ? <form action={sendAssignedSupplyQuarterlyInformationAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="task_id" value={task.id} />
              <label className="text-sm">Har kunden fortfarande anvisat avtal?
                <select name="still_assigned" defaultValue="yes" className="mt-1 block rounded border border-slate-400 p-2">
                  <option value="yes">Ja, schemalägg nästa kvartal</option>
                  <option value="no">Nej, avsluta påminnelserna</option>
                </select>
              </label>
              <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Skicka kvartalsinformation</button>
            </form> : null}
            {task.customer_id && canOpenCustomer ? <Link href={`/admin/customers/${task.customer_id}`} className="mt-2 inline-flex text-sm font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
          </article>
        ))}
      </section>
    </main>
  )
}
