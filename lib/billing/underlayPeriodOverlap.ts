type WriteError = { code?: unknown; message?: unknown; details?: unknown }

const CONSTRAINT = 'billing_underlays_live_period_excl'
export const UNDERLAY_PERIOD_OVERLAP =
  'billing_underlay_period_overlap: Mätpunkten har redan ett levande underlag för hela eller delar av perioden. Granska det befintliga underlaget innan ett nytt skapas.'

/** Databasens spärr mot två levande underlag för samma mätpunkt, energiriktning och dag. */
export function isUnderlayPeriodOverlap(error: unknown): boolean {
  const { code, message } = (error ?? {}) as WriteError
  return code === '23P01' && typeof message === 'string' && message.includes(CONSTRAINT)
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
