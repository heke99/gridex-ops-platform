import { adminProblem } from '@/lib/admin/adminProblem'
import { listStoppedProvisioningJobs } from '@/lib/tenant/provisioningJobs'
import { formatAdminDateTime } from '@/lib/ui/format'
import { RequeueProvisioningJobForm } from './RequeueProvisioningJobForm'

/** Startjobb för nya bolag som gett upp. Läsningen kräver plattformens administratör. */
export async function provisioningJobPanel() {
  const { rows, error } = await listStoppedProvisioningJobs()
  if (error) return <p role="alert" className="text-sm text-red-900">{adminProblem('GX-SYSTEM-HEALTH-D162', 'Startjobb som gett upp kunde inte läsas.')}</p>
  if (rows.length === 0) return null
  return (
    <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
      <h2 className="text-lg font-semibold">Startjobb som gett upp</h2>
      <p>Rätta orsaken först. Kör sedan om jobbet. Skälet sparas i loggen.</p>
      {rows.map((row) => {
        const company = Array.isArray(row.companies) ? row.companies[0] : row.companies
        return (
          <div key={row.id} className="border-t border-amber-200 pt-2">
            <p><strong>{company?.name ?? 'Okänt bolag'}</strong> · {row.attempt_count} försök{row.dead_letter_at ? ` · gav upp ${formatAdminDateTime(row.dead_letter_at)}` : ''}</p>
            <RequeueProvisioningJobForm companyId={row.company_id} jobId={row.id} />
          </div>
        )
      })}
    </section>
  )
}
