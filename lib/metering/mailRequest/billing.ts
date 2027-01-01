import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { updateMeterValueBillingReadiness, type MeterValueBillingGateCommand } from '@/lib/billing/meterValueBillingMatcher'
import { loadQualifiedBillingValues } from '@/lib/billing/sourceBasis'
import { meteringMailRpc, optionalMeteringMailRpc } from './store'

type Queued = { id: string; normalized_id: string; company_id: string; metering_point_id: string; period_start: string; period_end: string }
const PART = 100, PARALLEL = 6

const meterValue = (value: Queued) => ({ id: value.id, company_id: value.company_id, metering_point_id: value.metering_point_id, period_start: value.period_start, period_end: value.period_end,
  source_ediel_message_id: null, canonical_dedupe_key: null, source_transaction_reference: null, source_system: 'mejl' })

/** Godkända värden från mejl prövas av samma fakturaspärr som alla andra värden och blir då en del av fakturaunderlaget. */
export async function billApprovedMailValues(limit = 1000): Promise<{ ready: number; held: number }> {
  const queue = await optionalMeteringMailRpc<Queued[]>('gridex_metering_mail_billing_queue_v1', { p_limit: limit }) ?? []
  const result = { ready: 0, held: 0 }, failures: string[] = []
  for (let from = 0; from < queue.length;) {
    const companyId = queue[from].company_id, part = queue.slice(from, from + PART).filter(value => value.company_id === companyId)
    from += part.length
    try {
      const qualifiedValues = await loadQualifiedBillingValues(companyId, part.map(value => value.normalized_id))
      const commands: MeterValueBillingGateCommand[] = []
      // Det första värdet går ensamt, så att ett gemensamt hinder ger ett ärende och inte flera samtidigt.
      for (let at = 0; at < part.length; at += at ? PARALLEL : 1) await mapWithConcurrency(part.slice(at, at ? at + PARALLEL : 1), PARALLEL, value =>
        updateMeterValueBillingReadiness({ meterValue: meterValue(value), sourceMessageId: null, qualifiedValues, commitBillingGate: async command => { commands.push(command) } }))
      await meteringMailRpc<number>('gridex_metering_mail_set_billing_gates_v1', { p_company_id: companyId, p_commands: commands })
      for (const { p_gate } of commands) result[p_gate.billing_status === 'billable' ? 'ready' : 'held'] += 1
    } catch {
      // Ett värde i delen nekades. De prövas då ett och ett, så att bara det värdet hålls.
      for (const value of part) try {
        const status = await updateMeterValueBillingReadiness({ meterValue: meterValue(value) })
        if (status !== 'replaced') result[status === 'billable' ? 'ready' : 'held'] += 1
      } catch (error) { failures.push(`${value.id}: ${error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? 'okänt fel')}`) }
    }
  }
  if (failures.length) throw new Error(`${failures.length} värden kunde inte prövas. ${failures[0]}`)
  return result
}
