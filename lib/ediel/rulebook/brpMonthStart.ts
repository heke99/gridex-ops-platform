// G2-Z09B-MANADSSTART (rättningsplanen steg 11): ett fristående byte av
// balansansvarig (egen Z09B utan samtidigt leverantörsbyte) kan bara ske den
// första i månaden (matrisrad R-ALLM-X-043, KÄLLA; Elmarknadshandboken 26B tryckt
// s. 97: "Byte av balansansvarig kan bara ske den första i månaden"). Tillkommande
// leveranser i månaden före bytet är undantagna och går inte genom denna väg.

import { stockholmDateForInstant, stockholmLocalToUtc } from '@/lib/time/stockholm'

export const BRP_MONTH_START_MATRIS_ID = 'R-ALLM-X-043'

/** Sant när tidpunkten är dygnsgränsen den första i en svensk kalendermånad. */
export function isStockholmMonthStart(effectiveAt: string): boolean {
  const instant = new Date(effectiveAt)
  if (!Number.isFinite(instant.getTime())) return false
  const date = stockholmDateForInstant(instant)
  const [year, month, day] = date.split('-').map(Number)
  return day === 1 && stockholmLocalToUtc({ year, month, day }).getTime() === instant.getTime()
}
