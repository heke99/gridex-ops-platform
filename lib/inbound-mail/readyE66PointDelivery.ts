import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// A delivery may have several accepted IDEs. Evaluate each observation using
// the ordinary meter-value matcher and its guarded, company-scoped writer.
// Only IDEs with every hour stored are passed in. Values that were already
// evaluated are skipped, so a resumed claim spends its time on new work. Hours
// that a newer file has replaced are evaluated with that file.
export async function readyE66PointDelivery(
  companyId: string, sourceId: string, storedTransactions: readonly string[], checkpoint: () => Promise<void>,
) {
  if (!storedTransactions.length) return
  const size = 16
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const { data, error } = await tenantSelect(companyId, 'normalized_metering_values', 'id,source_metering_value_id,metering_point_id,period_start,period_end,billing_gate_evaluated_at').eq('source_message_id', sourceId).eq('revision_status', 'current')
      .in('source_transaction_reference', [...storedTransactions]).gt('id', after).order('id').limit(size)
    if (error) throw error
    if (!data) throw new Error('e66_point_delivery_values_required')
    const values = data as Array<{ id: string; source_metering_value_id: string | null; metering_point_id: string; period_start: string; period_end: string; billing_gate_evaluated_at: string | null }>
    if (!values.length) return
    after = values[values.length - 1].id
    const pending = values.filter(row => !row.billing_gate_evaluated_at)
    const qualifiedValues = await loadQualifiedBillingValues(companyId, pending.map(row => row.id))
    for (const row of pending) {
      const meterId = row.source_metering_value_id
      if (!meterId) throw new Error('e66_point_delivery_meter_required')
      await updateMeterValueBillingReadiness({
        meterValue: {
          id: meterId, company_id: companyId, metering_point_id: row.metering_point_id,
          period_start: row.period_start, period_end: row.period_end, source_ediel_message_id: sourceId,
        },
        sourceMessageId: sourceId,
        qualifiedValues,
        async commitBillingGate(command) {
          if (command.p_company_id !== companyId || command.p_gate.source_message_id !== sourceId ||
              command.p_metering_value_id !== meterId || command.p_normalized_value_id !== row.id) {
            throw new Error('e66_point_delivery_meter_changed')
          }
          const result = await supabaseService.rpc('gridex_set_metering_billing_gate', command)
          if (result.error) throw result.error
        },
      })
    }
    if (pending.length) await checkpoint()
    if (values.length < size) return
  }
}
