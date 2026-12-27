import { supabaseService } from '@/lib/supabase/service'
import { evaluateSiteSwitchReadiness } from './readiness'
import type { CustomerOperationTaskRow, SwitchReadinessResult } from './types'

const active = ['open', 'in_progress', 'blocked', 'action_required']
// The task writer records a readinessCode but no binding to a switch,
// contract or specific mandate. A site-level signature cannot prove that
// the exact mandate required by an existing switch has been verified.
const codes = [
  'metering_point_missing',
  'meter_point_id_missing', 'grid_owner_missing', 'grid_area_missing', 'price_area_missing',
  'current_supplier_missing', 'move_in_date_missing',
]
type Candidate = Pick<CustomerOperationTaskRow, 'id' | 'company_id' | 'customer_id' | 'site_id' |
  'metering_point_id' | 'task_type' | 'metadata' | 'status' | 'updated_at'>

async function check(company: string, customer: string, site: string, now: Date) {
  const [location, points] = await Promise.all([
    supabaseService.from('customer_sites').select('*').eq('company_id', company)
      .eq('customer_id', customer).eq('id', site).maybeSingle(),
    supabaseService.from('metering_points').select('*', { count:'exact' }).eq('company_id', company)
      .eq('site_id', site).order('created_at', { ascending:false }).order('id', { ascending:false }),
  ])
  // An incomplete page can hide the actual candidate.
  if (location.error || points.error || !points.data || points.count !== points.data.length) {
    throw new Error('Beredskapsunderlaget är ofullständigt.')
  }
  if (location.data?.company_id !== company || location.data.customer_id !== customer || location.data.id !== site) return null
  return evaluateSiteSwitchReadiness({site:location.data, meteringPoints:points.data, powersOfAttorney:[], now})
}

function resolved(task: Candidate, result: SwitchReadinessResult) {
  if (result.siteId !== task.site_id || result.customerId !== task.customer_id ||
      (task.metering_point_id && result.candidateMeteringPointId !== task.metering_point_id)) return false
  // With no candidate the evaluator cannot assess its identity, grid owner or area.
  if (!result.candidateMeteringPointId && !['current_supplier_missing','move_in_date_missing'].includes(task.task_type)) return false
  return !result.issues.some(issue => issue.taskType === task.task_type)
}

async function closeTask(company: string, task: Candidate, actor: string, result: SwitchReadinessResult) {
  // The evaluator's result is a proposal. Only the locked database check
  // can close this version against the same candidate and current rights.
  const {data,error} = await supabaseService.rpc('gridex_resolve_readiness_task_v1', {
    p_company_id:company, p_customer_id:task.customer_id, p_site_id:task.site_id, p_task_id:task.id,
    p_actor_user_id:actor, p_task_type:task.task_type, p_expected_status:task.status, p_version:task.updated_at,
    p_task_point_id:task.metering_point_id, p_candidate_id:result.candidateMeteringPointId,
  })
  if (error || typeof data!=='boolean') throw new Error('Beredskapsuppgiften kunde inte prövas.')
  return data
}

// The existing customer operations job runs every five minutes. 03:00 local
// occurs once on both Swedish clock-change days. A retry only sees open tasks.
export async function runNightlyReadinessTasks(input: {actorUserId:string; now?:Date}) {
  const now = input.now ?? new Date()
  const result = {checked:0, closed:0, failed:0}
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone:'Europe/Stockholm',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }).format(now)
  if (!/^03:0[0-4]$/.test(clock)) return result

  let companyCursor: string | undefined
  while (true) {
    let list = supabaseService.from('companies').select('id').eq('is_active',true)
      .eq('status','active').eq('is_paused',false).eq('lifecycle_status','active').is('suspended_at',null).order('id').limit(100)
    if (companyCursor) list=list.gt('id',companyCursor)
    const companies = await list
    if (companies.error || !companies.data) throw new Error('Bolagen kunde inte kontrolleras.')
    if (!companies.data.length) break
    for (const {id:company} of companies.data) {
      if (!company || (companyCursor && company <= companyCursor)) throw new Error('Bolagslistan kunde inte läsas i ordning.')
      companyCursor=company
      try {
        const {data,error} = await supabaseService.rpc('gridex_actor_has_company_permission', {
          p_actor_user_id:input.actorUserId, p_company_id:company, p_permission:'masterdata.write',
        })
        if (error || typeof data!=='boolean') { result.failed++; continue }
        if (!data) continue
      } catch {
        result.failed++
        continue
      }
      let cursor: string | undefined
      while (true) {
        let query = supabaseService.from('customer_operation_tasks')
          .select('id,company_id,customer_id,site_id,metering_point_id,task_type,metadata,status,updated_at')
          .eq('company_id',company).in('status',active).in('task_type',codes).order('id').limit(100)
        if (cursor) query=query.gt('id',cursor)
        const page=await query
        if (page.error || !page.data) { result.failed++; break }
        if (!page.data.length) break
        const checks = new Map<string,ReturnType<typeof check>>()
        for (const task of page.data as Candidate[]) {
          if (!task.id || (cursor && task.id <= cursor)) throw new Error('Uppgifterna kunde inte läsas i ordning.')
          cursor=task.id
          if (!task.customer_id || !task.site_id || task.company_id !== company ||
            task.metadata?.readinessCode !== task.task_type || !codes.includes(task.task_type) || !active.includes(task.status)) continue
          result.checked++
          try {
            const key = task.customer_id + '/' + task.site_id
            const current = checks.get(key) ?? check(company,task.customer_id,task.site_id,now)
            checks.set(key,current)
            const readiness = await current
            if (readiness && resolved(task,readiness) && await closeTask(company,task,input.actorUserId,readiness)) result.closed++
          } catch {
            // Report the failure to the cron owner without logging customer information.
            result.failed++
          }
        }
        if (page.data.length < 100) break
      }
    }
    if (companies.data.length < 100) break
  }
  return result
}
