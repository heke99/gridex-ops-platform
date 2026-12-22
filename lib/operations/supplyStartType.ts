/**
 * The one place that decides how a supply starts at a facility: an ordinary
 * supplier switch, a move-in or a takeover.
 *
 * The choice is made explicitly in every entry (forms, website application,
 * import, API) and is stored in `customer_sites.metadata.process_type`. It is
 * never guessed from a date: a wished start date is not a move-in date.
 *
 *   move_in_date                          the day the customer moves in (move-in/takeover only)
 *   metadata.requested_start_date         the day the customer wants an ordinary switch to start
 */
type JsonRecord = Record<string, unknown>

export type SupplyStartType = 'switch' | 'move_in' | 'move_out_takeover'
export const SUPPLY_START_TYPES: readonly SupplyStartType[] = ['switch', 'move_in', 'move_out_takeover']

export const SUPPLY_START_TYPE_LABELS: Record<SupplyStartType, string> = {
  switch: 'Byte av elleverantör',
  move_in: 'Inflyttning',
  move_out_takeover: 'Övertagande',
}

/** customer_sites.metadata.process_type, the vocabulary of customerSiteProcessContext. */
export type StoredSupplyProcessType = 'supplier_switch_existing_site' | 'move_in' | 'takeover'

const STORED_BY_TYPE: Record<SupplyStartType, StoredSupplyProcessType> = {
  switch: 'supplier_switch_existing_site',
  move_in: 'move_in',
  move_out_takeover: 'takeover',
}

const TYPE_BY_ALIAS: Record<string, SupplyStartType> = {
  switch: 'switch',
  supplier_switch: 'switch',
  supplier_switch_existing_site: 'switch',
  byte: 'switch',
  leverantörsbyte: 'switch',
  leverantorsbyte: 'switch',
  elhandlarbyte: 'switch',
  move_in: 'move_in',
  inflytt: 'move_in',
  inflyttning: 'move_in',
  move_out_takeover: 'move_out_takeover',
  takeover: 'move_out_takeover',
  övertagande: 'move_out_takeover',
  overtagande: 'move_out_takeover',
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

/** Reads an explicit choice. Anything unknown is no choice, never a default. */
export function parseSupplyStartType(value: unknown): SupplyStartType | null {
  const key = text(value)?.toLowerCase()
  return key && Object.hasOwn(TYPE_BY_ALIAS, key) ? TYPE_BY_ALIAS[key] : null
}

export function storedSupplyProcessType(type: SupplyStartType): StoredSupplyProcessType {
  return STORED_BY_TYPE[type]
}

/** The type stored on the site, or null when nobody has chosen one. */
export function chosenSupplyStartType(site: { metadata?: unknown } | null | undefined): SupplyStartType | null {
  const metadata = record(site?.metadata)
  return parseSupplyStartType(metadata.process_type ?? metadata.processType)
}

export type SupplyStartResolution =
  | { type: SupplyStartType; source: 'chosen' | 'derived' }
  | { type: null; source: 'unclear' }

/**
 * The chosen type, or for older rows without a choice a careful reading:
 * no move-in date and no previous address is an ordinary switch, a move-in date
 * together with a previous address is a move-in. Everything else is unclear
 * (older registrations saved the wished start date as move-in date) and staff
 * must choose, because the wrong type sends the wrong market message.
 */
export function resolveSupplyStartType(site: unknown): SupplyStartResolution {
  const row = record(site)
  const chosen = chosenSupplyStartType(row)
  if (chosen) return { type: chosen, source: 'chosen' }
  const moveInDate = text(row.move_in_date)
  const movedFrom = Boolean(text(row.moved_from_street) || text(row.moved_from_postal_code)
    || text(row.moved_from_city) || text(row.moved_from_supplier_name))
  if (!moveInDate && !movedFrom) return { type: 'switch', source: 'derived' }
  if (moveInDate && movedFrom) return { type: 'move_in', source: 'derived' }
  return { type: null, source: 'unclear' }
}

/** The wished start: the move-in day for a move, otherwise the stored wish. Never a move-in date for a switch. */
export function siteRequestedStartDate(site: unknown): string | null {
  const row = record(site)
  const { type } = resolveSupplyStartType(row)
  if (type === 'move_in' || type === 'move_out_takeover') return text(row.move_in_date)
  return text(record(row.metadata).requested_start_date)
}

export type SupplyStartSiteFields = {
  move_in_date: string | null
  metadata: { process_type: StoredSupplyProcessType; requested_start_date: string | null }
}

/**
 * The site fields for an explicit choice. A switch never gets a move-in date
 * and a move never gets a separate wished start.
 */
export function supplyStartSiteFields(input: {
  type: SupplyStartType
  moveInDate?: string | null
  requestedStartDate?: string | null
}): SupplyStartSiteFields {
  const isMove = input.type !== 'switch'
  return {
    move_in_date: isMove ? text(input.moveInDate) : null,
    metadata: {
      process_type: storedSupplyProcessType(input.type),
      requested_start_date: isMove ? null : text(input.requestedStartDate),
    },
  }
}

export type SupplyStartBlocker = { code: string; message: string }

/**
 * The request type automation may create for a site, or why staff must act.
 * A takeover has no supported market message of its own here, so it is never
 * sent as an ordinary switch.
 */
export function automaticSwitchRequestType(site: unknown):
  | { requestType: 'switch' | 'move_in'; blocker: null }
  | { requestType: null; blocker: SupplyStartBlocker } {
  const { type } = resolveSupplyStartType(site)
  if (type === 'switch' || type === 'move_in') return { requestType: type, blocker: null }
  if (type === 'move_out_takeover') {
    return { requestType: null, blocker: { code: 'supply_start_takeover_manual', message: 'Övertagande startas inte automatiskt. Hantera övertagandet på kundkortet under Leverantörsbyte.' } }
  }
  return { requestType: null, blocker: { code: 'supply_start_type_unclear', message: 'Välj byte, inflyttning eller övertagande på anläggningen och spara.' } }
}

/**
 * An open, not yet sent request of another type than the one chosen on the
 * site must not go out: it would carry the wrong reason to the grid owner.
 */
export function supplyStartTypeConflict(site: unknown, request: { request_type?: unknown } | null | undefined): SupplyStartBlocker | null {
  const resolved = resolveSupplyStartType(site)
  const existing = parseSupplyStartType(request?.request_type)
  if (resolved.source !== 'chosen' || !existing || existing === resolved.type) return null
  return {
    code: 'supply_start_type_conflict',
    message: `Ärendet är skapat som ${SUPPLY_START_TYPE_LABELS[existing].toLowerCase()} men anläggningen är vald som ${SUPPLY_START_TYPE_LABELS[resolved.type].toLowerCase()}. Avbryt ärendet och starta ett nytt med rätt typ.`,
  }
}

/**
 * True when a person chose the type on the request (the switch form or the
 * uploaded document). Requests created by automation carry a type that older
 * code read from a date, so the site must confirm it before they are sent.
 */
export function requestTypeChosenByStaff(request: { automation_origin?: unknown } | null | undefined): boolean {
  if (!request) return false
  const origin = text(request.automation_origin)
  return origin === null || origin === 'document_upload'
}

/**
 * The site fields every entry saves. With a chosen type the single date an entry
 * collects is a move-in date or a wished start depending on the type. Without
 * one both dates are kept as stated, so the site is read by the careful rule.
 */
export function supplyStartFieldsFromEntry(input: {
  type: SupplyStartType | null
  moveInDate?: string | null
  requestedStartDate?: string | null
}): { move_in_date: string | null; metadata: { process_type?: StoredSupplyProcessType; requested_start_date: string | null } } {
  const moveIn = text(input.moveInDate)
  const requested = text(input.requestedStartDate)
  if (!input.type) return { move_in_date: moveIn, metadata: { requested_start_date: requested } }
  return supplyStartSiteFields({ type: input.type, moveInDate: moveIn ?? requested, requestedStartDate: requested ?? moveIn })
}
