import { supabaseService } from '@/lib/supabase/service'

type Page = { data: { id: string }[] | null; error: unknown }

async function* ids(read: (after?: string) => PromiseLike<Page>) {
  let after: string | undefined
  while (true) {
    const { data, error } = await read(after)
    if (error || !data) throw new Error('Uppföljningskön kunde inte läsas.')
    for (const row of data) {
      if (!row.id || (after && row.id <= after)) throw new Error('Uppföljningskön har fel ordning.')
      after = row.id
      yield row.id
    }
    if (data.length < 100) return
  }
}

// Use the second five-minute slot after 03:00 in the customer operations
// job. Only the two database commands can make changes, under source locks.
export async function runNightlyBillingCaseResolution(input: { actorUserId: string; now?: Date }) {
  const result = { checked: 0, linked: 0, resolved: 0, failed: 0 }
  const clock = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(input.now ?? new Date())
  if (!/^03:0[5-9]$/.test(clock)) return result

  const companies = ids(after => {
    const query = supabaseService.from('companies').select('id').eq('is_active', true)
      .eq('status', 'active').eq('lifecycle_status', 'active').eq('is_paused', false)
      .is('suspended_at', null).order('id').limit(100)
    return after ? query.gt('id', after) : query
  })
  for await (const company of companies) {
    for (const kind of ['case', 'task'] as const) {
      const candidates = ids(after => {
        const query = kind === 'case'
          ? supabaseService.from('customer_cases').select('id').eq('company_id', company)
            .eq('source', 'batch_2c_operations').in('status', ['open', 'action_required', 'awaiting_external_response'])
            .in('reason_category', ['partner_export', 'missing_meter_values', 'metering_period_gap'])
          : supabaseService.from('customer_operation_tasks').select('id').eq('company_id', company)
            .in('status', ['open', 'in_progress', 'blocked', 'action_required'])
            .in('task_type', ['final_invoice_pending', 'billing_export_blocker'])
        if (after) query.gt('id', after)
        return query.order('id').limit(100)
      })
      try {
        for await (const id of candidates) {
          result.checked++
          try {
            const scope = { p_company_id: company, p_actor_user_id: input.actorUserId }
            const { data, error } = kind === 'case'
              ? await supabaseService.rpc('gridex_resolve_billing_case_v1', { ...scope, p_case_id: id })
              : await supabaseService.rpc('gridex_resolve_billing_task_v1', { ...scope, p_task_id: id })
            if (error) result.failed++
            else if (data === 'resolved') result.resolved++
            else if (data === 'linked' && kind === 'task') result.linked++
            // An inaccessible company and an absent company both return SQL NULL.
            else if (data !== 'held' && data !== null) result.failed++
          } catch {
            result.failed++
          }
        }
      } catch {
        // A failed queue read cannot be interpreted as a completed run.
        result.failed++
      }
    }
  }
  return result
}
