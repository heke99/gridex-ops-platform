import { PRODAT_EL_AGGREGATION_PRODUCTS } from '@/lib/ediel/prodat/prodatMeterChangeFacts'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'

/** PM.14: field 242 decides whether a metering point measures withdrawn or fed-in energy. */
export type ProductDirection = 'consumption' | 'production'
export type ProductDirectionIssue = 'unknown' | 'contradiction'

// The catalogue owns the meaning (E31, first tuple value: Z01 fed in, Z04 withdrawn).
// PRODAT field 242 allows only the aggregation products, not every E31 series.
const directions: ReadonlyMap<string, ProductDirection> = new Map(PRODAT_EL_AGGREGATION_PRODUCTS.flatMap(code => {
  const types = new Set(UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === 'E31' && row.productCode === code).map(row => row.tuple[0]))
  const direction = types.size !== 1 ? null : types.has('Z01') ? 'production' as const : types.has('Z04') ? 'consumption' as const : null
  return direction ? [[code, direction] as const] : []
}))

export function prodatProductDirection(productCode: string | null | undefined): ProductDirection | null {
  return directions.get(productCode?.trim() ?? '') ?? null
}

const FACILITY_ID = /^\d{18}$/
const POINT_ID_COLUMNS = ['ediel_metering_point_id', 'meter_point_id', 'metering_point_id', 'normalized_metering_point_id'] as const
const values = (row: object, columns: readonly string[]): string[] => columns.map(column => (row as Record<string, unknown>)[column])
  .filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean)

/** The rows that are the facility asked for. NY.61: a point's own id wins, then the id of its site. ediel_reference on a
 * fed-in point may hold the consumption facility's id, also on an older point stored as consumption. A point found only
 * through it is therefore never used when it is production, or when it has another facility id of its own. */
export function pointsWithOwnId<T extends object>(rows: readonly T[], ids: readonly string[]): T[] {
  const named = (columns: readonly string[]) => rows.filter(row => values(row, columns).some(value => ids.includes(value)))
  const own = named(POINT_ID_COLUMNS)
  if (own.length) return own
  const asked = ids.some(id => FACILITY_ID.test(id))
  const without = (row: T, columns: readonly string[]) => storedPointDirection(row) !== 'production' && !(asked && values(row, columns).some(value => FACILITY_ID.test(value)))
  const site = named(['site_facility_id']).filter(row => without(row, POINT_ID_COLUMNS))
  return site.length ? site : rows.filter(row => without(row, [...POINT_ID_COLUMNS, 'site_facility_id']))
}

/** The id a message may state for a point, '' when it has none. The site's id and the older reference column can both
 * hold the consumption facility's id, so they never name a production point. */
export function statedPointId(row: object | null | undefined): string {
  if (!row) return ''
  const production = storedPointDirection(row) === 'production'
  const facility = values(row, production ? POINT_ID_COLUMNS : [...POINT_ID_COLUMNS, 'site_facility_id']).find(value => FACILITY_ID.test(value))
  if (facility) return facility
  const reference = production ? '' : values(row, ['ediel_reference'])[0] ?? ''
  // Fältet fylls också i för hand med en egen referens. Bara ett riktigt anläggnings-id får användas som ett.
  return FACILITY_ID.test(reference) ? reference : values(row, ['ediel_metering_point_id', 'meter_point_id'])[0] ?? ''
}

/** Reason Z70 (duty to receive) without a code is fed-in energy. Z70 with a consumption code is a
 * contradiction and any other missing or unknown code has no direction: neither is ever guessed.
 * Field 513 states the direction in Z14V and Z14VH, where field 242 carries no such code. */
export function resolveProdatDirection(input: { productCode?: string | null; reasonForTransaction?: string | null; installationType?: string | null }): {
  direction: ProductDirection | null
  issue: ProductDirectionIssue | null
} {
  const code = input.productCode?.trim() || null
  const mustReceive = input.reasonForTransaction?.trim() === 'Z70'
  const byCode = code ? prodatProductDirection(code) : mustReceive ? 'production' : null
  const type = input.installationType?.trim() || null
  const byType = type === 'E18' ? 'production' : type === 'E17' ? 'consumption' : null
  // E19 is both directions, so it agrees with neither.
  if (byCode && type && byType !== byCode) return { direction: null, issue: 'contradiction' }
  const direction = byCode ?? byType
  if (mustReceive && direction === 'consumption') return { direction: null, issue: 'contradiction' }
  return { direction, issue: direction ? null : 'unknown' }
}

/** Direction of a stored metering point. `mixed` and missing values are not evidence of the opposite. */
export function storedPointDirection(row: { product_direction?: unknown; measurement_type?: unknown } | null | undefined): ProductDirection | null {
  const value = row?.product_direction ?? row?.measurement_type
  return value === 'production' || value === 'consumption' ? value : null
}

export const PRODAT_DIRECTION_ERRORS = {
  unknown: 'PRODAT_DIRECTION_UNKNOWN: Riktningen måste avgöras först. Meddelandet säger inte om anläggningen tar ut eller matar in el. Skapa mätpunkten med rätt riktning och koppla ärendet till den.',
  contradiction: 'PRODAT_DIRECTION_CONTRADICTION: Riktningen måste avgöras först. Uppgifterna om riktning i meddelandet säger emot varandra.',
  opposite: 'PRODAT_DIRECTION_OPPOSITE: Den befintliga anläggningen eller mätpunkten har en annan riktning än meddelandet. Inget har sparats.',
  selectionRequired: 'PRODAT_OBJECT_GRAPH_SELECTION_REQUIRED: Anläggningen eller mätpunkten finns redan hos kunden. Välj den i ärendet, så ändras varken riktning, referens eller koppling. Inget har sparats.',
  sameFacility: 'PRODAT_PRODUCTION_OWN_ID_REQUIRED: Inmatningen har samma id som förbrukningsanläggningen i fält 319. Inmatning ska ha ett eget anläggnings-id. Inget har sparats.',
  obsoletePlan: 'PRODAT_OBJECT_APPLICATION_PLAN_DIRECTION_OBSOLETE: Det låsta beslutet har en annan riktning än produktkoden i originalet och kan inte återupptas. Avvisa ärendet.',
} as const
