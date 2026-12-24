// G2-Z09B-MANADSSTART (rättningsplanen steg 11): ett fristående byte av
// balansansvarig (egen Z09B utan samtidigt leverantörsbyte) kan bara ske den
// första i månaden (matrisrad R-ALLM-X-043, KÄLLA; Elmarknadshandboken 26B tryckt
// s. 97: "Byte av balansansvarig kan bara ske den första i månaden"). Tillkommande
// leveranser i månaden före bytet är undantagna och går inte genom denna väg.

import { toInstant } from '@/lib/ediel/rules/tid'
import { prodatNowDate203 } from '@/lib/ediel/prodat/render/dates'

export const BRP_MONTH_START_MATRIS_ID = 'R-ALLM-X-043'

/** Sant när tidpunkten är den första i månaden kl. 00.00 i svensk normaltid (UTC+1). */
export function isStockholmMonthStart(effectiveAt: string): boolean {
  // Date drops submillisecond digits. A nonzero fraction cannot be midnight.
  if (typeof effectiveAt !== 'string' || /\.\d*[1-9]/.test(effectiveAt)) return false
  try {
    const instant = toInstant(effectiveAt)
    return instant.getUTCSeconds() === 0 && prodatNowDate203(instant).endsWith('010000')
  } catch {
    return false
  }
}
