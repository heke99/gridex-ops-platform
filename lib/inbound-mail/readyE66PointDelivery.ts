import { updateMeterValueBillingReadiness, type MeterValueBillingGateCommand } from '@/lib/billing/meterValueBillingMatcher'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { evaluateGatesTogether } from '@/lib/inbound-mail/e66GateBatch'
import { saveE66PointGates } from '@/lib/inbound-mail/saveE66PointGates'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// Values whose decisions are saved together.
const E66_POINT_GROUP = 32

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
  if (storedTransactions.length > together) {
    // Re-reading every finished IDE can exhaust each turn before reaching
    // the first unfinished one. Find only outstanding IDEs in this source.
    const stored = new Set(storedTransactions)
    let cursor: string | undefined
    for (;;) {
      if (Date.now() >= until) return false
      let pending = tenantSelect(companyId, 'normalized_metering_values', 'source_transaction_reference')
        .eq('source_message_id', sourceId).eq('revision_status', 'current').is('billing_gate_evaluated_at', null)
        .not('source_transaction_reference', 'is', null)
      if (cursor !== undefined) pending = pending.gt('source_transaction_reference', cursor)
      const { data, error } = await pending.order('source_transaction_reference').limit(128)
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('e66_point_delivery_values_required')
      if (!data.length) return true
      const references = (data as { source_transaction_reference: string }[]).map(row => row.source_transaction_reference)
      if (references.some(id => typeof id !== 'string' || !id || id === cursor)) throw new Error('e66_point_delivery_reference_invalid')
      cursor = references[references.length - 1]
      // A held IDE may have partial values. Only storage receipts authorize
      // evaluation. Finish each selected IDE even when the page ends mid-IDE.
      const current = [...new Set(references)].filter(id => stored.has(id))
      for (let i = 0; i < current.length; i += together) {
        if (!await readyE66PointDelivery(companyId, sourceId, current.slice(i, i + together), checkpoint, until, valuesPerSeries)) return false
      }
    }
  }
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    if (Date.now() >= until) return false
    const { data, error } = await tenantSelect(companyId, 'normalized_metering_values', 'id,source_metering_value_id,metering_point_id,period_start,period_end').eq('source_message_id', sourceId).eq('revision_status', 'current')
      .in('source_transaction_reference', storedTransactions).is('billing_gate_evaluated_at', null).gt('id', after).order('id').limit(size)
    if (error) throw error
    if (!data) throw new Error('e66_point_delivery_values_required')
    const values = data as Array<{ id: string; source_metering_value_id: string | null; metering_point_id: string; period_start: string; period_end: string }>
    if (!values.length) return true
    if (Date.now() >= until) return false
    after = values[values.length - 1].id
    const qualifiedValues = await loadQualifiedBillingValues(companyId, values.map(row => row.id))
    // Each group is saved in one transaction. A resumed claim reads only those
    // that still lack an evaluation, even if the turn ended mid-page.
    for (let first = 0; first < values.length; first += E66_POINT_GROUP) {
      if (Date.now() >= until) {
        if (first > 0) await checkpoint()
        return false
      }
      const group = values.slice(first, first + E66_POINT_GROUP)
      const saved = await evaluateGatesTogether(group, (row, commit: (command: MeterValueBillingGateCommand) => Promise<unknown>) => {
        const meterId = row.source_metering_value_id
        if (!meterId) throw new Error('e66_point_delivery_meter_required')
        return updateMeterValueBillingReadiness({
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
            // The database receipt goes back to the evaluation.
            return await commit(command) as void
          },
        })
      }, decisions => saveE66PointGates(companyId, decisions), () => Date.now() >= until)
      if (saved.length < group.length) {
        await checkpoint()
        return false
      }
    }
    await checkpoint()
    if (Date.now() >= until) return false
    if (values.length < size) return true
  }
}
