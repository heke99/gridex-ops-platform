import type { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { emitCustomerOperationEvent } from '@/lib/customers/customerOperationEvents'
import { listSupplyContractChanges } from '@/lib/customer-contracts/supplyContractChangeRead'
import { supplyContractChangeText } from '@/lib/customer-contracts/supplyContractChange'
import { planSupplyContractChange } from '@/lib/customer-contracts/supplyContractChangeStore'

type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>

// N7: the company already supplies this customer at the facility. A new signed
// contract then takes over the supply (20261224980000); a supplier switch would
// ask the grid owner to move the customer from the company to itself. Every entry
// that can start a switch asks here first. The reading is the same as the
// database's request_supply_contract_change_v1, so a supply that has ended, or has
// an end date, is started again with an ordinary switch.

type Row = Record<string, unknown>
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)

export type OwnSupplyScope = { companyId: string; customerId: string; siteId: string; contractId?: string | null; meteringPointId?: string | null }
export type OngoingOwnSupply = {
  periods: Array<{ id: string; contractId: string; meteringPointId: string }>
  /** The contract the switch would be for: the stated one, else the only signed contract that waits for the supply. */
  newContractId: string | null
  /** Several signed contracts wait and none was stated: staff must say which. */
  ambiguous: boolean
}

export const ONGOING_SUPPLY_BLOCKER_CODE = 'supply_already_ongoing'
export const ONGOING_SUPPLY_MESSAGE = 'Vi levererar redan el till kunden på anläggningen. Inget leverantörsbyte skickas. Ska andra villkor gälla: skapa ett nytt avtal och låt kunden signera det.'
export const ONGOING_SUPPLY_CONTRACT_MESSAGE = 'Vi levererar redan el till kunden på anläggningen. Inget leverantörsbyte skickas. Det nya avtalet tar över den pågående leveransen.'

const LIVE_CONTRACT_STATUSES = ['signed', 'active']

/** The company's own ongoing supply for the customer at the site, or null. A failed read throws: the caller must not send. */
export async function findOngoingOwnSupply(input: OwnSupplyScope): Promise<OngoingOwnSupply | null> {
  const db = tenantDb(input.companyId)
  const { data: periodRows, error } = await (db.from('customer_supply_periods')
    .select('id,contract_id,metering_point_id,status,end_date,actual_end_date,market_end_at,source_end_message_id') as ScopedSelect)
    .eq('customer_id', input.customerId)
    .in('status', ['active', 'confirmed_by_grid_owner'])
  if (error) throw error
  const open = ((periodRows ?? []) as Row[]).filter((row) => text(row.contract_id) && text(row.metering_point_id)
    && !row.end_date && !row.actual_end_date && !row.market_end_at && !row.source_end_message_id)
  if (open.length === 0) return null

  const [points, contracts] = await Promise.all([
    (db.from('metering_points').select('id,site_id,customer_site_id') as ScopedSelect)
      .in('id', open.map((row) => String(row.metering_point_id))),
    (db.from('customer_contracts').select('id,status,energy_direction,metering_point_id,customer_site_id,site_id') as ScopedSelect)
      .eq('customer_id', input.customerId).in('status', LIVE_CONTRACT_STATUSES),
  ])
  if (points.error) throw points.error
  if (contracts.error) throw contracts.error
  const contractRows = (contracts.data ?? []) as Row[]
  const contractById = new Map(contractRows.map((row) => [String(row.id), row]))
  const pointsOnSite = new Set(((points.data ?? []) as Row[])
    .filter((row) => row.site_id === input.siteId || row.customer_site_id === input.siteId).map((row) => String(row.id)))
  const isConsumption = (row: Row) => (text(row.energy_direction) ?? 'consumption') === 'consumption'
  const stated = input.contractId ? contractById.get(input.contractId) : null
  if (stated && !isConsumption(stated)) return null
  const statedPoint = text(stated?.metering_point_id) ?? input.meteringPointId ?? null

  const periods = open.filter((row) => {
    const current = contractById.get(String(row.contract_id))
    if (!current || !isConsumption(current)) return false
    return statedPoint ? row.metering_point_id === statedPoint : pointsOnSite.has(String(row.metering_point_id))
  }).map((row) => ({ id: String(row.id), contractId: String(row.contract_id), meteringPointId: String(row.metering_point_id) }))
  if (periods.length === 0) return null

  const supplied = new Set(periods.map((row) => row.contractId))
  const waiting = contractRows.filter((row) => row.status === 'signed' && isConsumption(row) && !supplied.has(String(row.id))
    && (row.metering_point_id
      ? periods.some((period) => period.meteringPointId === row.metering_point_id)
      : row.customer_site_id === input.siteId || row.site_id === input.siteId))
  return { periods, newContractId: input.contractId ?? (waiting.length === 1 ? String(waiting[0].id) : null), ambiguous: !input.contractId && waiting.length > 1 }
}

export type OwnSupplyOutcome = {
  /** already_supplied: the contract itself is the one supplied. needs_staff: nothing happens until staff act. */
  status: 'already_supplied' | 'contract_change' | 'needs_staff'
  code: string
  message: string
  contractId: string | null
  changeId: string | null
}

/**
 * Null when the switch may go on. Otherwise no switch may be created or sent, and
 * the contract change has been requested through the existing command (once).
 */
export async function takeOverOngoingOwnSupply(input: OwnSupplyScope & { actorUserId?: string | null; origin: 'staff' | 'automation'; source: string }): Promise<OwnSupplyOutcome | null> {
  const supply = await findOngoingOwnSupply(input)
  if (!supply) return null
  const contractId = supply.newContractId
  if (!contractId) return supply.ambiguous
    ? { status: 'needs_staff', code: 'several_new_contracts', message: 'Vi levererar redan el till kunden på anläggningen och flera signerade avtal väntar. Inget leverantörsbyte skickas. Välj på avtalet vilket som ska ta över leveransen.', contractId: null, changeId: null }
    : { status: 'already_supplied', code: ONGOING_SUPPLY_BLOCKER_CODE, message: ONGOING_SUPPLY_MESSAGE, contractId: null, changeId: null }
  if (supply.periods.some((period) => period.contractId === contractId)) {
    return { status: 'already_supplied', code: ONGOING_SUPPLY_BLOCKER_CODE, message: ONGOING_SUPPLY_MESSAGE, contractId, changeId: null }
  }

  const outcome = await requestChange(input, contractId)
  await emitCustomerOperationEvent({
    companyId: input.companyId, customerId: input.customerId, actorUserId: input.actorUserId ?? null,
    eventType: 'supplier_switch.supply_contract_change', title: 'Nytt avtal för en pågående leverans',
    message: `Vi levererar redan el till anläggningen. Inget leverantörsbyte skickas. ${outcome.message}`,
    customerSiteId: input.siteId, meteringPointId: supply.periods.length === 1 ? supply.periods[0].meteringPointId : null,
    status: outcome.status === 'needs_staff' ? 'needs_review' : 'in_progress',
    severity: outcome.status === 'needs_staff' ? 'warning' : 'info', actionRequired: outcome.status === 'needs_staff',
    source: input.source, actionUrl: `/admin/customers/${input.customerId}?tab=contracts`,
    payload: { contract_id: contractId, supply_contract_change_id: outcome.changeId, reason_code: outcome.code },
    idempotencyKey: `supplier_switch.supply_contract_change:${contractId}:${outcome.status}:${outcome.code}`,
  })
  return outcome
}

async function requestChange(input: OwnSupplyScope & { actorUserId?: string | null; origin: 'staff' | 'automation' }, contractId: string): Promise<OwnSupplyOutcome> {
  const answer = (status: OwnSupplyOutcome['status'], code: string, message: string, changeId: string | null): OwnSupplyOutcome => ({ status, code, message, contractId, changeId })
  try {
    const existing = (await listSupplyContractChanges(input.companyId, input.customerId)).get(contractId)
    if (existing && (existing.status === 'planned' || existing.status === 'applied')) {
      return answer('contract_change', 'supply_contract_change_planned', supplyContractChangeText(existing), existing.id)
    }
    // Staff cancelled the change: only staff may ask for it again.
    if (existing?.status === 'cancelled' && input.origin !== 'staff') {
      return answer('needs_staff', 'supply_contract_change_cancelled', supplyContractChangeText(existing), existing.id)
    }
    const staff = input.origin === 'staff' && Boolean(input.actorUserId)
    const plan = await planSupplyContractChange({
      companyId: input.companyId, customerId: input.customerId, contractId, origin: staff ? 'staff' : 'contract_signed', actorUserId: input.actorUserId ?? null,
    })
    const changeId = plan.changeId ?? existing?.id ?? null
    if (plan.status === 'planned' || plan.status === 'applied') {
      return answer('contract_change', 'supply_contract_change_planned', supplyContractChangeText({
        id: changeId ?? '', newContractId: contractId, oldContractId: '', effectiveOn: plan.effectiveOn, status: plan.status, code: plan.code, message: plan.message,
      }), changeId)
    }
    // The database keeps the request and the scheduled run tries again.
    const waits = changeId && (plan.code === 'supply_not_started' || plan.code === 'withdrawal_check_unavailable')
    return answer(waits ? 'contract_change' : 'needs_staff', plan.code ?? 'supply_contract_change_refused', plan.message ?? 'Avtalet kunde inte kopplas till leveransen. Granska avtalen.', changeId)
  } catch (error) {
    console.error('[ongoing-own-supply] contract change request failed', { companyId: input.companyId, contractId, error: (error as { message?: string } | null)?.message ?? String(error) })
    return answer('needs_staff', 'supply_contract_change_unavailable', 'Avtalsbytet kunde inte begäras just nu. Öppna avtalet på kundkortet och försök igen.', null)
  }
}
