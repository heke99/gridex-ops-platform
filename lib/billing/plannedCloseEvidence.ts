import { loadQualifiedBillingValues } from './sourceBasis'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { object, text, type JsonRecord } from './underlayIntervals'

type TenantSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

// The file may predate the customer's move-out. Only the existing writer
// can bind an already eligible value to a completed move-out event. It
// checks both permissions, locks the sources and records the action.
export async function refreshPlannedCloseEvidence(companyId: string, actor: string, period: JsonRecord, rows: JsonRecord[]) {
  const sources = new Map<string, string>();
  const changed: string[] = [];
  for (const row of rows) {
    const source = text(row.source_message_id);
    const id = text(row.id);
    if (!source || !id || row.billing_administrative_close_basis || row.supply_period_id !== period.id
      || row.customer_id !== period.customer_id || row.metering_point_id !== period.metering_point_id
      || row.billing_status !== 'billable' || row.billing_gate_status !== 'eligible'
      || object(row.metadata).partial_source_interval) continue;
    if (!sources.has(source)) {
      const { data, error } = await (tenantDb(companyId).from('ediel_messages').select('environment') as TenantSelect)
        .eq('id', source).eq('direction', 'inbound')
        .eq('message_family', 'UTILTS').eq('message_code', 'E66').maybeSingle<{ environment: string }>();
      if (error || !data || !['test', 'production'].includes(data.environment)) break;
      sources.set(source, data.environment);
    }
    const { error } = await supabaseService.rpc('gridex_requalify_planned_move_out_metering_value_v1', {
      p_company_id: companyId, p_actor_user_id: actor, p_environment: sources.get(source)!, p_normalized_value_id: id,
    });
    if (error) break;
    changed.push(id);
  }
  if (!changed.length) return;
  const refreshed = await loadQualifiedBillingValues(companyId, changed);
  for (const row of rows) {
    const current = refreshed.get(String(row.id));
    if (current) Object.assign(row, current);
  }
}
