// Leveransstart hålls tillbaka under ångerfristen (lag 2005:59 2 kap. 10 a §
// och 15 §). Ägarbeslut 2026-12-19 (samlad åtgärdsplan 8.1 och 13, rad 2v):
// utan kundens uttryckliga begäran om tidig start vid signeringen börjar
// leveransen till en konsument eller enskild firma tidigast dagen efter
// ångerfristens sista dag. Med en sådan begäran gäller kundens önskade datum.
// Aktiebolag och andra juridiska personer har ingen ångerrätt och påverkas inte.
//
// Fristens sista dag, vem som har ångerrätt och vad som räknas som begäran om
// tidig start bestäms bara i lib/customer-legal/portalWithdrawal.ts
// (portalWithdrawalWindow, readEarlyStartChoice, earliestSupplyStartDay). Den
// här modulen avgör bara vilka avtal som gäller för en anläggning och
// sammanställer beviset som sparas på leverantörsbytet.
//
// Alla läsningar är bolagsbundna (tenantDb). En läsning som misslyckas ger
// aldrig en tidigare start: anroparen får `unavailable` och håller bytet.
//
// portalWithdrawal.ts drar in e-postkön, webhookar och OpenAPI-releaserna.
// lib/operations/db importerar den här modulen, så reglerna laddas först när
// ett golv räknas ut; att de inte kan laddas ger också `unavailable`.
import type { PortalWithdrawalContract, WithdrawalRightHolder } from '@/lib/customer-legal/portalWithdrawal'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

/** Blocker code when the start may lie inside the withdrawal period. */
export const SUPPLY_START_INSIDE_WITHDRAWAL_PERIOD = 'supply_start_inside_withdrawal_period'
/** Blocker code when the withdrawal facts could not be read (fail closed). */
export const SUPPLY_START_WITHDRAWAL_CHECK_UNAVAILABLE = 'supply_start_withdrawal_check_unavailable'
export const SUPPLY_START_WITHDRAWAL_HOLD_VERSION = 'supply_start_withdrawal_hold_v1'

/** Contracts that bind a coming supply. Drafts and ended contracts have no start to hold. */
const SUPPLY_CONTRACT_STATUSES = ['signed', 'active'] as const
type ReadResult = { data: unknown; error: { message?: string } | null }
/** The PostgREST select builder, as far as this module uses it. */
type SelectBuilder = PromiseLike<ReadResult> & {
  eq: (column: string, value: unknown) => SelectBuilder
  in: (column: string, values: readonly unknown[]) => SelectBuilder
  or: (filter: string) => SelectBuilder
  maybeSingle: () => PromiseLike<ReadResult>
}
const CONTRACT_COLUMNS = 'id,customer_id,company_id,status,site_id,customer_site_id,signed_at,withdrawal_deadline_at,metadata'

export type SupplyStartWithdrawalFloor = {
  /** First day supply may start; null when the withdrawal period holds nothing back. */
  earliestStartDay: string | null
  /** Last day of the withdrawal period of the contract that sets the floor. */
  lastWithdrawalDay: string | null
  holder: WithdrawalRightHolder | null
  /** The contract whose period sets the floor (or was checked). */
  contractId: string | null
  /** True when every contract still inside its period carries an explicit early-start request. */
  earlyStartRequested: boolean
  /** The facts could not be read; the caller must hold the switch. */
  unavailable: boolean
  /** The Swedish day the check was made for. */
  evaluatedOn: string
  /** Swedish explanation for staff and the evidence record. */
  reason: string
}

function holderLabel(holder: WithdrawalRightHolder | null) {
  return holder === 'sole_trader' ? 'enskild firma' : 'konsument'
}

function noFloor(evaluatedOn: string, reason: string, patch: Partial<SupplyStartWithdrawalFloor> = {}): SupplyStartWithdrawalFloor {
  return {
    earliestStartDay: null, lastWithdrawalDay: null, holder: null, contractId: null,
    earlyStartRequested: false, unavailable: false, evaluatedOn, reason, ...patch,
  }
}

function unavailable(evaluatedOn: string, contractId: string | null): SupplyStartWithdrawalFloor {
  return noFloor(evaluatedOn,
    'Kundens ångerrätt och begäran om tidig start kunde inte läsas. Leverantörsbytet hålls tills uppgifterna kan kontrolleras.',
    { unavailable: true, contractId })
}

/**
 * The first day supply may start for the customer's contract(s) at the site.
 * With an exact contract id only that contract counts; otherwise every signed
 * or active contract of the customer for the site (or without a site) counts,
 * and the latest floor wins. Everything is read within `companyId`.
 */
export async function resolveSupplyStartWithdrawalFloor(input: {
  companyId: string
  customerId: string
  siteId?: string | null
  contractId?: string | null
  now?: Date
}): Promise<SupplyStartWithdrawalFloor> {
  const now = input.now ?? new Date()
  const evaluatedOn = stockholmDateForInstant(now)
  const contractId = typeof input.contractId === 'string' && input.contractId.trim() ? input.contractId.trim() : null
  if (!input.companyId?.trim() || !input.customerId?.trim()) return unavailable(evaluatedOn, contractId)
  try {
    const { customerWithdrawalRight, earliestSupplyStartDay, portalWithdrawalWindow, readEarlyStartChoice } =
      await import('@/lib/customer-legal/portalWithdrawal')
    const db = tenantDb(input.companyId)
    const customerRead = await (db.from('customers').select('id,customer_type,org_number') as SelectBuilder)
      .eq('id', input.customerId).maybeSingle()
    if (customerRead.error || !customerRead.data) return unavailable(evaluatedOn, contractId)
    const customer = customerRead.data as { customer_type?: string | null; org_number?: string | null }
    const holder = customerWithdrawalRight(customer, new Date(`${evaluatedOn}T12:00:00Z`))
    if (!holder) {
      return noFloor(evaluatedOn, 'Kunden har ingen ångerrätt (juridisk person). Startdatumet påverkas inte av ångerfristen.', { contractId })
    }

    let contracts: PortalWithdrawalContract[] = []
    if (contractId) contracts = await readContracts(input.companyId, input.customerId, { contractId })
    // A switch without an exact (signed) contract is checked against every
    // contract that can be supplied at the site, so nothing slips through.
    if (contracts.length === 0) contracts = await readContracts(input.companyId, input.customerId, { siteId: input.siteId ?? null })

    let chosen: { contract: PortalWithdrawalContract; lastDay: string; earliest: string } | null = null
    let coveredByEarlyStart: { contract: PortalWithdrawalContract; lastDay: string } | null = null
    for (const contract of contracts) {
      if (contract.company_id && contract.company_id !== input.companyId) continue
      if (contract.customer_id !== input.customerId) continue
      const window = portalWithdrawalWindow(contract, customer, evaluatedOn)
      if (!window) continue
      const signedAttempt = typeof contract.metadata?.signature_request_id === 'string' ? contract.metadata.signature_request_id : null
      const choice = await readEarlyStartChoice({
        companyId: input.companyId, contractId: contract.id, signatureRequestId: signedAttempt, signedAt: contract.signed_at,
      })
      const earliest = earliestSupplyStartDay({ lastWithdrawalDay: window.lastDay, earlyStartRequested: choice?.requested === true })
      if (!earliest) {
        coveredByEarlyStart ??= { contract, lastDay: window.lastDay }
        continue
      }
      if (!chosen || earliest > chosen.earliest) chosen = { contract, lastDay: window.lastDay, earliest }
    }

    if (chosen) {
      return {
        earliestStartDay: chosen.earliest, lastWithdrawalDay: chosen.lastDay, holder, contractId: chosen.contract.id,
        earlyStartRequested: false, unavailable: false, evaluatedOn,
        reason: `Kunden har ångerrätt (${holderLabel(holder)}) och har inte uttryckligen begärt tidig start vid signeringen. `
          + `Ångerfristen löper till och med ${chosen.lastDay}, så leveransen kan börja tidigast ${chosen.earliest}.`,
      }
    }
    if (coveredByEarlyStart) {
      return noFloor(evaluatedOn,
        `Kunden begärde uttryckligen tidig start vid signeringen. Ångerfristen löper till och med ${coveredByEarlyStart.lastDay}, men kundens önskade startdatum gäller.`,
        { holder, contractId: coveredByEarlyStart.contract.id, lastWithdrawalDay: coveredByEarlyStart.lastDay, earlyStartRequested: true })
    }
    return noFloor(evaluatedOn, 'Ångerfristen har löpt ut eller inget signerat avtal har en pågående ångerfrist.', { holder, contractId })
  } catch {
    return unavailable(evaluatedOn, contractId)
  }
}

async function readContracts(companyId: string, customerId: string, scope: { contractId?: string; siteId?: string | null }) {
  let query = (tenantDb(companyId).from('customer_contracts').select(CONTRACT_COLUMNS) as SelectBuilder)
    .eq('customer_id', customerId).in('status', SUPPLY_CONTRACT_STATUSES)
  if (scope.contractId) query = query.eq('id', scope.contractId)
  else if (scope.siteId) {
    // The site id is placed in a PostgREST or-filter, so only a UUID is accepted.
    if (!isUuid(scope.siteId)) throw new Error('supply_start_site_id_invalid')
    query = query.or(`customer_site_id.eq.${scope.siteId},site_id.eq.${scope.siteId},and(customer_site_id.is.null,site_id.is.null)`)
  }
  const { data, error } = await query
  if (error) throw new Error(error.message ?? 'supply_start_contracts_unreadable')
  return (Array.isArray(data) ? data : []) as PortalWithdrawalContract[]
}

export type SupplyStartWithdrawalDecision = {
  /** The start to use: the requested day, or the floor when that is later. */
  startDate: string | null
  /** True when a requested (or missing) start was moved to the floor. */
  moved: boolean
}

/** Moves a start inside the withdrawal period to the first allowed day. */
export function holdSupplyStartUntilWithdrawalEnds(requestedStartDate: string | null | undefined, floor: Pick<SupplyStartWithdrawalFloor, 'earliestStartDay'>): SupplyStartWithdrawalDecision {
  const requested = typeof requestedStartDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(requestedStartDate) ? requestedStartDate.slice(0, 10) : null
  if (!floor.earliestStartDay) return { startDate: requested, moved: false }
  if (requested && requested >= floor.earliestStartDay) return { startDate: requested, moved: false }
  return { startDate: floor.earliestStartDay, moved: true }
}

/** True when this start lies inside the withdrawal period without an early-start request. */
export function supplyStartInsideWithdrawalPeriod(startDate: string | null | undefined, floor: Pick<SupplyStartWithdrawalFloor, 'earliestStartDay'>): boolean {
  if (!floor.earliestStartDay || typeof startDate !== 'string') return false
  return startDate.slice(0, 10) < floor.earliestStartDay
}

/** Swedish refusal for a start that may not be moved (staff's explicit date, an already sent switch). */
export function supplyStartWithdrawalRefusal(startDate: string | null | undefined, floor: SupplyStartWithdrawalFloor): string {
  if (floor.unavailable) return floor.reason
  return `Startdatumet ${startDate ?? '(saknas)'} ligger inom kundens ångerfrist. ${floor.reason} `
    + 'Välj ett senare startdatum, eller registrera kundens uttryckliga begäran om tidig start vid signeringen.'
}

/** The evidence stored on the switch request (validation_snapshot and metadata). */
export function supplyStartWithdrawalEvidence(input: {
  floor: SupplyStartWithdrawalFloor
  requestedStartDate: string | null | undefined
  effectiveStartDate: string | null | undefined
}) {
  const requested = input.requestedStartDate ?? null
  const effective = input.effectiveStartDate ?? null
  return {
    version: SUPPLY_START_WITHDRAWAL_HOLD_VERSION,
    evaluated_on: input.floor.evaluatedOn,
    holder: input.floor.holder,
    contract_id: input.floor.contractId,
    last_withdrawal_day: input.floor.lastWithdrawalDay,
    earliest_start_day: input.floor.earliestStartDay,
    early_start_requested: input.floor.earlyStartRequested,
    unavailable: input.floor.unavailable,
    requested_start_date: requested,
    effective_start_date: effective,
    moved: Boolean(input.floor.earliestStartDay && effective && requested !== effective && effective === input.floor.earliestStartDay),
    reason: input.floor.reason,
  }
}
