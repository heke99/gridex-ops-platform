import type { PermissionMarketTransitionResult } from './permissionMarketTransition'

export const REPORT_START_ISSUE = 'ediel_z14v_f302_review'
export const REPORT_START_TITLE = 'Z14V · Granska startdatum i F302'
export const REPORT_START_ACTION = 'Tillståndsansvarig behöver jämföra varje berörd anläggning med Z13 och nätavtalet. Kontrollera KQ7 från styrkt mottagning och pröva F321 separat.'

/** Internal T.05 review only. The native partition has already bound each
 * segment to its own inbound original. No customer data or wire identifiers
 * are needed to identify a scope within that immutable receipt. */
export function reportStartScopes(partition: Partial<PermissionMarketTransitionResult>) {
  if (partition.sourceCode !== 'Z14') return []
  return (partition.manifest ?? [])
    .filter(entry => entry.status === 'held' && entry.reason === 'permission_report_start_review_required')
    .map(entry => ({
      permissionId: entry.permissionId,
      messageIndex: entry.object.messageIndex,
      segments: entry.object.registers.map(register => register.segmentIndex),
    }))
}
