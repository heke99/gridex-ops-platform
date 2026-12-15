import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'

const shared = 'and(company_id.is.null,is_shared_platform_mailbox.eq.true)'

export function productionMailboxFilter(companyId: string): string {
  return `${postgrestEq('company_id', companyId)},${shared}`
}

export function productionMailboxOwner(companyId: string, row: Record<string, unknown>) {
  if (!companyId || row.environment !== 'production' || row.is_active !== true) return null
  if (row.company_id === companyId) return 'company_specific_mailbox'
  if (row.company_id === null && row.is_shared_platform_mailbox === true) return 'shared_platform_mailbox'
  return null
}

/** Availability only. A route still requires a unique address and a matching ID. */
export function productionTransportMode(companyId: string, rows: readonly Record<string, unknown>[]) {
  let owned = false
  for (const row of rows) {
    const owner = productionMailboxOwner(companyId, row)
    if (owner === 'shared_platform_mailbox') return owner
    if (owner === 'company_specific_mailbox') owned = true
  }
  return owned ? 'company_specific_mailbox' : 'missing'
}
