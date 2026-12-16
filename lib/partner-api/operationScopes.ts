import type { IntegrationScopeRequirement } from '@/lib/integrations/apiAuth'
import { PARTNER_READ_SCOPES } from './readScopes'

/**
 * Scopes each published Partner operation requests, keyed by `METHOD path` as
 * in the Partner OpenAPI document. The developer portal shows these values; a
 * test runs every operation through the route and compares the request.
 */
export const PARTNER_OPERATION_SCOPES = {
  'GET /location': { anyOf: ['website_energy_area.resolve', 'customer_sites.read', 'partner_sites.write', 'partner_contracts.write'] },
  'GET /price/current': { anyOf: ['website_market_prices.read', 'customer_contracts.read', 'partner_contracts.write'] },
  'POST /price': { anyOf: ['website_quotes.write', 'customer_contracts.read', 'partner_contracts.write'] },
  'POST /contract': ['partner_contracts.write'],
  'POST /customer': ['partner_customers.write'],
  'POST /customer/{customer_id}/site': ['partner_sites.write'],
  'GET /customer/{customer_id}/site/{site_id}/powerofattorney': [PARTNER_READ_SCOPES.powerOfAttorney],
  'POST /customer/{customer_id}/site/{site_id}/powerofattorney': ['partner_power_of_attorney.write'],
  'GET /contract/{contract_id}/state': [PARTNER_READ_SCOPES.contracts],
  'GET /customer/{customer_id}': [PARTNER_READ_SCOPES.customers],
  'GET /customer/{customer_id}/site/{site_id}': [PARTNER_READ_SCOPES.sites],
  'GET /customer/{customer_id}/site/{site_id}/invoice': [PARTNER_READ_SCOPES.invoices],
  'GET /invoice/{invoice_id}': [PARTNER_READ_SCOPES.invoices],
  'GET /invoice/{invoice_id}/pdf': [PARTNER_READ_SCOPES.invoices],
  'GET /customer/{customer_id}/site/{site_id}/measurement': [PARTNER_READ_SCOPES.metering],
  'POST /webhook/subscription': ['partner_webhooks.manage'],
} as const satisfies Record<string, IntegrationScopeRequirement>

/** Human-readable scope requirement: all listed scopes, or any one of the alternatives. */
export function partnerOperationScopeLabel(operation: string): string {
  const requirement = (PARTNER_OPERATION_SCOPES as Record<string, IntegrationScopeRequirement>)[operation]
  if (!requirement) return ''
  if (Array.isArray(requirement)) return requirement.join(' AND ')
  const { allOf = [], anyOf = [] } = requirement as { allOf?: readonly string[]; anyOf?: readonly string[] }
  return [allOf.join(' AND '), anyOf.join(' OR ')].filter(Boolean).join(' AND ')
}
