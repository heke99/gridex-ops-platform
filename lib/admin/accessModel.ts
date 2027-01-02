// lib/admin/accessModel.ts
export type PermissionRequirement = {
  anyOf?: string[]
  allOf?: string[]
  /** At least one non-empty group must be satisfied in full. */
  anyOfGroups?: string[][]
}

export type AdminPageKey =
  | 'dashboard'
  | 'customers.list'
  | 'customers.detail'
  | 'customers.intake'
  | 'customers.segments'
  | 'customer.info_requests'
  | 'customer.powers_of_attorney'
  | 'customer.cases'
  | 'support.cases'
  | 'cases.overview'
  | 'contracts.catalog'
  | 'pricing.engine'
  | 'companies.manage'
  | 'company.settings'
  | 'company.actor_status'
  | 'platform.actor_testing'
  | 'platform.go_live'
  | 'platform.svk_import_runs'
  | 'platform.legal_readiness'
  | 'platform.white_labels'
  | 'whitelabel.companies'
  | 'whitelabel.actor_testing'
  | 'whitelabel.go_live'
  | 'platform.security'
  | 'platform.usage'
  | 'platform.analytics'
  | 'platform.work_queue'
  | 'platform.ediel.rules'
  | 'platform.ediel.versions'
  | 'platform.ediel.routes'
  | 'platform.ediel.runtime'
  | 'platform.pricing'
  | 'operations.control_tower'
  | 'operations.sync'
  | 'operations.integrity'
  | 'operations.tasks'
  | 'operations.automation'
  | 'operations.switches'
  | 'operations.ready_to_execute'
  | 'operations.grid_owner_request_detail'
  | 'outbound.queue'
  | 'outbound.unresolved'
  | 'outbound.ready_switches'
  | 'outbound.missing_meter_values'
  | 'outbound.missing_billing_underlays'
  | 'masterdata.network_owners'
  | 'masterdata.electricity_suppliers'
  | 'masterdata.price_area_localities'
  | 'metering.workspace'
  | 'analytics.workspace'
  | 'billing.workspace'
  | 'billing.export_center'
  | 'billing.import'
  | 'partner_exports.workspace'
  | 'integrations.routes'
  | 'ediel.control_tower'
  | 'ediel.workspace'
  | 'ediel.routes'
  | 'users.list'
  | 'users.detail'
  | 'roles.catalog'
  | 'audit.log'

export type RolePermissionProfile = {
  label: string
  description: string
  permissions: string[]
}

/** Registrera en ny kund. customers.register ger bara det: ändra, slå ihop och importera kunder kräver customers.write. */
export const CUSTOMER_REGISTRATION_ACCESS: PermissionRequirement = { anyOf: ['customers.write', 'customers.register'] }

export const ADMIN_PAGE_ACCESS: Record<AdminPageKey, PermissionRequirement> = {
  dashboard: {
    anyOf: [
      'customers.read',
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'partner_exports.read',
      'communication.read',
      'pricing.read',
      'audit.read',
      'users.read',
    ],
  },
  'customers.list': { anyOf: ['customers.read'] },
  'customers.detail': { anyOf: ['customers.read'] },
  'customers.intake': CUSTOMER_REGISTRATION_ACCESS,
  'customers.segments': { anyOf: ['customers.read', 'reports.read'] },
  'customer.info_requests': { anyOf: ['customers.read', 'poa.read', 'metering.read'] },
  'customer.powers_of_attorney': { anyOf: ['poa.read', 'customers.read', 'documents.read'] },
  'customer.cases': { anyOf: ['cases.read', 'customers.read'] },
  'support.cases': { allOf: ['cases.read'] },
  // Sidan Ärenden visar bara de källor som läsaren redan får läsa på deras egna sidor.
  'cases.overview': { anyOf: ['customers.read', 'switching.read', 'metering.read', 'billing_underlay.read', 'poa.read', 'cases.read'] },
  'contracts.catalog': { anyOf: ['contracts.read', 'contracts.write', 'pricing.write'] },
  'pricing.engine': { anyOf: ['pricing.write', 'pricing.publish'] },
  'companies.manage': { anyOf: ['tenants.write'] },
  'company.settings': { anyOf: ['tenants.invite', 'users.read', 'users.write'] },
  'company.actor_status': { anyOf: ['communication.read', 'users.read', 'customers.read', 'billing_underlay.read', 'partner_exports.read'] },
  'platform.actor_testing': { allOf: ['tenants.write'] },
  'platform.go_live': { allOf: ['tenants.write'] },
  'platform.svk_import_runs': { allOf: ['tenants.write'] },
  'platform.legal_readiness': { allOf: ['tenants.write'] },
  'platform.white_labels': { allOf: ['tenants.write'] },
  'whitelabel.companies': { anyOf: ['whitelabel.read'] },
  'whitelabel.actor_testing': { anyOf: ['whitelabel.read'] },
  'whitelabel.go_live': { anyOf: ['whitelabel.read'] },
  'platform.security': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.usage': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.analytics': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.work_queue': { allOf: ['tenants.write'] },
  'platform.ediel.rules': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.ediel.versions': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.ediel.routes': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.ediel.runtime': { allOf: ['tenants.write', 'roles.manage', 'permissions.manage'] },
  'platform.pricing': { allOf: ['tenants.write'] },
  'operations.control_tower': {
    anyOf: [
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'partner_exports.read',
      'communication.read',
      'poa.read',
    ],
  },
  'operations.sync': {
    anyOf: [
      'customers.read',
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'communication.read',
      'poa.read',
      'pricing.read',
    ],
  },
  'operations.integrity': {
    anyOf: [
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'partner_exports.read',
      'poa.read',
    ],
  },
  'operations.tasks': {
    anyOf: ['switching.read', 'metering.read', 'billing_underlay.read', 'poa.read'],
  },
  'operations.automation': {
    anyOf: ['customers.write', 'switching.write', 'metering.write', 'billing_underlay.export', 'cases.write'],
  },
  'operations.switches': { anyOf: ['switching.read'] },
  'operations.ready_to_execute': { anyOf: ['switching.read'] },
  'operations.grid_owner_request_detail': {
    anyOf: ['metering.read', 'billing_underlay.read', 'communication.read', 'switching.read'],
  },
  'outbound.queue': {
    anyOf: [
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'partner_exports.read',
      'communication.read',
    ],
  },
  'outbound.unresolved': {
    anyOf: ['switching.read', 'metering.read', 'billing_underlay.read', 'communication.read'],
  },
  'outbound.ready_switches': { anyOf: ['switching.read'] },
  'outbound.missing_meter_values': { anyOf: ['metering.read'] },
  'outbound.missing_billing_underlays': { anyOf: ['billing_underlay.read'] },
  'masterdata.network_owners': { anyOf: ['masterdata.read'] },
  'masterdata.electricity_suppliers': { anyOf: ['masterdata.read'] },
  'masterdata.price_area_localities': { anyOf: ['masterdata.read'] },
  'metering.workspace': { anyOf: ['metering.read'] },
  'analytics.workspace': { anyOf: ['reports.read', 'metering.read', 'customers.read'] },
  'billing.workspace': { anyOf: ['billing_underlay.read'] },
  'billing.export_center': { anyOf: ['billing_underlay.read', 'billing_underlay.export'] },
  'billing.import': { anyOf: ['billing_underlay.read', 'billing_underlay.export'] },
  'partner_exports.workspace': { anyOf: ['partner_exports.read'] },
  'integrations.routes': {
    anyOf: ['communication.read', 'switching.read', 'metering.read', 'billing_underlay.read'],
  },
  // Platform-only keys (PLATFORM_ONLY_PAGE_KEYS): every page and menu item behind them is Gridex-only.
  'ediel.control_tower': { allOf: ['tenants.write'] },
  'ediel.workspace': { allOf: ['tenants.write'] },
  'ediel.routes': { allOf: ['tenants.write'] },
  'users.list': { allOf: ['tenants.write'] },
  'users.detail': { anyOf: ['users.read'] },
  'roles.catalog': { allOf: ['tenants.write'] },
  'audit.log': { anyOf: ['audit.read'] },
}

export const ROLE_PERMISSION_PROFILES: Record<string, RolePermissionProfile> = {
  super_admin: {
    label: 'Plattformsägare',
    description: 'Full intern åtkomst inklusive accessmodell, användare, pricing, drift och revision.',
    permissions: [
      'contracts.request_signature',
      'users.read',
      'users.write',
      'tenants.read',
      'tenants.write',
      'tenants.invite',
      'whitelabel.read',
      'whitelabel.write',
      'roles.manage',
      'permissions.manage',
      'customers.move_out.register',
      'ediel.energy_sharing.manage',
      'customers.erasure.execute',
      'customers.restriction.execute',
      'customers.read',
      'customers.write',
      'customers.register',
      'contracts.read',
      'contracts.write',
      'contracts.create',
      'contracts.create_version',
      'contracts.edit_draft',
      'contracts.publish',
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'cases.read',
      'cases.write',
      'switching.read',
      'switching.write',
      'metering.read',
      'metering.write',
      'metering_points.read',
      'metering_points.write',
      'sites.read',
      'sites.write',
      'masterdata.read',
      'masterdata.write',
      'billing_underlay.read',
      'billing_underlay.export',
      'billing.settings.manage',
      'partner_exports.read',
      'partner_exports.write',
      'poa.read',
      'poa.write',
      'pricing.read',
      'pricing.write',
      'pricing.publish',
      'integrations.read',
      'integrations.write',
      'reports.read',
      'audit.read',
      'communication.write',
      'ediel.source.review',
      'billing_underlay.write',
    ],
  },
  white_label_platform_admin: {
    label: 'Partnerplattform',
    description: 'Administrerar egna white-label-bolag, användare, aktörstester och produktionsförberedelser utan att se andra plattformar.',
    permissions: [
      'whitelabel.read',
      'whitelabel.write',
      'users.read',
      'users.write',
      'tenants.read',
      'tenants.invite',
      'communication.read',
      'communication.send',
      'audit.read',
      'reports.read',
    ],
  },
  company_admin: {
    label: 'Bolagsansvarig',
    description: 'Administrerar användare och dagliga flöden inom sitt eget elhandelsbolag.',
    permissions: [
      'contracts.request_signature',
      'users.read',
      'users.write',
      'customers.move_out.register',
      'ediel.energy_sharing.manage',
      'customers.erasure.execute',
      'customers.restriction.execute',
      'customers.read',
      'customers.write',
      'customers.register',
      'contracts.read',
      'contracts.write',
      'contracts.create',
      'contracts.create_version',
      'contracts.edit_draft',
      'contracts.publish',
      // pricing.publish kommer från rollens rader i databasen. Här skulle den också ge rätt att dela ut prisgodkännare.
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'cases.read',
      'cases.write',
      'switching.read',
      'switching.write',
      'metering.read',
      'metering.write',
      'metering_points.read',
      'metering_points.write',
      'sites.read',
      'sites.write',
      'masterdata.read',
      'masterdata.write',
      'billing_underlay.read',
      'billing_underlay.export',
      'billing.settings.manage',
      'partner_exports.read',
      'partner_exports.write',
      'poa.read',
      'poa.write',
      'pricing.read',
      'pricing.write',
      'integrations.read',
      'integrations.write',
      'reports.read',
      'audit.read',
      'tenants.invite',
      'communication.write',
      'ediel.source.review',
      'billing_underlay.write',
    ],
  },
  admin: {
    label: 'Administratör',
    description: 'Bred daglig adminåtkomst men utan individuell permission-governance för andra användare.',
    permissions: [
      'users.read',
      'customers.move_out.register',
      'ediel.energy_sharing.manage',
      'customers.erasure.execute',
      'customers.restriction.execute',
      'customers.read',
      'customers.write',
      'customers.register',
      'contracts.read',
      'contracts.write',
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'cases.read',
      'cases.write',
      'switching.read',
      'switching.write',
      'metering.read',
      'metering.write',
      'metering_points.read',
      'metering_points.write',
      'sites.read',
      'sites.write',
      'masterdata.read',
      'masterdata.write',
      'billing_underlay.read',
      'billing_underlay.export',
      'billing.settings.manage',
      'partner_exports.read',
      'partner_exports.write',
      'poa.read',
      'poa.write',
      'pricing.read',
      'pricing.write',
      'integrations.read',
      'integrations.write',
      'reports.read',
      'audit.read',
      'communication.write',
      'ediel.source.review',
      'billing_underlay.write',
    ],
  },
  operations_manager: {
    label: 'Driftchef',
    description: 'Kan driva hela operationskedjan för switch, metering, underlag, partnerexporter och kommunikation.',
    permissions: [
      'customers.read',
      'customers.write',
      'customers.register',
      'customers.move_out.register',
      'ediel.energy_sharing.manage',
      'customers.erasure.execute',
      'customers.restriction.execute',
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'switching.read',
      'switching.write',
      'metering.read',
      'metering.write',
      'metering_points.read',
      'metering_points.write',
      'sites.read',
      'sites.write',
      'masterdata.read',
      'masterdata.write',
      'billing_underlay.read',
      'billing_underlay.export',
      'partner_exports.read',
      'partner_exports.write',
      'poa.read',
      'poa.write',
      'reports.read',
      'audit.read',
      'communication.write',
      'ediel.source.review',
      'billing_underlay.write',
      'contracts.read',
      'contracts.write',
    ],
  },
  operations_agent: {
    label: 'Handläggare drift',
    description: 'Daglig handläggning i operations utan governance för användare, pricing eller roller.',
    permissions: [
      'customers.read',
      'customers.write',
      'customers.register',
      'customers.move_out.register',
      'ediel.energy_sharing.manage',
      'customers.erasure.execute',
      'customers.restriction.execute',
      'documents.read',
      'documents.write',
      'communication.read',
      'switching.read',
      'switching.write',
      'metering.read',
      'metering.write',
      'metering_points.read',
      'metering_points.write',
      'sites.read',
      'sites.write',
      'masterdata.read',
      'masterdata.write',
      'billing_underlay.read',
      'billing_underlay.export',
      'partner_exports.read',
      'partner_exports.write',
      'poa.read',
      'poa.write',
      'reports.read',
    ],
  },
  customer_service_manager: {
    label: 'Kundtjänstchef',
    description: 'Överblick över kundbilden med operativ läsning och begränsad skrivåtkomst i kundnära flöden.',
    permissions: [
      'contracts.request_signature',
      'users.read',
      'customers.read',
      'customers.write',
      'customers.register',
      'customers.restriction.execute',
      'contracts.read',
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'cases.read',
      'cases.write',
      'switching.read',
      'metering.read',
      'metering_points.read',
      'sites.read',
      'masterdata.read',
      'billing_underlay.read',
      'partner_exports.read',
      'poa.read',
      'reports.read',
      'audit.read',
    ],
  },
  customer_service_agent: {
    label: 'Kundtjänst',
    description: 'Registrerar nya kunder med avtal från prislistan och skickar avtalet för underskrift. Läser kundbilden och hanterar ärenden och dokument.',
    permissions: [
      'contracts.request_signature',
      'customers.read',
      'customers.register',
      'contracts.read',
      'documents.read',
      'documents.write',
      'communication.read',
      'cases.read',
      'cases.write',
      'switching.read',
      'metering.read',
      'metering_points.read',
      'sites.read',
      'masterdata.read',
      'billing_underlay.read',
      'poa.read',
      'reports.read',
    ],
  },
  pricing_manager: {
    label: 'Prisansvarig',
    description: 'Kan läsa, ändra och förbereda publicering av prisbilder.',
    permissions: [
      'customers.read',
      'contracts.read',
      'contracts.write',
      'pricing.read',
      'pricing.write',
      'reports.read',
      'audit.read',
    ],
  },
  pricing_approver: {
    label: 'Prisgodkännare',
    description: 'Kan granska och publicera pricing men inte styra övrig drift.',
    permissions: ['contracts.read', 'pricing.read', 'pricing.publish', 'reports.read', 'audit.read'],
  },
  compliance_manager: {
    label: 'Efterlevnad',
    description: 'Läsa hela kontrollspåret för revision och efterlevnad.',
    permissions: [
      'users.read',
      'customers.read',
      'contracts.read',
      'documents.read',
      'communication.read',
      'cases.read',
      'switching.read',
      'metering.read',
      'metering_points.read',
      'sites.read',
      'masterdata.read',
      'billing_underlay.read',
      'partner_exports.read',
      'poa.read',
      'pricing.read',
      'reports.read',
      'audit.read',
    ],
  },
  sales_manager: {
    label: 'Sälj',
    description: 'Kommersiell roll för intag, kundkort och avtal, men inte drift av switch/metering.',
    permissions: [
      'users.read',
      'customers.read',
      'customers.write',
      'customers.register',
      'contracts.read',
      'documents.read',
      'documents.write',
      'communication.read',
      'communication.send',
      'cases.read',
      'cases.write',
      'poa.read',
      'reports.read',
    ],
  },
  partner_manager: {
    label: 'Partneransvarig',
    description: 'Ansvarar för integrations- och exportrelationer med läsning i kund- och driftkontext.',
    permissions: [
      'customers.read',
      'documents.read',
      'communication.read',
      'switching.read',
      'metering.read',
      'sites.read',
      'masterdata.read',
      'billing_underlay.read',
      'partner_exports.read',
      'partner_exports.write',
      'integrations.read',
      'integrations.write',
      'reports.read',
      'audit.read',
    ],
  },
  finance_readonly: {
    label: 'Ekonomi (läsa)',
    description: 'Ekonomi- och controllerläsning utan operativ skrivning.',
    permissions: [
      'customers.read',
      'contracts.read',
      'billing_underlay.read',
      'partner_exports.read',
      'pricing.read',
      'reports.read',
      'audit.read',
    ],
  },
  executive_readonly: {
    label: 'Ledning (läsa)',
    description: 'Ledningsöverblick över kunder, pricing, drift och rapporter utan skrivåtkomst.',
    permissions: [
      'users.read',
      'customers.read',
      'contracts.read',
      'communication.read',
      'switching.read',
      'metering.read',
      'billing_underlay.read',
      'partner_exports.read',
      'pricing.read',
      'reports.read',
      'audit.read',
    ],
  },
  partner_api_user: {
    label: 'Teknisk integration',
    description: 'Teknisk integrationsidentitet. Ska normalt inte använda admin-UI.',
    permissions: ['partner_exports.read'],
  },
}

/**
 * B10/H26: technical identities that use the integration (API keys), never the staff UI.
 * A user whose only roles are these is refused every staff page, menu item and action,
 * although the role profile carries a read permission for its integration.
 */
export const STAFF_UI_EXCLUDED_ROLE_KEYS: readonly string[] = ['partner_api_user']

export function isStaffUiExcludedIdentity(input: { roles?: readonly string[]; isPlatformAdmin?: boolean }): boolean {
  if (input.isPlatformAdmin === true) return false
  const roles = input.roles ?? []
  return roles.length > 0 && roles.every((role) => STAFF_UI_EXCLUDED_ROLE_KEYS.includes(role.trim().toLowerCase()))
}

export function hasPermissionRequirement(
  currentPermissions: string[],
  requirement?: PermissionRequirement
): boolean {
  if (!requirement) return true

  const current = new Set(currentPermissions)
  if (requirement.anyOfGroups && !requirement.anyOfGroups.some(
    group => group.length > 0 && group.every(permission => current.has(permission))
  )) return false
  const allOf = requirement.allOf ?? []
  const anyOf = requirement.anyOf ?? []

  if (allOf.length > 0 && !allOf.every((permission) => current.has(permission))) {
    return false
  }

  if (anyOf.length > 0 && !anyOf.some((permission) => current.has(permission))) {
    return false
  }

  return true
}

export const CUSTOMER_EMAIL_RESEND: PermissionRequirement = {
  allOf: ['customers.write', 'communication.send'],
}

export const CUSTOMER_DETAIL_LAYOUT_READ: PermissionRequirement = {
  anyOf: ['contracts.write', 'contracts.read', 'customers.read'],
}

export const CUSTOMER_DETAIL_PAGE_READ: PermissionRequirement = {
  anyOf: ['customers.read', 'masterdata.read'],
}

export function canOpenCustomerDetail(permissions: string[]): boolean {
  return hasPermissionRequirement(permissions, CUSTOMER_DETAIL_LAYOUT_READ)
    && hasPermissionRequirement(permissions, CUSTOMER_DETAIL_PAGE_READ)
}

/**
 * Page keys without the `platform.` prefix that are Gridex-only all the same. Like `platform.*`
 * keys, requireAdminPageKeyAccess sends every company role away from them, whatever it holds.
 */
const PLATFORM_ONLY_PAGE_KEYS: ReadonlySet<AdminPageKey> = new Set<AdminPageKey>([
  'companies.manage',
  'ediel.control_tower',
  'ediel.routes',
  'ediel.workspace',
  'roles.catalog',
  'users.list',
])

/** Whether only a platform admin may open pages behind this key. */
export function isPlatformOnlyPageKey(pageKey: AdminPageKey): boolean {
  return pageKey.startsWith('platform.') || PLATFORM_ONLY_PAGE_KEYS.has(pageKey)
}

/**
 * The permission requirement of a page key. For a platform-only key (isPlatformOnlyPageKey) the
 * requirement alone does not decide: the guard sends every company role away whatever it holds.
 * A caller that checks hasPermissionRequirement(permissions, getAdminPageRequirement(key)) for a
 * company role must also check isPlatformOnlyPageKey(key), as navigation.ts and hrefAccess.ts do.
 */
export function getAdminPageRequirement(pageKey: AdminPageKey): PermissionRequirement {
  return ADMIN_PAGE_ACCESS[pageKey]
}

export function getRoleProfilePermissions(roleKey: string): string[] {
  return [...(ROLE_PERMISSION_PROFILES[roleKey]?.permissions ?? [])].sort((a, b) =>
    a.localeCompare(b, 'sv')
  )
}
