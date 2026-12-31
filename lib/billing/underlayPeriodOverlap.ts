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

export type HeldUnderlayPoint = {
  meteringPointId: string
  /** null: riktningen är okänd och hela mätpunkten hålls. */
  energyDirection: string | null
  reason: 'overlap' | 'invoiced' | 'exported' | 'locked' | 'not_ready' | 'direction_unknown' | 'history_need'
  underlayId: string | null
  message: string
}
const HELD_MESSAGES: Record<Exclude<HeldUnderlayPoint['reason'], 'overlap' | 'history_need'>, string> = {
  invoiced: 'billing_source_finalized_underlay_requires_correction: Mätvärdena har rättats efter att perioden fakturerats. Underlaget är oförändrat tills någon har beslutat i uppgiften om rättad mätuppgift.',
  exported: 'billing_source_finalized_underlay_requires_correction: Mätvärdena har rättats efter att underlaget exporterats. Underlaget är oförändrat tills någon har beslutat i uppgiften om rättad mätuppgift.',
  locked: 'billing_source_finalized_underlay_requires_correction: Mätvärdena har rättats men underlaget eller perioden är låst. Underlaget är oförändrat och behöver granskas.',
  not_ready: 'billing_source_finalized_underlay_requires_correction: Mätvärdena har rättats men mätpunkten är inte klar för ett nytt underlag. Det tidigare underlaget faktureras inte.',
  direction_unknown: 'billing_underlay_direction_unknown: Det framgår inte om mätpunktens värden är förbrukning eller produktion. Kontrollera mätpunktens riktning.',
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** Mätpunkten som databasen nekade i det egna bolaget, och varför. Null för alla andra fel. */
export function heldUnderlayScope(error: unknown, companyId: string): HeldUnderlayPoint | null {
  const overlap = overlappingUnderlayScope(error)
  if (overlap) return { ...overlap, reason: 'overlap', underlayId: null, message: UNDERLAY_PERIOD_OVERLAP }
  const { code, message, details } = (error ?? {}) as WriteError
  if (code !== '55000' || typeof details !== 'string' ||
    (message !== 'billing_source_finalized_underlay_requires_correction' && message !== 'billing_underlay_direction_unknown')) return null
  let scope: Record<string, unknown>
  try { scope = JSON.parse(details) as Record<string, unknown> } catch { return null }
  const reason = scope.reason as keyof typeof HELD_MESSAGES
  if (scope.companyId !== companyId.toLowerCase() || typeof scope.meteringPointId !== 'string' || !UUID.test(scope.meteringPointId) ||
    typeof HELD_MESSAGES[reason] !== 'string' || (message === 'billing_underlay_direction_unknown') !== (reason === 'direction_unknown')) return null
  return { meteringPointId: scope.meteringPointId, energyDirection: typeof scope.energyDirection === 'string' ? scope.energyDirection : null,
    reason, underlayId: typeof scope.underlayId === 'string' ? scope.underlayId : null, message: HELD_MESSAGES[reason] }
}

/** Skrivfelet att kasta vidare: ett begripligt fel vid överlapp, annars originalet. */
export function underlayWriteError(error: unknown): unknown {
  return isUnderlayPeriodOverlap(error) ? new Error(UNDERLAY_PERIOD_OVERLAP, { cause: error }) : error
}

/** Hör underlaget till den mätpunkt och riktning som databasen nekade? */
export function inHeldScope(held: HeldUnderlayPoint | null, underlay: Record<string, unknown>): boolean {
  return held !== null && underlay.metering_point_id === held.meteringPointId &&
    (held.energyDirection === null || underlay.energy_direction === held.energyDirection)
}

/** Varning när avtalet avser produktion men mätvärdena är sparade i en annan riktning. */
export function directionMismatchWarnings(contractDirection: string | null | undefined, energyDirection: string | null | undefined): string[] {
  return contractDirection === 'production' && energyDirection !== 'production'
    ? ['energy_direction_mismatch: Avtalet avser produktion men mätvärdena är sparade som förbrukning. Kontrollera mätpunktens riktning.'] : []
}

// Bara fel som lagringen anger utan DETAIL för en enskild leveransperiod.
// Fel med ett eget omfång, exempelvis nekat prisunderlag, prövas av sin respektive läsare.
const CUSTOMER_REFUSALS = new Map([
  ['billing_underlay_invalid_segment', '22023'],
  ['billing_underlay_invalid_energy_direction', '22023'],
  ['billing_underlay_exact_period_required', '22023'],
  ['billing_underlay_qualified_supply_source_required', '23514'],
  ['billing_underlay_value_not_gate_eligible', '23514'],
  ['billing_underlay_quantity_must_be_positive_direction_is_separate', '23514'],
])

export function isUnderlayDataRefusal(error: unknown): boolean {
  const { code, message, details } = (error ?? {}) as WriteError
  return details == null && typeof code === 'string' && typeof message === 'string' &&
    CUSTOMER_REFUSALS.get(message) === code
}
