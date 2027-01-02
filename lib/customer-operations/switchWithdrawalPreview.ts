import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import { contractCalendarDate } from '@/lib/customer-contracts/operationalDates'
import { switchWithdrawalDeadline, type SwitchWithdrawalContract } from './switchWithdrawal'

type Contract = SwitchWithdrawalContract & {
  id?: string
  company_id?: string | null
  customer_id: string
  site_id?: string | null
  customer_site_id?: string | null
  status: string
  requested_start_mode?: string | null
  requested_start_date?: string | null
  calculated_earliest_start_date?: string | null
  expected_start_at?: string | null
  starts_at?: string | null
}

export type WithdrawalBySite = Record<string, { start: string | null; lastWithdrawalDay?: string | null; earlyStartRecorded?: boolean }>

function previewStart(contract: Contract) {
  try {
    if (contract.requested_start_mode === 'specific_date') return contractCalendarDate(contract.requested_start_date)
    if (contract.requested_start_mode === 'earliest_possible') {
      const agreed = contractCalendarDate(contract.requested_start_date ?? contract.expected_start_at ?? contract.starts_at)
      const calculated = contract.calculated_earliest_start_date == null ? null : contractCalendarDate(contract.calculated_earliest_start_date)
      if (!agreed || (contract.calculated_earliest_start_date != null && !calculated)) return null
      const requestedStartDate = calculated && calculated > agreed ? calculated : agreed
      return calculateEarliestSwitchStartDate({ requestType: 'switch', requestedStartDate }).effectiveStartDate
    }
  } catch { return null }
  return null
}

// Server only. Send dates to the form without disclosing signature evidence.
export function switchWithdrawalBySite(
  contracts: Contract[], companyId: string | null, customerId: string, customerType?: string, recorded?: ReadonlySet<string>,
): WithdrawalBySite {
  const latest = new Map<string, Contract>()
  for (const contract of contracts) {
    const site = contract.customer_site_id ?? contract.site_id
    if (!companyId || companyId !== contract.company_id || customerId !== contract.customer_id ||
      !site || (contract.site_id && site !== contract.site_id) || contract.status !== 'signed') continue
    const previous = latest.get(site)
    if (!previous || Date.parse(contract.signed_at ?? '') > Date.parse(previous.signed_at ?? '')) latest.set(site, contract)
  }
  return Object.fromEntries([...latest].map(([site, contract]) => {
    const deadline = switchWithdrawalDeadline(contract, customerType)
    return [site, { start: previewStart(contract), ...(contract.id && recorded?.has(contract.id) && { earlyStartRecorded: true }), ...(deadline && { lastWithdrawalDay: deadline.lastWithdrawalDay }) }]
  }))
}
