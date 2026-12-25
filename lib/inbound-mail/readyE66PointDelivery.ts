import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { supabaseService } from '@/lib/supabase/service'

// A delivery may have several accepted IDEs. Evaluate each observation using
// the ordinary meter-value matcher and its guarded, company-scoped writer.
export async function readyE66PointDelivery(companyId: string, sourceId: string, checkpoint: () => Promise<void>) {
  const size = 16
  for (let offset = 0; ; offset += size) {
    const { data: values, error } = await supabaseService.from('normalized_metering_values')
      .select('id,source_metering_value_id,metering_point_id,period_start,period_end,billing_gate_status')
      .eq('company_id', companyId).eq('source_message_id', sourceId).eq('revision_status', 'current')
      .order('id').range(offset, offset + size - 1)
    if (error) throw error
    if (!values || (!offset && !values.length)) throw new Error('e66_point_delivery_values_required')
    const pending = values.filter(row => row.billing_gate_status !== 'eligible')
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
