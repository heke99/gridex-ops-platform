import { adminProblem } from '@/lib/admin/adminProblem'
import { formatStatusLabel } from '@/lib/ui/format'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { loadSvkImportRunStatus, type SvkImportRunStatusRow } from '@/lib/energy/svkImportRunStatus'

export const dynamic = 'force-dynamic'

function formatDate(value: string | null): string {
  if (!value) return '–'
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))
}

function reconciliationTone(status: string | null): string {
  if (status === 'needs_review') return 'border-red-300 bg-red-50 text-red-800'
  if (status === 'failed_retryable') return 'border-amber-300 bg-amber-50 text-amber-900'
  if (status === 'completed') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function ReconciliationBadge({ status }: { status: string | null }) {
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${reconciliationTone(status)}`}>
      {status ?? '–'}
    </span>
  )
}

export default async function SvkImportRunsPage({
  searchParams,
}: {
  searchParams?: Promise<{ filter?: string }>
}) {
  const admin = await requireAdminPageKeyAccess('platform.svk_import_runs')
  const params = await searchParams
  const needsActionOnly = params?.filter === 'needs_action'
  let rows: SvkImportRunStatusRow[] = []
  let actionCount = 0
  let loadFailed = false
  try {
    const result = await loadSvkImportRunStatus({ needsActionOnly })
    rows = result.rows
    actionCount = result.needsActionCount
  } catch (error) {
    loadFailed = true
    // Code only: never log the raw error payload.
    console.error('[svk-import-runs] load failed', {
      event: 'svk_import_runs_load_failed',
      code: (error as { code?: unknown } | null)?.code ?? null,
    })
  }

  return (
    <div className="min-h-screen">
      <AdminHeader
        title="Nätområden från Svenska kraftnät"
        subtitle="Skrivskyddad översikt över SVK-importkörningar och avstämning mot nätägare."
        userEmail={admin.email}
        workspaceMode="platform"
      />
      <div className="space-y-6 p-4 sm:p-6 xl:p-8">
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-950">Importkörningar</h2>
              <p className="mt-1 text-sm text-slate-700">
                {actionCount} körningar behöver granskas eller köras om.
              </p>
            </div>
            <nav className="flex gap-2 text-sm font-semibold">
              <Link href="/admin/platform/svk-import-runs" aria-current={needsActionOnly ? undefined : 'page'} className={`rounded-2xl border px-3 py-1.5 ${needsActionOnly ? 'border-slate-200 text-slate-700' : 'border-slate-950 bg-slate-950 text-white'}`}>Alla</Link>
              <Link href="/admin/platform/svk-import-runs?filter=needs_action" aria-current={needsActionOnly ? 'page' : undefined} className={`rounded-2xl border px-3 py-1.5 ${needsActionOnly ? 'border-slate-950 bg-slate-950 text-white' : 'border-slate-200 text-slate-700'}`}>Kräver åtgärd</Link>
            </nav>
          </div>

          {loadFailed ? (
            <p role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{adminProblem('GX-PLATFORM-SVK-IMPORT-RUNS-01', 'Importkörningarna kunde inte läsas.')}</p>
          ) : rows.length === 0 ? (
            <p className="mt-5 text-sm text-slate-700">Inga körningar att visa.</p>
          ) : (
            <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200">
              <table className="min-w-full text-sm">
                <caption className="sr-only">SVK-geometriimporter: status, avstämning, försök, tider och felkod</caption>
                <thead className="bg-slate-50 text-left text-slate-700">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Avstämning</th>
                    <th scope="col" className="px-4 py-3 font-medium">Försök</th>
                    <th scope="col" className="px-4 py-3 font-medium">Senaste försök</th>
                    <th scope="col" className="px-4 py-3 font-medium">Startad</th>
                    <th scope="col" className="px-4 py-3 font-medium">Avslutad</th>
                    <th scope="col" className="px-4 py-3 font-medium">Felkod</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {rows.map((row) => (
                    <tr key={row.id} className={row.needsAction ? 'bg-amber-50/40' : undefined}>
                      <td className="px-4 py-3 text-slate-900">{row.status === 'needs_review' ? 'Behöver granskas' : row.status === 'failed_retryable' ? 'Kan köras om' : formatStatusLabel(row.status)}</td>
                      <td className="px-4 py-3"><ReconciliationBadge status={row.reconciliationStatus} /></td>
                      <td className="px-4 py-3 text-slate-700">{row.attempts ?? '–'}</td>
                      <td className="px-4 py-3 text-slate-700">{formatDate(row.lastAttemptAt)}</td>
                      <td className="px-4 py-3 text-slate-700">{formatDate(row.startedAt)}</td>
                      <td className="px-4 py-3 text-slate-700">{formatDate(row.finishedAt)}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700">{row.errorCode ?? '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
