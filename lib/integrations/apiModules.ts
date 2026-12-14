import { INTEGRATION_API_PERMISSION_GROUPS, type ApiPermissionGroup } from './apiClientScopes'

/**
 * API modules group the permission groups into the integration surfaces a
 * tenant can switch on. The core platform (OPS, billing, Ediel, the hosted
 * portal and scheduled jobs) calls lib/** directly and never depends on a
 * module: a tenant with no API module still works from OPS.
 */
export type ApiModule = {
  moduleKey: string
  label: string
  description: string
  groupKeys: readonly string[]
  recommendedDefault: boolean
}

export const API_MODULES: readonly ApiModule[] = [
  {
    moduleKey: 'website',
    label: 'Webbplats',
    description: 'Avtal, prisberäkning, spotpris, el- och nätområde, juridik, kundansökningar och bytesstatus för hemsidan.',
    groupKeys: ['integration_context', 'website_contracts', 'website_energy_area', 'website_market_prices', 'website_quotes', 'website_legal', 'website_applications', 'website_switch_status'],
    recommendedDefault: true,
  },
  {
    moduleKey: 'customer_portal',
    label: 'Mina sidor',
    description: 'Kundens egna uppgifter, dokument, notiser, förbrukning, anläggningar och fullmakter.',
    groupKeys: ['customer_portal', 'documents_notifications', 'facility_power_of_attorney'],
    recommendedDefault: true,
  },
  {
    moduleKey: 'events',
    label: 'Händelser och webhooks',
    description: 'Ta emot kundhändelser och läsa händelseflödet.',
    groupKeys: ['customer_events'],
    recommendedDefault: true,
  },
  {
    moduleKey: 'customer_support',
    label: 'Kundsupport',
    description: 'Supportärenden från Mina sidor eller egen kundtjänst.',
    groupKeys: ['customer_support'],
    recommendedDefault: false,
  },
  {
    moduleKey: 'staff',
    label: 'Personal (Staff)',
    description: 'Personalkonton, kundarbete och ärenden från tenantens egen backend.',
    groupKeys: ['staff_users', 'staff_customers', 'staff_cases'],
    recommendedDefault: false,
  },
  {
    moduleKey: 'partner',
    label: 'Partner-API',
    description: 'Partner som skapar kunder, anläggningar, fullmakter och avtal och läser dem med egna partnerbehörigheter.',
    groupKeys: ['partner_api'],
    recommendedDefault: false,
  },
  {
    moduleKey: 'diagnostics',
    label: 'Diagnostik och API-kanal',
    description: 'Kontraktsdiagnostik och API-kanalens kontrollvägar.',
    groupKeys: ['api_contracts', 'api_contract_diagnostics', 'website_contract_diagnostics'],
    recommendedDefault: false,
  },
]

/** The module a permission group belongs to. Every group belongs to exactly one module. */
export function moduleForPermissionGroup(groupKey: string): ApiModule | null {
  return API_MODULES.find((module) => module.groupKeys.includes(groupKey)) ?? null
}

/** Integration permission groups in module order, for checkbox lists grouped by module. */
export function integrationPermissionGroupsByModule(): Array<{ module: ApiModule; groups: ApiPermissionGroup[] }> {
  return API_MODULES
    .map((module) => ({
      module,
      groups: INTEGRATION_API_PERMISSION_GROUPS.filter((group) => module.groupKeys.includes(group.groupKey)),
    }))
    .filter((entry) => entry.groups.length > 0)
}
