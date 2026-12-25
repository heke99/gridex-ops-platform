// r4456: 15.4, NY.29
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'

const path = '/admin/billing/underlays'
async function release(form: FormData) {
  'use server'
  const actor = await requireAdminActionAccess(['billing_underlay.write'])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(actor, { allowMissing: true })
  if (!companyId || companyId !== form.get('company')) redirect(path + '?review=changed')
  await requireCompanyOperationalActionAccess(companyId, ['billing_underlay.write'])
  const db = await createSupabaseServerClient()
  const { data, error } = await db.rpc('gridex_release_consumption_day_v1', {
    p_company: companyId, p_task: String(form.get('task')), p_version: String(form.get('version')),
    p_reason: String(form.get('reason') ?? '').trim(),
  })
  revalidatePath(path)
  redirect(path + (error || data !== true ? '?review=changed' : '?review=ok'))
}

export default async function renderConsumptionReviews({companyId, result}: {companyId:string; result?:string}) {
  const db = await createSupabaseServerClient()
  const { data, error } = await db.from('customer_operation_tasks')
    .select('id,title,description,metadata,metering_point_id')
    .eq('company_id',companyId).eq('task_type','billing_consumption_review')
    .in('status',['open','in_progress','blocked','action_required']).order('created_at').order('id')
  if (error) return <p role="alert">Det gick inte att läsa förbrukning som behöver kontrolleras.</p>
  if (!result && !data?.length) return null
  const allowed = await canPresentCompanyOperationalAction(['billing_underlay.write'], companyId)
  return <section className="space-y-3 rounded-xl bg-white p-4">
    <h2 className="font-semibold">Kontrollera förbrukning</h2>
    {result === 'ok' && <p role="status">Kontrollen är sparad. Skapa underlaget igen.</p>}
    {result === 'changed' && <p role="alert">Kontrollen kunde inte sparas. Läs om underlaget och kontrollera bolag och mätvärden.</p>}
    {data?.map(row => {
      const details = (row.metadata ?? {}) as Record<string, string>
      return <article key={row.id} className="space-y-2 break-words border-t pt-3">
        <h3>{row.title}</h3>
        <p>Mätpunkt {details.point ?? row.metering_point_id}</p>
        <p>{row.description}</p>
        <p>Största timme {details.hourKwh} kWh. Hela dygnet {details.dayKwh} kWh.</p>
        {details.thresholdKwh != null && <p>Jämförelsevärde {details.thresholdKwh} kWh.</p>}
        {allowed && ['annual_limit','history_limit'].includes(details.reason) && <form action={release} className="flex flex-wrap gap-3">
          <input type="hidden" name="company" value={companyId}/>
          <input type="hidden" name="task" value={row.id}/>
          <input type="hidden" name="version" value={details.version}/>
          <label>Varför är förbrukningen riktig?
            <textarea required maxLength={1000} name="reason" className="block max-w-full rounded border"/>
          </label>
          <button type="submit" className="rounded bg-slate-900 p-2 text-white">Godkänn dygnets värden</button>
        </form>}
      </article>
    })}
  </section>
}
