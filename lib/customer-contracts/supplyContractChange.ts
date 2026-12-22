// N7: ett nytt avtal tar över en pågående leverans hos samma bolag (20261224980000).
// Rena regler utan databas, delade av faktureringens spärr och kundkortet.

type RecordLike = Record<string, unknown> | null | undefined

export type SupplyContractChangeStatus = 'requested' | 'planned' | 'needs_review' | 'applied' | 'cancelled'

export type WithdrawnSupplyContractDecision = 'restore_old' | 'new_contract' | 'end_supply' | 'withdrawal_invalid'

export type SupplyContractChange = {
  id: string
  newContractId: string
  oldContractId: string
  effectiveOn: string | null
  status: SupplyContractChangeStatus
  code: string | null
  message: string | null
  /** The customer withdrew from the new contract after it took over the supply. */
  withdrawal?: { decision: WithdrawnSupplyContractDecision | null } | null
}

/** Billing from the day of the change stays stopped until one of these ends it. */
export function withdrawnSupplyContractOpen(change: SupplyContractChange | null): boolean {
  return change?.status === 'applied' && Boolean(change.withdrawal)
    && change.withdrawal!.decision !== 'restore_old' && change.withdrawal!.decision !== 'withdrawal_invalid'
}

const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const time = (value: unknown): number => (filled(value) ? Date.parse(value) : Number.NaN)

/** The closed part of a supply that continued, with the contract that applied to that part. That contract has since
 *  been replaced or has ended with the supply; after a withdrawal it can also still be active, which needs no exception. */
export function endedByContractChange(supply: Record<string, unknown>, contract: Record<string, unknown>): boolean {
  return supply.status === 'ended' && supply.source_process === 'contract_change'
    && contract.status === 'terminated' && (contract.status_reason_code === 'contract_change' || contract.termination_reason === 'supply_end')
    && filled(contract.id) && supply.contract_id === contract.id
    && filled(supply.end_date) && (supply.actual_end_date ?? supply.end_date) === supply.end_date
    && Number.isFinite(time(supply.market_start_at)) && Number.isFinite(time(supply.market_end_at))
}

/** The stored gate was accepted by the database for exactly this value, closed part and contract. */
export function persistedContractChangeBasis(value: Record<string, unknown>, supply: Record<string, unknown>, contract: Record<string, unknown>): boolean {
  const gate = value.billing_gate_snapshot as RecordLike
  const basis = gate?.supply_source_basis as RecordLike
  return Boolean(gate && basis) && gate!.status === 'eligible' && gate!.contract_id === contract.id
    && gate!.normalized_metering_value_id === value.id && gate!.source_message_id === value.source_message_id
    && basis!.qualified === true && filled(basis!.contractChangeId) && basis!.periodId === supply.id
    && basis!.companyId === supply.company_id && basis!.customerId === supply.customer_id && basis!.meteringPointId === supply.metering_point_id
}

const day = (value: string) => new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))

/** Plain text for the customer card. */
export function supplyContractChangeText(change: SupplyContractChange): string {
  const from = change.effectiveOn ? day(change.effectiveOn) : null
  if (change.status === 'applied' && change.withdrawal && change.withdrawal.decision !== 'withdrawal_invalid') {
    if (change.withdrawal.decision === 'restore_old') return `Kunden ångrade avtalet. Det tidigare avtalet gäller leveransen från och med ${from}.`
    const stopped = `Kunden har ångrat avtalet, som gäller leveransen från och med ${from}. Faktureringen från den dagen är stoppad.`
    if (change.withdrawal.decision === 'new_contract') return `${stopped} Upprätta ett nytt avtal med kunden.`
    if (change.withdrawal.decision === 'end_supply') return `${stopped} Avsluta leveransen i det vanliga flödet.`
    return `${stopped} Välj vad som ska gälla.`
  }
  if (change.status === 'applied') return `Avtalet gäller den pågående leveransen från och med ${from}.`
  if (change.status === 'planned') {
    return change.code === 'waiting_for_invoice' || change.code === 'waiting_for_withdrawal'
      ? `Avtalet ska gälla den pågående leveransen från och med ${from}. ${change.message ?? ''}`.trim()
      : `Avtalet börjar gälla den pågående leveransen ${from}. Leveransen fortsätter utan avbrott.`
  }
  if (change.status === 'needs_review') return change.message ?? 'Avtalet kunde inte kopplas till leveransen. Granska avtalen.'
  if (change.status === 'cancelled') return 'Bytet till det här avtalet är avbrutet. Det nuvarande avtalet fortsätter att gälla.'
  return change.message ?? 'Avtalet väntar på att kopplas till den pågående leveransen. Det sker automatiskt.'
}

type SupplyContractScope = { id: string; status: string; metering_point_id?: string | null; customer_site_id?: string | null; site_id?: string | null }

/** Whether staff may link this contract: signed, and another contract supplies the same metering point. A contract without a
 *  metering point follows its site; the database requires that the site has exactly one. */
export function canChangeSupplyContract(contract: SupplyContractScope & { energy_direction?: string | null }, contracts: readonly SupplyContractScope[]): boolean {
  const site = (row: SupplyContractScope) => row.customer_site_id ?? row.site_id ?? null
  return contract.status === 'signed' && (contract.energy_direction ?? 'consumption') === 'consumption'
    && contracts.some((other) => other.id !== contract.id && other.status === 'active'
      && (contract.metering_point_id ? other.metering_point_id === contract.metering_point_id : site(contract) !== null && site(other) === site(contract)))
}
