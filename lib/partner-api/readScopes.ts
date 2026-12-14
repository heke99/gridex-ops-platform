/**
 * Partner read scopes. Partner reads look up any customer of the credential's
 * company by public reference, without a linked portal user or customer
 * assertion, so they must not be reachable with customer portal scopes.
 */
export const PARTNER_READ_SCOPES = {
  customers: 'partner_customers.read',
  sites: 'partner_sites.read',
  contracts: 'partner_contracts.read',
  powerOfAttorney: 'partner_power_of_attorney.read',
  invoices: 'partner_invoices.read',
  metering: 'partner_metering.read',
} as const

export const PARTNER_READ_SCOPE_LIST = Object.values(PARTNER_READ_SCOPES)
