import 'server-only'
import { readByIds } from '@/lib/db/completeRead'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

type Switch = { id: string; company_id: string | null; customer_id: string | null }
type Outbound = { id: string; source_id: string; customer_id: string }
type Review = { subject_key: string; due_at: string | null }

// Bara den granskade svarstiden från den aktuella anmälan på den här sidan.
// En leveranstid eller en äldre anmälan är inte bevis på när nätägaren tog emot den.
export async function switchDeadlines(rows: Switch[]) {
  const deadlines = new Map<string, string>()
  for (const [company, switches] of Map.groupBy(rows, r => r.company_id)) {
    if (!company) continue
    const requests = await readByIds<Outbound>(switches.map(s => s.id), (ids, from, to) =>
      tenantSelect(company, 'outbound_requests', 'id,source_id,customer_id')
        .eq('source_type', 'supplier_switch_request').eq('message_code', 'Z03').eq('request_type', 'supplier_switch')
        .in('source_id', ids).in('status', ['syntax_accepted', 'application_accepted', 'acknowledged']).order('id').range(from, to))
    const bySwitch = Map.groupBy(requests, r => r.source_id)
    const reviews = await readByIds<Review>(requests.map(r => r.id), (ids, from, to) =>
      tenantSelect(company, 'ediel_rule_reviews', 'id,subject_key,due_at')
        .eq('subject_type', 'outbound_request').eq('rule_id', 'T25')
        .in('subject_key', ids).in('status', ['watch', 'late']).order('id').range(from, to))
    const byRequest = Map.groupBy(reviews, r => r.subject_key)
    for (const row of switches) {
      const match = bySwitch.get(row.id)
      if (!row.customer_id || match?.length !== 1 || match[0].customer_id !== row.customer_id) continue
      const limit = byRequest.get(match[0].id)
      if (limit?.length === 1 && limit[0].due_at) deadlines.set(row.id, limit[0].due_at)
    }
  }
  return deadlines
}
