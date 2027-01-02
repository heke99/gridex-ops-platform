import { adminProblem } from '@/lib/admin/adminProblem'
import { internalJobNames, type InternalJob } from '@/lib/analytics/internalJobs'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'
import { RestartInternalJobForm } from './RestartInternalJobForm'

type Job = { job: InternalJob, periods: string[], lastSuccess: string | null, oldestMissing: string | null }
type Company = { id: string, name: string }

export async function internalJobPanel(actorUserId: string, selected: string | null) {
  if (!isUuid(actorUserId)) return null
  const companyId = isUuid(selected) ? selected : null
  const { data,error } = await supabaseService.rpc('gridex_admin_internal_job_status_v1', {
    p_actor_user_id: actorUserId, p_company_id: companyId,
  })
  if (error?.code === '42501') return null
  if (error || !Array.isArray(data?.companies) || !Array.isArray(data?.jobs)) {
    return <p role="alert">{adminProblem('GX-SYSTEM-HEALTH-D159', 'Status för interna körningar kunde inte läsas.')}</p>
  }
  const companies: Company[] = data.companies
  const chosen = companies.find(c => c.id === companyId)
  const jobs: Job[] = data.jobs
  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-sm">
    <h2 className="text-lg font-semibold">Interna körningar</h2>
    <p>Välj bolag för att se missade perioder och starta om en körning. Skälet sparas i loggen.</p>
    <form method="get" className="flex flex-wrap items-center gap-3">
      <label>Bolag <select className="rounded border border-slate-400 px-3 py-2" required name="jobCompany" defaultValue={chosen?.id ?? ''}>
        <option value="">Välj bolag</option>
        {companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <button className="rounded border border-slate-400 px-3 py-2">Visa körningar</button>
    </form>
    {chosen && <div key={chosen.id}>
      <h3 className="font-bold">{chosen.name}</h3>
      <p>Välj det datum då jobbet skulle ha körts. Månadsanalysen avser föregående månad.</p>
      {jobs.map(row => <details className="mt-2 border-t pt-2" key={row.job}>
        <summary className="cursor-pointer">
          <strong>{internalJobNames[row.job]}</strong>
          <span className="ml-3">{row.lastSuccess ? 'Senast klar '+row.lastSuccess : 'Ingen registrerad körning'}</span>
          {row.oldestMissing && <span className="ml-3 font-semibold text-amber-900">Tidigaste lucka {row.oldestMissing}</span>}
        </summary>
        {row.periods.length === 0 ? <p>Det finns ingen period som kan startas om.</p>
          : <RestartInternalJobForm companyId={chosen.id} job={row.job} periods={row.periods}/>}
      </details>)}
    </div>}
  </section>
}
