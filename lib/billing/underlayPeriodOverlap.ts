type WriteError = { code?: unknown; message?: unknown; details?: unknown }

const CONSTRAINT = 'billing_underlays_live_period_excl'
export const UNDERLAY_PERIOD_OVERLAP =
  'billing_underlay_period_overlap: Mätpunkten har redan ett levande underlag för hela eller delar av perioden. Granska det befintliga underlaget innan ett nytt skapas.'

/** Databasens spärr mot två levande underlag för samma mätpunkt, energiriktning och dag. */
export function isUnderlayPeriodOverlap(error: unknown): boolean {
  const { code, message } = (error ?? {}) as WriteError
  return code === '23P01' && typeof message === 'string' && message.includes(CONSTRAINT)
}

/** Raden är ersatt av ett annat underlag (gridex_billing_source.replace_underlay_v1). Den är historik
 *  och ska varken faktureras, räknas som ofärdig eller visas som ett fel att åtgärda. */
export function isReplacedUnderlay(row: unknown): boolean {
  return (row as { billing_block_reason?: unknown } | null)?.billing_block_reason === 'billing_underlay_replaced'
}

/** Databasen avbröt för att en annan skrivning av samma underlag pågick. Skrivningen är idempotent och kan göras om. */
export function isUnderlayWriteBusy(error: unknown): boolean {
  return ['40P01', '40001', '55P03'].includes(String((error as WriteError | null)?.code))
}

/** Mätpunkten och riktningen som databasen nekade, ur DETAIL. Null när uppgiften saknas. */
export function overlappingUnderlayScope(error: unknown): { meteringPointId: string; energyDirection: string } | null {
  if (!isUnderlayPeriodOverlap(error)) return null
  const { details } = error as WriteError
  const match = typeof details === 'string'
    ? /\)=\(([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}), (\w+), /.exec(details) : null
  return match ? { meteringPointId: match[1], energyDirection: match[2] } : null
}

/** Skrivfelet att kasta vidare: ett begripligt fel vid överlapp, annars originalet. */
export function underlayWriteError(error: unknown): unknown {
  return isUnderlayPeriodOverlap(error) ? new Error(UNDERLAY_PERIOD_OVERLAP, { cause: error }) : error
}
