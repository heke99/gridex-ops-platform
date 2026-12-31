// Role contract (plan items H200–H203, quality/customer-intake-ui-20261215/huvudplan.md del O).
//
// This file is the facit for the role-contract tests. It records, for each of the 16 staff
// roles, what the admin UI lets that role open TODAY. It was derived from the code on
// 2026-12-16 (lib/admin/accessModel.ts, lib/admin/navigation.ts, lib/admin/hrefAccess.ts,
// lib/admin/guards.ts and the guard call in each app/admin/**/page.tsx), not from the plan.
//
// Rules for editing:
// - Every role or page change edits this file in the same PR, so the diff shows exactly
//   which role gained or lost which page.
// - Where a planned decision (B1–B20 in plan-rattning.md) will change a row, the row
//   carries a `B<n>` comment. Do not apply the decision here before the code changes.
// - Known discrepancies between menu, page guard and link helper are listed explicitly
//   in the exception tables at the bottom, each with a reason. They are findings, not
//   intended behaviour.
import type { AdminPageKey, PermissionRequirement } from '@/lib/admin/accessModel'

/** Column order follows rollmatris.md. */
export const ROLE_COLUMNS = [
  ['BA', 'company_admin'],
  ['AD', 'admin'],
  ['DC', 'operations_manager'],
  ['DH', 'operations_agent'],
  ['KC', 'customer_service_manager'],
  ['KT', 'customer_service_agent'],
  ['SÄ', 'sales_manager'],
  ['PN', 'partner_manager'],
  ['PR', 'pricing_manager'],
  ['PG', 'pricing_approver'],
  ['EF', 'compliance_manager'],
  ['EK', 'finance_readonly'],
  ['LE', 'executive_readonly'],
  ['WL', 'white_label_platform_admin'],
  ['TI', 'partner_api_user'],
  ['PA', 'super_admin'],
] as const

export type RoleKey = (typeof ROLE_COLUMNS)[number][1]

export const ROLE_KEYS: readonly RoleKey[] = ROLE_COLUMNS.map(([, role]) => role)

/**
 * Roles that run with the database's platform-admin flag (`is_platform_admin`). The contract
 * models super_admin as the global platform role (PA in rollmatris.md). A super_admin row that
 * is scoped to one company is not a platform admin (F-7) and is not modelled here.
 */
export const PLATFORM_ADMIN_ROLES: readonly RoleKey[] = ['super_admin']

export function isPlatformAdminRole(role: RoleKey): boolean {
  return PLATFORM_ADMIN_ROLES.includes(role)
}

export type AccessRow = Readonly<Record<RoleKey, boolean>>

/**
 * Pages that sidan Ärenden (/admin/arenden) replaced in both menus. They still open by address and
 * from the links on that page, so their guards and role rows below are proved like the menu pages.
 */
export const PAGES_REACHED_FROM_CASES = [
  '/admin/customer-cases', '/admin/customer-info-requests', '/admin/facility-requests', '/admin/work-queue',
] as const

/**
 * One row of the matrix, in ROLE_COLUMNS order:
 *   BA AD DC DH KC KT SÄ PN PR PG EF EK LE WL TI PA
 * `x` = allowed, `.` = denied.
 */
export function row(cells: string): AccessRow {
  const parts = cells.trim().split(/\s+/)
  if (parts.length !== ROLE_COLUMNS.length || parts.some((cell) => cell !== 'x' && cell !== '.')) {
    throw new Error(`Role contract row must have ${ROLE_COLUMNS.length} cells of "x" or ".": "${cells}"`)
  }
  return Object.fromEntries(ROLE_COLUMNS.map(([, role], index) => [role, parts[index] === 'x'])) as AccessRow
}

export function rolesIn(access: AccessRow): RoleKey[] {
  return ROLE_KEYS.filter((role) => access[role])
}

// ---------------------------------------------------------------------------------------------
// Page guards: how each page reached from the admin menu decides access today.
// Read from the guard call at the top of each page. pageSources.test.ts runs every page and checks its first guard call against this table; the role matrices below are checked against the real guard functions in pages.test.ts.
// ---------------------------------------------------------------------------------------------

export type PageGuard =
  /** `requireAdminPageKeyAccess(pageKey)`; `platform.*` keys go to requirePlatformAdminAccess. */
  | { kind: 'pageKey'; pageKey: AdminPageKey }
  /** A direct permission guard. Platform admins always pass. */
  | {
    kind: 'requirement'
    via: 'requireAdminPageAccess' | 'requirePermissionServer' | 'requireAnyPermissionServer'
    requirement: PermissionRequirement
  }
  /** `requirePlatformAdminAccess()`: every company role is sent away. */
  | { kind: 'platform' }
  /** Outside the admin guard: the /retention area has its own login and the database decides. */
  | { kind: 'database' }

const pageKey = (key: AdminPageKey): PageGuard => ({ kind: 'pageKey', pageKey: key })
const platform: PageGuard = { kind: 'platform' }
const database: PageGuard = { kind: 'database' }
const anyOf = (...permissions: string[]): PageGuard => ({ kind: 'requirement', via: 'requireAdminPageAccess', requirement: { anyOf: permissions } })
const allOf = (...permissions: string[]): PageGuard => ({ kind: 'requirement', via: 'requireAdminPageAccess', requirement: { allOf: permissions } })

export const PAGE_GUARDS: Readonly<Record<string, PageGuard>> = {
  '/admin': pageKey('dashboard'),
  '/admin/agreements/grid-owners': platform,
  '/admin/analytics': pageKey('analytics.workspace'),
  '/admin/analytics/portfolio': pageKey('analytics.workspace'),
  '/admin/arenden': pageKey('cases.overview'),
  '/admin/audit': pageKey('audit.log'),
  '/admin/billing': { kind: 'requirement', via: 'requirePermissionServer', requirement: { allOf: ['billing_underlay.read'] } },
  '/admin/billing/integrations': pageKey('billing.workspace'),
  '/admin/billing/production': { kind: 'requirement', via: 'requireAnyPermissionServer', requirement: { anyOf: ['billing_underlay.read', 'billing.settings.manage'] } },
  '/admin/billing/settings': { kind: 'requirement', via: 'requireAnyPermissionServer', requirement: { anyOf: ['billing_underlay.read', 'billing.settings.manage'] } },
  '/admin/companies': platform,
  '/admin/company-settings': pageKey('company.settings'),
  '/admin/contracts': anyOf('contracts.read'),
  '/admin/contracts/villkorsandring': pageKey('contracts.catalog'),
  '/admin/customer-cases': pageKey('support.cases'),
  '/admin/customer-info-requests': pageKey('customer.info_requests'),
  '/admin/customer-login': pageKey('company.settings'),
  '/admin/customers': pageKey('customers.list'),
  '/admin/customers/intake': pageKey('customers.intake'),
  // No role holds the key. It is given to named people one at a time (EMH 26B s. 33).
  '/admin/customers/protected': allOf('customers.protected_identity.manage'),
  '/admin/data-quality': pageKey('operations.integrity'),
  '/admin/ediel': platform,
  '/admin/ediel/actors': platform,
  '/admin/ediel/agt': platform,
  '/admin/ediel/ai-list': allOf('communication.read', 'customers.read'),
  '/admin/ediel/ai-purpose-sources': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/auto-readiness': platform,
  '/admin/ediel/bilateral-prodat-sources': allOf('communication.read', 'contracts.read', 'metering.read'),
  '/admin/ediel/business-incidents': allOf('communication.read'),
  // B4 + plan-rattning 3.4: communication.write is the right that drift gets after the
  // certificate gap is closed; until then no company role holds it.
  '/admin/ediel/certificate-trust': allOf('communication.write'),
  '/admin/ediel/certificate-trust/certificates': allOf('communication.write'),
  '/admin/ediel/certificate-trust/platform': platform,
  '/admin/ediel/certificates': platform,
  '/admin/ediel/control-tower': platform, // requirePlatformAdminAccess before the page key
  '/admin/ediel/customer-source-agreements': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/e66-peak-reviews': allOf('metering.read'),
  '/admin/ediel/energy-sharing': allOf('ediel.energy_sharing.manage'),
  '/admin/ediel/last-resort': allOf('switching.read', 'metering.read', 'customers.read'),
  '/admin/ediel/messages': platform,
  // NY.42. First guard for the shell only. SQL authorizes each operation independently of the role.
  '/admin/ediel/metering-archive': allOf(),
  '/admin/ediel/metering-retention': allOf('metering.read'),
  '/admin/ediel/network-registry-sources': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/ny-elhandlare': platform,
  '/admin/ediel/ombud': platform,
  '/admin/ediel/process-watches': anyOf('communication.read'),
  '/admin/ediel/regulated-supply': allOf('communication.read', 'contracts.read', 'metering.read'),
  '/admin/ediel/requested-changes': allOf('communication.read', 'customers.read'),
  '/admin/ediel/route-readiness': platform,
  '/admin/ediel/routes': platform,
  '/admin/ediel/producer-mandates': allOf('metering.write'),
  '/admin/ediel/rule-log': anyOf('communication.read'),
  '/admin/ediel/rule-reviews': allOf('metering.write'),
  '/admin/ediel/settings': platform,
  '/admin/ediel/system-tests': platform,
  '/admin/ediel/test-center': platform,
  '/admin/ediel/test-center/invoice-test': platform,
  '/admin/ediel/transport-exception-alarms': allOf('communication.write'),
  '/admin/ediel/unresolved': platform,
  '/admin/events': pageKey('operations.tasks'),
  '/admin/facility-requests': pageKey('operations.tasks'),
  '/admin/gdpr': anyOf('customers.erasure.execute', 'customers.restriction.execute'),
  '/admin/inbound-mail': platform,
  '/admin/inbound-mail/diagnostics': platform,
  '/admin/integrations/routes': platform,
  '/admin/mail-review': platform,
  '/admin/manual-mailboxes': platform,
  '/admin/manual-requests': platform,
  '/admin/messages': pageKey('operations.tasks'),
  '/admin/metering': { kind: 'requirement', via: 'requirePermissionServer', requirement: { allOf: ['metering.read'] } },
  '/admin/network-owners': platform,
  '/admin/operations/lagkrav': pageKey('operations.tasks'),
  '/admin/operations/switches': pageKey('operations.switches'),
  '/admin/outbound': pageKey('outbound.queue'),
  '/admin/outbound/unresolved': pageKey('outbound.unresolved'),
  '/admin/partner-exports': pageKey('partner_exports.workspace'),
  '/admin/platform/analytics': platform,
  '/admin/platform/api-clients': platform,
  '/admin/platform/data-cleanup': platform,
  '/admin/platform/ediel/messages': platform,
  '/admin/platform/ediel/rules': platform,
  '/admin/platform/ediel/runtime': platform,
  '/admin/platform/go-live': platform,
  '/admin/platform/legal-readiness': pageKey('platform.legal_readiness'),
  '/admin/platform/security': platform,
  '/admin/platform/svk-import-runs': pageKey('platform.svk_import_runs'),
  '/admin/platform/usage': platform,
  '/admin/platform/white-labels': platform,
  '/admin/powers-of-attorney': pageKey('customer.powers_of_attorney'),
  '/admin/pricing': platform,
  '/admin/pricing/market-sources': pageKey('pricing.engine'),
  // Also requires the database super-admin check in the page; PA passes it by definition.
  '/admin/pricing/portfolio-settlements': platform,
  '/admin/roles': platform,
  // No role profile holds admin.dashboard.read, so only the platform-admin bypass opens it.
  '/admin/system-health': anyOf('admin.dashboard.read'),
  '/admin/system/auth-diagnostics': platform,
  '/admin/system/tenant-integrity': platform,
  '/admin/users': platform,
  '/admin/webhooks/deliveries': anyOf('integrations.read', 'integrations.write'),
  '/admin/website-applications': anyOf('customers.read', 'customers.write', 'billing_underlay.read'),
  '/admin/whitelabel/actor-testing': anyOf('whitelabel.read'),
  '/admin/whitelabel/companies': anyOf('whitelabel.read'),
  '/admin/whitelabel/go-live': anyOf('whitelabel.read'),
  '/admin/whitelabel/portfolio': anyOf('whitelabel.read'),
  '/admin/work-queue': pageKey('operations.tasks'),
  '/retention/customer-records': database,
  '/retention/finance-copies': database,
  '/retention/message-content': database,
  '/retention/process-journals': database,
}

// ---------------------------------------------------------------------------------------------
// H201 — page keys. Whether each role profile satisfies getAdminPageRequirement(pageKey), and
// therefore what requireAdminPageKeyAccess(pageKey) does for that role. `platform.*` keys are
// additionally forced to platform admins by the guard; today that changes nothing, because only
// super_admin holds tenants.write.
//
//                                                 BA AD DC DH KC KT SÄ PN PR PG EF EK LE WL TI PA
// ---------------------------------------------------------------------------------------------

export const PAGE_KEY_ACCESS: Readonly<Record<AdminPageKey, AccessRow>> = {
  // B10/H26: partner_api_user (TI) is shut out of the staff UI entirely: every page sends it to /no-access.
  'dashboard': row('x x x x x x x x x x x x x x . x'),
  'customers.list': row('x x x x x x x x x . x x x . . x'),
  // B16 changes the invoice tab inside the customer card, not who opens the card.
  'customers.detail': row('x x x x x x x x x . x x x . . x'),
  'customers.intake': row('x x x x x . x . . . . . . . . x'),
  'customers.segments': row('x x x x x x x x x x x x x x . x'),
  'customer.info_requests': row('x x x x x x x x x . x x x . . x'),
  'customer.powers_of_attorney': row('x x x x x x x x x . x x x . . x'),
  'customer.cases': row('x x x x x x x x x . x x x . . x'),
  // B14: drift (DC, DH) will answer customers in support cases.
  'support.cases': row('x x . . x x x . . . x . . . . x'),
  'cases.overview': row('x x x x x x x x x . x x x . . x'),
  // B14: drift (DC, DH) will read contracts.
  'contracts.catalog': row('x x . . x x x . x x x x x . . x'),
  // B1/B13: publishing with four eyes; the market-sources page gets its own narrow path.
  'pricing.engine': row('x x . . . . . . x x . . . . . x'),
  // H39: platform-only key; only the platformOnly menu item "Alla bolag" uses it.
  'companies.manage': row('. . . . . . . . . . . . . . . x'),
  'company.settings': row('x x . . x . x . . . x . x x . x'),
  // B10: TI shut out (H26).
  'company.actor_status': row('x x x x x x x x x . x x x x . x'),
  'platform.actor_testing': row('. . . . . . . . . . . . . . . x'),
  'platform.go_live': row('. . . . . . . . . . . . . . . x'),
  'platform.svk_import_runs': row('. . . . . . . . . . . . . . . x'),
  'platform.legal_readiness': row('. . . . . . . . . . . . . . . x'),
  'platform.white_labels': row('. . . . . . . . . . . . . . . x'),
  'whitelabel.companies': row('. . . . . . . . . . . . . x . x'),
  'whitelabel.actor_testing': row('. . . . . . . . . . . . . x . x'),
  'whitelabel.go_live': row('. . . . . . . . . . . . . x . x'),
  'platform.security': row('. . . . . . . . . . . . . . . x'),
  'platform.usage': row('. . . . . . . . . . . . . . . x'),
  'platform.analytics': row('. . . . . . . . . . . . . . . x'),
  'platform.work_queue': row('. . . . . . . . . . . . . . . x'),
  'platform.ediel.rules': row('. . . . . . . . . . . . . . . x'),
  'platform.ediel.versions': row('. . . . . . . . . . . . . . . x'),
  'platform.ediel.routes': row('. . . . . . . . . . . . . . . x'),
  'platform.ediel.runtime': row('. . . . . . . . . . . . . . . x'),
  // H39: the Gridex-only pricing items (Prismotor, Portfölj) no longer rest on pricing.engine.
  'platform.pricing': row('. . . . . . . . . . . . . . . x'),
  // B10: TI shut out (H26).
  'operations.control_tower': row('x x x x x x x x . . x x x x . x'),
  'operations.sync': row('x x x x x x x x x x x x x x . x'),
  // B10: TI shut out (H26).
  'operations.integrity': row('x x x x x x x x . . x x x . . x'),
  'operations.tasks': row('x x x x x x x x . . x x x . . x'),
  'operations.automation': row('x x x x x x x . . . . . . . . x'),
  // B18: sales (SÄ) will see switches.
  'operations.switches': row('x x x x x x . x . . x . x . . x'),
  'operations.ready_to_execute': row('x x x x x x . x . . x . x . . x'),
  'operations.grid_owner_request_detail': row('x x x x x x x x . . x x x x . x'),
  // B10: TI shut out (H26).
  'outbound.queue': row('x x x x x x x x . . x x x x . x'),
  'outbound.unresolved': row('x x x x x x x x . . x x x x . x'),
  'outbound.ready_switches': row('x x x x x x . x . . x . x . . x'),
  // B2/B14: drift runs this queue and gets the right to prepare messages.
  'outbound.missing_meter_values': row('x x x x x x . x . . x . x . . x'),
  // B2: drift runs this queue; finance reads and exports.
  'outbound.missing_billing_underlays': row('x x x x x x . x . . x x x . . x'),
  'masterdata.network_owners': row('x x x x x x . x . . x . . . . x'),
  'masterdata.electricity_suppliers': row('x x x x x x . x . . x . . . . x'),
  'masterdata.price_area_localities': row('x x x x x x . x . . x . . . . x'),
  'metering.workspace': row('x x x x x x . x . . x . x . . x'),
  'analytics.workspace': row('x x x x x x x x x x x x x x . x'),
  // B18: sales gets no invoices (already denied today).
  'billing.workspace': row('x x x x x x . x . . x x x . . x'),
  'billing.export_center': row('x x x x x x . x . . x x x . . x'),
  'billing.import': row('x x x x x x . x . . x x x . . x'),
  // B10: TI shut out (H26). B18: partner manager keeps exports.
  'partner_exports.workspace': row('x x x x x . . x . . x x x . . x'),
  // B4: technical routing pages close for company roles.
  'integrations.routes': row('x x x x x x x x . . x x x x . x'),
  // H39: platform-only key (PLATFORM_ONLY_PAGE_KEYS), like its page.
  'ediel.control_tower': row('. . . . . . . . . . . . . . . x'),
  // H39: platform-only keys (PLATFORM_ONLY_PAGE_KEYS); every page behind them is platform-only.
  'ediel.workspace': row('. . . . . . . . . . . . . . . x'),
  'ediel.routes': row('. . . . . . . . . . . . . . . x'),
  'users.list': row('. . . . . . . . . . . . . . . x'),
  // Not used by any menu item or page.
  'users.detail': row('x x . . x . x . . . x . x x . x'),
  'roles.catalog': row('. . . . . . . . . . . . . . . x'),
  // B17: driftchefen (DC) sees the audit log, the agent (DH) does not — already so.
  'audit.log': row('x x x . x . . x x x x x x x . x'),
}

// ---------------------------------------------------------------------------------------------
// H201 — page paths. What the guard of each page reached from the menu does for each role.
// Retention pages (/retention/*) are decided by the database and are not in this matrix.
//
//                                                         BA AD DC DH KC KT SÄ PN PR PG EF EK LE WL TI PA
// ---------------------------------------------------------------------------------------------

export const PAGE_PATH_ACCESS: Readonly<Record<string, AccessRow>> = {
  '/admin': row('x x x x x x x x x x x x x x . x'), // B10: TI shut out (H26)
  '/admin/agreements/grid-owners': row('. . . . . . . . . . . . . . . x'),
  '/admin/analytics': row('x x x x x x x x x x x x x x . x'),
  '/admin/analytics/portfolio': row('x x x x x x x x x x x x x x . x'),
  '/admin/arenden': row('x x x x x x x x x . x x x . . x'),
  '/admin/audit': row('x x x . x . . x x x x x x x . x'),
  '/admin/billing': row('x x x x x x . x . . x x x . . x'),
  '/admin/billing/integrations': row('x x x x x x . x . . x x x . . x'),
  '/admin/billing/production': row('x x x x x x . x . . x x x . . x'),
  '/admin/billing/settings': row('x x x x x x . x . . x x x . . x'),
  '/admin/companies': row('. . . . . . . . . . . . . . . x'),
  '/admin/company-settings': row('x x . . x . x . . . x . x x . x'),
  '/admin/contracts': row('x x . . x x x . x x x x x . . x'), // B14: DC, DH read contracts
  '/admin/contracts/villkorsandring': row('x x . . x x x . x x x x x . . x'),
  '/admin/customer-cases': row('x x . . x x x . . . x . . . . x'), // B14: DC, DH answer cases
  '/admin/customer-info-requests': row('x x x x x x x x x . x x x . . x'),
  '/admin/customer-login': row('x x . . x . x . . . x . x x . x'),
  '/admin/customers': row('x x x x x x x x x . x x x . . x'),
  // H38: the page uses its page key customers.intake (customers.write); KT, PN and EF lack it.
  '/admin/customers/intake': row('x x x x x . x . . . . . . . . x'),
  '/admin/customers/protected': row('. . . . . . . . . . . . . . . x'),
  '/admin/data-quality': row('x x x x x x x x . . x x x . . x'), // B10: TI shut out (H26)
  '/admin/ediel': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/actors': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/agt': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/ai-list': row('x x x x x x x x . . x . x . . x'), // B4
  '/admin/ediel/ai-purpose-sources': row('x x . . x x x . . . x . x . . x'), // B4
  '/admin/ediel/auto-readiness': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/bilateral-prodat-sources': row('x x . . x x . . . . x . x . . x'), // B4
  '/admin/ediel/business-incidents': row('x x x x x x x x . . x . x x . x'), // B4
  // Plan 3.4 / B14: these close to Gridex before drift gets communication.write.
  '/admin/ediel/certificate-trust': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/certificate-trust/certificates': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/certificate-trust/platform': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/certificates': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/control-tower': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/customer-source-agreements': row('x x . . x x x . . . x . x . . x'), // B4
  '/admin/ediel/e66-peak-reviews': row('x x x x x x . x . . x . x . . x'),
  '/admin/ediel/energy-sharing': row('x x x x . . . . . . . . . . . x'),
  '/admin/ediel/last-resort': row('x x x x x x . x . . x . x . . x'),
  '/admin/ediel/messages': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/metering-archive': row('x x x x x x x x x x x x x x . x'),
  '/admin/ediel/metering-retention': row('x x x x x x . x . . x . x . . x'),
  '/admin/ediel/network-registry-sources': row('x x . . x x x . . . x . x . . x'), // B4
  '/admin/ediel/ny-elhandlare': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/ombud': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/process-watches': row('x x x x x x x x . . x . x x . x'), // B4
  '/admin/ediel/regulated-supply': row('x x . . x x . . . . x . x . . x'), // B4
  '/admin/ediel/requested-changes': row('x x x x x x x x . . x . x . . x'), // B4
  '/admin/ediel/route-readiness': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/routes': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/producer-mandates': row('x x x x . . . . . . . . . . . x'),
  '/admin/ediel/rule-log': row('x x x x x x x x . . x . x x . x'), // B4
  '/admin/ediel/rule-reviews': row('x x x x . . . . . . . . . . . x'),
  '/admin/ediel/settings': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/system-tests': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/test-center': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/test-center/invoice-test': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/transport-exception-alarms': row('. . . . . . . . . . . . . . . x'), // plan 3.4 / B14
  '/admin/ediel/unresolved': row('. . . . . . . . . . . . . . . x'),
  '/admin/events': row('x x x x x x x x . . x x x . . x'),
  '/admin/facility-requests': row('x x x x x x x x . . x x x . . x'),
  '/admin/gdpr': row('x x x x x . . . . . . . . . . x'), // B17: DC approves erasure
  '/admin/inbound-mail': row('. . . . . . . . . . . . . . . x'),
  '/admin/inbound-mail/diagnostics': row('. . . . . . . . . . . . . . . x'),
  '/admin/integrations/routes': row('. . . . . . . . . . . . . . . x'),
  '/admin/mail-review': row('. . . . . . . . . . . . . . . x'),
  '/admin/manual-mailboxes': row('. . . . . . . . . . . . . . . x'),
  '/admin/manual-requests': row('. . . . . . . . . . . . . . . x'),
  '/admin/messages': row('x x x x x x x x . . x x x . . x'),
  '/admin/metering': row('x x x x x x . x . . x . x . . x'),
  '/admin/network-owners': row('. . . . . . . . . . . . . . . x'),
  '/admin/operations/lagkrav': row('x x x x x x x x . . x x x . . x'),
  '/admin/operations/switches': row('x x x x x x . x . . x . x . . x'), // B18: SÄ sees switches
  '/admin/outbound': row('x x x x x x x x . . x x x x . x'), // B10: TI shut out (H26)
  '/admin/outbound/unresolved': row('x x x x x x x x . . x x x x . x'),
  '/admin/partner-exports': row('x x x x x . . x . . x x x . . x'), // B10: TI shut out (H26). B18: PN in the menu
  '/admin/platform/analytics': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/api-clients': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/data-cleanup': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/ediel/messages': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/ediel/rules': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/ediel/runtime': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/go-live': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/legal-readiness': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/security': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/svk-import-runs': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/usage': row('. . . . . . . . . . . . . . . x'),
  '/admin/platform/white-labels': row('. . . . . . . . . . . . . . . x'),
  '/admin/powers-of-attorney': row('x x x x x x x x x . x x x . . x'),
  '/admin/pricing': row('. . . . . . . . . . . . . . . x'),
  '/admin/pricing/market-sources': row('x x . . . . . . x x . . . . . x'), // B1/B13
  '/admin/pricing/portfolio-settlements': row('. . . . . . . . . . . . . . . x'),
  '/admin/roles': row('. . . . . . . . . . . . . . . x'),
  '/admin/system-health': row('. . . . . . . . . . . . . . . x'),
  '/admin/system/auth-diagnostics': row('. . . . . . . . . . . . . . . x'),
  '/admin/system/tenant-integrity': row('. . . . . . . . . . . . . . . x'),
  '/admin/users': row('. . . . . . . . . . . . . . . x'),
  '/admin/webhooks/deliveries': row('x x . . . . . x . . . . . . . x'), // B18: PN
  '/admin/website-applications': row('x x x x x x x x x . x x x . . x'),
  '/admin/whitelabel/actor-testing': row('. . . . . . . . . . . . . x . x'),
  '/admin/whitelabel/companies': row('. . . . . . . . . . . . . x . x'),
  '/admin/whitelabel/go-live': row('. . . . . . . . . . . . . x . x'),
  '/admin/whitelabel/portfolio': row('. . . . . . . . . . . . . x . x'),
  '/admin/work-queue': row('x x x x x x x x . . x x x . . x'),
}

// ---------------------------------------------------------------------------------------------
// H203 — the company menu. Which items of the company view each role sees. Company roles always
// get the company view; the PA column is super_admin switched to the company view. In the
// platform view super_admin sees every item (asserted in navigation.test.ts).
//
//                                            BA AD DC DH KC KT SÄ PN PR PG EF EK LE WL TI PA
// ---------------------------------------------------------------------------------------------

export const COMPANY_MENU_ACCESS: Readonly<Record<string, AccessRow>> = {
  'dashboard': row('x x x x x x x x x x x x x x . x'), // B10: TI shut out (H26)
  'lagkrav': row('x x x x x x x x . . x x x . . x'),
  'events': row('x x x x x x x x . . x x x . . x'),
  'customer_portfolio': row('x x x x x x x x x x x x x x . x'),
  'customers.list': row('x x x x x x x x x . x x x . . x'),
  'powers_of_attorney': row('x x x x x x x x x . x x x . . x'),
  'customer_applications': row('x x x x x x x x x . x x x . . x'),
  'customers.intake': row('x x x x x . x . . . . . . . . x'),
  'customers.protected': row('. . . . . . . . . . . . . . . x'),
  'cases': row('x x x x x x x x x . x x x . . x'),
  'messages': row('x x x x x x x x . . x x x . . x'),
  'gdpr_erasure': row('x x x x x . . . . . . . . . . x'),
  'billing': row('x x x x x x . x . . x x x . . x'),
  'billing_integrations': row('x x x x x x . x . . x x x . . x'),
  'billing_production': row('x x x x x x . x . . x x x . . x'),
  'billing_settings': row('x x x x x x . x . . x x x . . x'),
  'switches': row('x x x x x x . x . . x . x . . x'), // B18: SÄ
  'metering': row('x x x x x x . x . . x . x . . x'),
  'e66_peak_reviews': row('x x x x x x . x . . x . x . . x'),
  'metering_archive': row('x x x x x x x x x x x x x x . x'),
  'metering_retention': row('x x x x x x . x . . x . x . . x'),
  'analytics': row('x x x x x x x x x x x x x x . x'),
  'outbound': row('x x x x x x x x . . x x x x . x'), // B10: TI shut out (H26)
  'data_quality': row('x x x x x x x x . . x x x . . x'), // B10: TI shut out (H26)
  'energy_sharing': row('x x x x . . . . . . . . . . . x'),
  'rule_reviews': row('x x x x . . . . . . . . . . . x'),
  'producer_mandates': row('x x x x . . . . . . . . . . . x'),
  'last_resort': row('x x x x x x . x . . x . x . . x'),
  // See MENU_ITEMS_NO_COMPANY_ROLE_SEES.
  'transport_exception_alarms': row('. . . . . . . . . . . . . . . x'),
  'certificate_trust': row('. . . . . . . . . . . . . . . x'),
  'certificate_crl_sources': row('. . . . . . . . . . . . . . . x'),
  'contracts': row('x x . . x x x . x x x x x . . x'), // B14: DC, DH
  'market_sources': row('x x . . . . . . x x . . . . . x'), // B1/B13
  'company_settings': row('x x . . x . x . . . x . x x . x'),
  'customer_login': row('x x . . x . x . . . x . x x . x'),
  'audit': row('x x x . x . . x x x x x x x . x'),
  // requiredRoles white_label_platform_admin: super_admin does not hold that role.
  'whitelabel.portfolio': row('. . . . . . . . . . . . . x . .'),
  'whitelabel.companies': row('. . . . . . . . . . . . . x . .'),
  'whitelabel.go_live': row('. . . . . . . . . . . . . x . .'),
  'whitelabel.actor_testing': row('. . . . . . . . . . . . . x . .'),
}

// ---------------------------------------------------------------------------------------------
// Known exceptions (findings). Each entry is a discrepancy that exists today. The tests require
// each list to be exact: fixing a discrepancy fails the test until the entry is removed here.
// ---------------------------------------------------------------------------------------------

/**
 * Company-menu items that no company role can see. Three require communication.write (or
 * are platformOnly), which no company role profile holds; the fourth is a personal permission. Only super_admin in the company view
 * sees them. Plan 3.4/B14: the certificate pages close to Gridex before drift gets the right.
 */
export const MENU_ITEMS_NO_COMPANY_ROLE_SEES: Readonly<Record<string, string>> = {
  transport_exception_alarms: 'requiredPermissions communication.write; no company role holds it (plan 3.4/B14)',
  certificate_trust: 'requiredPermissions communication.write; no company role holds it (plan 3.4/B14)',
  certificate_crl_sources: 'platformOnly in the company menu, and communication.write',
  'customers.protected': 'requiredPermissions customers.protected_identity.manage; given to named people, never to a role (R19)',
}

/**
 * Menu items whose own requirement (canAccessAdminNavigationItem) admits a different set of roles
 * than the page guard behind the href. `menuOnly`: the menu would show it but the page denies.
 * `pageOnly`: the page lets the role in but the menu hides it. Keyed `<view>:<item key>`.
 */
export type RequirementMismatch = { menuOnly: readonly RoleKey[]; pageOnly: readonly RoleKey[]; reason: string }

export const MENU_PAGE_REQUIREMENT_MISMATCHES: Readonly<Record<string, RequirementMismatch>> = {
  'platform_view:ediel.ai_purpose_sources': {
    menuOnly: ['operations_manager', 'operations_agent', 'partner_manager', 'white_label_platform_admin'],
    pageOnly: [],
    reason: 'Menu requires communication.read; the page requires allOf communication.read, customers.read, contracts.read. Platform menu only, so latent.',
  },
  'platform_view:ediel.bilateral_prodat_sources': {
    menuOnly: ['operations_manager', 'operations_agent', 'sales_manager', 'partner_manager', 'white_label_platform_admin'],
    pageOnly: [],
    reason: 'Menu requires communication.read; the page requires allOf communication.read, contracts.read, metering.read. Platform menu only, so latent.',
  },
}

/**
 * Menu items marked platformOnly whose page still lets company roles in (every company role in
 * that page's PAGE_PATH_ACCESS row). They open by URL or in-page link but never appear in the
 * company menu (rollmatris.md "○"). B4 closes the Ediel source pages to Gridex; B18 puts the
 * webhook log in the partner manager's menu.
 */
export const PLATFORM_ONLY_MENU_PAGE_OPEN_TO_COMPANY_ROLES: Readonly<Record<string, string>> = {
  'ediel.ai_list': 'B4',
  'ediel.bilateral_customer_sources': 'B4',
  'ediel.business_incidents': 'B4',
  'ediel.network_registry_sources': 'B4',
  'ediel.process_watches': 'B4',
  'ediel.regulated_supply_sources': 'B4',
  'ediel.requested_change_sources': 'B4',
  'ediel.rule_log': 'B4',
  webhook_deliveries: 'B18: partner manager is to get webhook deliveries in the menu',
}

/**
 * Platform-menu items marked platformOnly whose requiredPermissions alone would admit company
 * roles that the page sends away. Hidden today only by the platformOnly flag. Left for later (H39):
 * their pages are in app/admin/ediel/** and themselves admit company roles; B4 closes them.
 */
export const PLATFORM_ONLY_FLAG_MASKS_PAGE_KEY: readonly string[] = [
  'ediel.requested_change_sources', // communication.read (page also needs customers.read)
  'ediel.regulated_supply_sources', // communication.read (page needs contracts.read, metering.read)
  'ediel.bilateral_customer_sources', // communication.read (page needs customers.read, contracts.read)
  'ediel.network_registry_sources', // anyOf instead of the page's allOf
  'ediel.ai_list', // anyOf instead of the page's allOf
]

/**
 * H39 (F025): Gridex-only menu items whose page key used to admit company roles, hidden only by
 * the platformOnly flag. Their page key now requires platform admin, so a company role holding
 * every permission is denied by the key, the link helper and the page alike. Item key → page key.
 */
export const PLATFORM_MENU_ITEMS_ON_PLATFORM_KEYS: Readonly<Record<string, AdminPageKey>> = {
  'users.roles': 'users.list',
  portfolio: 'platform.pricing',
  pricing: 'platform.pricing',
  'ediel.control_tower': 'ediel.control_tower',
  'ediel.messages.global': 'ediel.workspace',
  'ediel.messages': 'ediel.workspace',
  'ediel.workspace': 'ediel.workspace',
  'ediel.unresolved': 'ediel.control_tower',
  communication_routes: 'ediel.routes',
  'ediel.actors': 'ediel.routes',
  network_owners: 'ediel.routes',
  'ediel.route_readiness': 'ediel.routes',
  'ediel.auto_readiness': 'ediel.routes',
  'ediel.certificates': 'ediel.routes',
  'ediel.platform_recipient_certificates': 'ediel.routes',
  ediel_settings: 'ediel.routes',
  roles: 'roles.catalog',
}

/** Page keys that send every company role away: the `platform.*` keys and these. */
export const PLATFORM_ONLY_PAGE_KEYS_WITHOUT_PREFIX: readonly AdminPageKey[] = [
  'companies.manage',
  'ediel.control_tower',
  'ediel.routes',
  'ediel.workspace',
  'roles.catalog',
  'users.list',
]

/**
 * Visible menu items the role cannot be shown to open from the admin guard: the /retention pages
 * have their own login and the database decides (rollmatris.md "db").
 */
export const MENU_VISIBLE_DATABASE_DECIDES: Readonly<Record<string, string>> = {
  'ediel.customer_record_retention': '/retention/customer-records',
  'ediel.message_content_retention': '/retention/message-content',
  'ediel.process_journal_retention': '/retention/process-journals',
  'ediel.finance_copy_retention': '/retention/finance-copies',
}

// These links open from an existing admin page. They are outside the menu
// covered by PAGE_GUARDS, whose exact match to the two menus is mandatory.
export const EDIEL_DETAIL_PATH_ACCESS: Readonly<Record<string, AccessRow>> = {
  '/admin/ediel/actors/review': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/certificate-trust/platform/recipients': row('. . . . . . . . . . . . . . . x'),
}
