import { updateMeterValueBillingReadiness } from '@/lib/billing/meterValueBillingMatcher'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// A delivery may have several accepted IDEs. Evaluate each observation using
// the ordinary meter-value matcher and its guarded, company-scoped writer.
// Only IDEs with every hour stored are passed in. Values that were already
// evaluated are skipped, so a resumed claim spends its time on new work. Hours
// that a newer file has replaced are evaluated with that file. False when the
// time is up and values remain.
export async function readyE66PointDelivery(
  companyId: string, sourceId: string, storedTransactions: readonly string[], checkpoint: () => Promise<void>, until: number, valuesPerSeries = 0,
): Promise<boolean> {
  if (!storedTransactions.length) return true
  // From 32 values the database reads the whole series at once. Every read checks the whole decision of each series
  // that it meets: take a few short series at a time, but a series with a whole month alone and in larger parts.
  const long = valuesPerSeries > 100, size = long ? 128 : 32, together = long ? 1 : 4
  const [near, rest] = [storedTransactions.slice(0, together), storedTransactions.slice(together)]
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    if (Date.now() >= until) return false
    const { data, error } = await tenantSelect(companyId, 'normalized_metering_values', 'id,source_metering_value_id,metering_point_id,period_start,period_end').eq('source_message_id', sourceId).eq('revision_status', 'current')
      .in('source_transaction_reference', near).is('billing_gate_evaluated_at', null).gt('id', after).order('id').limit(size)
    if (error) throw error
    if (!data) throw new Error('e66_point_delivery_values_required')
    const values = data as Array<{ id: string; source_metering_value_id: string | null; metering_point_id: string; period_start: string; period_end: string }>
    if (!values.length) break
    if (Date.now() >= until) return false
    after = values[values.length - 1].id
    const qualifiedValues = await loadQualifiedBillingValues(companyId, values.map(row => row.id))
    for (const [index, row] of values.entries()) {
      // The write commits one value. A resumed claim reads only those that
      // still lack an evaluation, even if the turn ended mid-page.
      if (Date.now() >= until) {
        if (index > 0) await checkpoint()
        return false
      }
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
    await checkpoint()
    if (Date.now() >= until) return false
    if (values.length < size && !rest.length) return true
    if (values.length < size) break
  }
  return readyE66PointDelivery(companyId, sourceId, rest, checkpoint, until, valuesPerSeries)
}
