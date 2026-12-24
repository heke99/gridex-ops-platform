// r4456: 14.1. The physical meter moves, the qualified debit stays on the
// previous contract. Never take that customer's site from the new owner.
import { instantMicros } from './underlayIntervals'

type Row = Record<string, unknown>

export function isTransferredFinalDebit(input: {
  companyId: string
  customerId: string
  siteId: string
  meter: Row | null
  periods: readonly Row[]
  terminated?: { contractId: string; supplyPeriodId: string }
  contract: Row | null
  end: unknown
}): boolean {
  const { companyId, customerId, siteId, meter, periods, terminated, contract, end } = input
  if (!meter || !customerId || !siteId || !terminated || !contract || contract.status !== 'terminated' ||
      contract.id !== terminated.contractId || contract.customer_id !== customerId || contract.company_id !== companyId ||
      (contract.customer_site_id ?? contract.site_id) !== siteId || meter.company_id !== companyId ||
      !meter.id || !meter.customer_id || meter.customer_id === customerId || typeof end !== 'string') return false

  const at = instantMicros(end)
  if (at === null) return false
  const pointPeriods = periods.filter(p => p.company_id === companyId && p.metering_point_id === meter.id)
  const previous = pointPeriods.find(p => p.id === terminated.supplyPeriodId)
  if (!previous || previous.status !== 'ended' || previous.customer_id !== customerId ||
      (previous.customer_contract_id ?? previous.contract_id) !== contract.id ||
      typeof previous.market_end_at !== 'string' || instantMicros(previous.market_end_at) !== at) return false

  const next = pointPeriods.filter(p => ['active', 'confirmed_by_grid_owner', 'ending', 'ended'].includes(String(p.status)) &&
    typeof p.market_start_at === 'string' && instantMicros(p.market_start_at) === at)
  return next.length === 1 && next[0].customer_id === meter.customer_id
}
