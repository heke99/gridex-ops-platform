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
// Read from the guard call at the top of each page (file:line as of 2026-12-16). Every role
// matrix below is checked against the real guard functions in pages.test.ts.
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
  '/admin': pageKey('dashboard'), // app/admin/page.tsx:221
  '/admin/agreements/grid-owners': platform, // page.tsx:33
  '/admin/analytics': pageKey('analytics.workspace'), // page.tsx:17
  '/admin/analytics/portfolio': pageKey('analytics.workspace'), // page.tsx:12
  '/admin/audit': pageKey('audit.log'), // page.tsx:63
  '/admin/billing': { kind: 'requirement', via: 'requirePermissionServer', requirement: { allOf: ['billing_underlay.read'] } }, // page.tsx:167
  '/admin/billing/integrations': pageKey('billing.workspace'), // page.tsx:69
  '/admin/billing/settings': { kind: 'requirement', via: 'requireAnyPermissionServer', requirement: { anyOf: ['billing_underlay.read', 'billing.settings.manage'] } }, // page.tsx:29
  '/admin/companies': platform, // page.tsx:150
  '/admin/company-settings': pageKey('company.settings'), // page.tsx:58
  '/admin/contracts': anyOf('contracts.read'), // page.tsx:916
  '/admin/contracts/villkorsandring': pageKey('contracts.catalog'), // page.tsx:14
  '/admin/customer-cases': pageKey('support.cases'), // page.tsx:38
  '/admin/customer-info-requests': pageKey('customer.info_requests'), // page.tsx:248
  '/admin/customer-login': pageKey('company.settings'), // page.tsx:12
  '/admin/customers': pageKey('customers.list'), // page.part-2.tsx:56
  '/admin/customers/intake': anyOf('customers.write', 'masterdata.read'), // page.tsx:44
  '/admin/data-quality': pageKey('operations.integrity'), // page.tsx:150
  '/admin/ediel': platform, // page.tsx:87
  '/admin/ediel/actors': platform, // page.tsx:123
  '/admin/ediel/agt': platform, // page.tsx:173
  '/admin/ediel/ai-list': allOf('communication.read', 'customers.read'), // page.tsx:250
  '/admin/ediel/ai-purpose-sources': allOf('communication.read', 'customers.read', 'contracts.read'), // page.tsx:8
  '/admin/ediel/auto-readiness': platform, // page.tsx:344
  '/admin/ediel/bilateral-prodat-sources': allOf('communication.read', 'contracts.read', 'metering.read'), // page.tsx:7
  '/admin/ediel/business-incidents': allOf('communication.read'), // page.tsx:6
  // B4 + plan-rattning 3.4: communication.write is the right that drift gets after the
  // certificate gap is closed; until then no company role holds it.
  '/admin/ediel/certificate-trust': allOf('communication.write'), // page.tsx:10
  '/admin/ediel/certificate-trust/certificates': allOf('communication.write'), // page.tsx:55
  '/admin/ediel/certificates': platform, // page.tsx:156
  '/admin/ediel/control-tower': platform, // page.tsx:219 (requirePlatformAdminAccess before the page key)
  '/admin/ediel/customer-source-agreements': allOf('communication.read', 'customers.read', 'contracts.read'), // page.tsx:8
  '/admin/ediel/energy-sharing': allOf('ediel.energy_sharing.manage'), // page.tsx:73
  '/admin/ediel/messages': platform, // page.tsx:181
  '/admin/ediel/network-registry-sources': allOf('communication.read', 'customers.read', 'contracts.read'), // page.tsx:9
  '/admin/ediel/ny-elhandlare': platform, // page.tsx:70
  '/admin/ediel/ombud': platform, // page.tsx:28
  '/admin/ediel/process-watches': anyOf('communication.read'), // page.tsx:12
  '/admin/ediel/regulated-supply': allOf('communication.read', 'contracts.read', 'metering.read'), // page.tsx:113-114
  '/admin/ediel/requested-changes': allOf('communication.read', 'customers.read'), // page.tsx:7
  '/admin/ediel/route-readiness': platform, // page.tsx:287
  '/admin/ediel/routes': platform, // page.tsx:129
  '/admin/ediel/rule-log': anyOf('communication.read'), // page.tsx:13
  '/admin/ediel/settings': platform, // page.tsx:201
  '/admin/ediel/system-tests': platform, // page.tsx:1129
  '/admin/ediel/test-center': platform, // page.tsx:92
  '/admin/ediel/test-center/invoice-test': platform, // page.tsx:61
  '/admin/ediel/transport-exception-alarms': allOf('communication.write'), // page.tsx:16
  '/admin/ediel/unresolved': platform, // page.tsx:22
  '/admin/events': pageKey('operations.tasks'), // page.tsx:141
  '/admin/facility-requests': pageKey('operations.tasks'), // page.tsx:275
  '/admin/gdpr': anyOf('customers.erasure.execute', 'customers.restriction.execute'), // page.tsx:50
  '/admin/inbound-mail': platform, // page.tsx:177
  '/admin/inbound-mail/diagnostics': platform, // page.tsx:16
  '/admin/integrations/routes': platform, // page.tsx:23
  '/admin/mail-review': platform, // page.tsx:9
  '/admin/manual-mailboxes': platform, // page.tsx:64
  '/admin/manual-requests': platform, // page.tsx:95
  '/admin/messages': pageKey('operations.tasks'), // page.tsx:121
  '/admin/metering': { kind: 'requirement', via: 'requirePermissionServer', requirement: { allOf: ['metering.read'] } }, // page.tsx:34
  '/admin/network-owners': platform, // page.tsx:112
  '/admin/operations/lagkrav': pageKey('operations.tasks'), // page.tsx:29
  '/admin/operations/switches': pageKey('operations.switches'), // page.tsx:165
  '/admin/outbound': pageKey('outbound.queue'), // page.tsx:161
  '/admin/outbound/unresolved': pageKey('outbound.unresolved'), // page.tsx:21
  '/admin/partner-exports': pageKey('partner_exports.workspace'), // page.tsx:36
  '/admin/platform/analytics': platform, // page.tsx:28
  '/admin/platform/api-clients': platform, // page.tsx:237
  '/admin/platform/data-cleanup': platform, // page.tsx:29
  '/admin/platform/ediel/messages': platform, // page.tsx:107
  '/admin/platform/ediel/rules': platform, // page.tsx:21
  '/admin/platform/ediel/runtime': platform, // page.tsx:121
  '/admin/platform/go-live': platform, // page.tsx:11
  '/admin/platform/legal-readiness': pageKey('platform.legal_readiness'), // page.tsx:21
  '/admin/platform/security': platform, // page.tsx:23
  '/admin/platform/svk-import-runs': pageKey('platform.svk_import_runs'), // page.tsx:33
  '/admin/platform/usage': platform, // page.tsx:55
  '/admin/platform/white-labels': platform, // page.tsx:32
  '/admin/powers-of-attorney': pageKey('customer.powers_of_attorney'), // page.tsx:20
  '/admin/pricing': platform, // page.tsx:27
  '/admin/pricing/market-sources': pageKey('pricing.engine'), // page.tsx:28
  // Also requires the database super-admin check (page.tsx:45); PA passes it by definition.
  '/admin/pricing/portfolio-settlements': platform, // page.tsx:37
  '/admin/roles': platform, // page.tsx:50
  // No role profile holds admin.dashboard.read, so only the platform-admin bypass opens it.
  '/admin/system-health': anyOf('admin.dashboard.read'), // page.tsx:126
  '/admin/system/auth-diagnostics': platform, // page.tsx:45
  '/admin/system/tenant-integrity': platform, // page.tsx:53
  '/admin/users': platform, // page.tsx:63
  '/admin/webhooks/deliveries': anyOf('integrations.read', 'integrations.write'), // page.tsx:25
  '/admin/website-applications': anyOf('customers.read', 'customers.write', 'billing_underlay.read'), // page.tsx:944
  '/admin/whitelabel/actor-testing': anyOf('whitelabel.read'), // page.tsx:9
  '/admin/whitelabel/companies': anyOf('whitelabel.read'), // page.tsx:9
  '/admin/whitelabel/go-live': anyOf('whitelabel.read'), // page.tsx:9
  '/admin/whitelabel/portfolio': anyOf('whitelabel.read'), // page.tsx:44
  '/admin/work-queue': pageKey('operations.tasks'), // page.tsx:324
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
  // B10: partner_api_user (TI) is to be shut out of the staff UI entirely.
  'dashboard': row('x x x x x x x x x x x x x x x x'),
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
  // B14: drift (DC, DH) will read contracts.
  'contracts.catalog': row('x x . . x x x . x x x x x . . x'),
  // B1/B13: publishing with four eyes; the market-sources page gets its own narrow path.
  'pricing.engine': row('x x . . . . . . x x . . . . . x'),
  'companies.manage': row('. . . . . . . . . . . . . . . x'),
  'company.settings': row('x x . . x . x . . . x . x x . x'),
  // B10: TI.
  'company.actor_status': row('x x x x x x x x x . x x x x x x'),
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
  // B10: TI.
  'operations.control_tower': row('x x x x x x x x . . x x x x x x'),
  'operations.sync': row('x x x x x x x x x x x x x x . x'),
  // B10: TI.
  'operations.integrity': row('x x x x x x x x . . x x x . x x'),
  'operations.tasks': row('x x x x x x x x . . x x x . . x'),
  'operations.automation': row('x x x x x x x . . . . . . . . x'),
  // B18: sales (SÄ) will see switches.
  'operations.switches': row('x x x x x x . x . . x . x . . x'),
  'operations.ready_to_execute': row('x x x x x x . x . . x . x . . x'),
  'operations.grid_owner_request_detail': row('x x x x x x x x . . x x x x . x'),
  // B10: TI.
  'outbound.queue': row('x x x x x x x x . . x x x x x x'),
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
  // B10: TI. B18: partner manager keeps exports.
  'partner_exports.workspace': row('x x x x x . . x . . x x x . x x'),
  // B4: technical routing pages close for company roles.
  'integrations.routes': row('x x x x x x x x . . x x x x . x'),
  // B4 + B10. The page /admin/ediel/control-tower is already platform-only; the key is not.
  'ediel.control_tower': row('x x x x x x x x x . x x x x x x'),
  // B4. Every page using this key is already platform-only.
  'ediel.workspace': row('x x x x x x x x . . x . x x . x'),
  // B4. Every page using this key is already platform-only.
  'ediel.routes': row('x x x x x x x x . . x x x x . x'),
  'users.list': row('x x . . x . x . . . x . x x . x'),
  'users.detail': row('x x . . x . x . . . x . x x . x'),
  'roles.catalog': row('x x . . x . x . . . x . x x . x'),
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
  '/admin': row('x x x x x x x x x x x x x x x x'), // B10: TI
  '/admin/agreements/grid-owners': row('. . . . . . . . . . . . . . . x'),
  '/admin/analytics': row('x x x x x x x x x x x x x x . x'),
  '/admin/analytics/portfolio': row('x x x x x x x x x x x x x x . x'),
  '/admin/audit': row('x x x . x . . x x x x x x x . x'),
  '/admin/billing': row('x x x x x x . x . . x x x . . x'),
  '/admin/billing/integrations': row('x x x x x x . x . . x x x . . x'),
  '/admin/billing/settings': row('x x x x x x . x . . x x x . . x'),
  '/admin/companies': row('. . . . . . . . . . . . . . . x'),
  '/admin/company-settings': row('x x . . x . x . . . x . x x . x'),
  '/admin/contracts': row('x x . . x x x . x x x x x . . x'), // B14: DC, DH read contracts
  '/admin/contracts/villkorsandring': row('x x . . x x x . x x x x x . . x'),
  '/admin/customer-cases': row('x x . . x x x . . . x . . . . x'), // B14: DC, DH answer cases
  '/admin/customer-info-requests': row('x x x x x x x x x . x x x . . x'),
  '/admin/customer-login': row('x x . . x . x . . . x . x x . x'),
  '/admin/customers': row('x x x x x x x x x . x x x . . x'),
  '/admin/customers/intake': row('x x x x x x x x . . x . . . . x'),
  '/admin/data-quality': row('x x x x x x x x . . x x x . x x'), // B10: TI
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
  '/admin/ediel/certificates': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/control-tower': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/customer-source-agreements': row('x x . . x x x . . . x . x . . x'), // B4
  '/admin/ediel/energy-sharing': row('x x x x . . . . . . . . . . . x'),
  '/admin/ediel/messages': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/network-registry-sources': row('x x . . x x x . . . x . x . . x'), // B4
  '/admin/ediel/ny-elhandlare': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/ombud': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/process-watches': row('x x x x x x x x . . x . x x . x'), // B4
  '/admin/ediel/regulated-supply': row('x x . . x x . . . . x . x . . x'), // B4
  '/admin/ediel/requested-changes': row('x x x x x x x x . . x . x . . x'), // B4
  '/admin/ediel/route-readiness': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/routes': row('. . . . . . . . . . . . . . . x'),
  '/admin/ediel/rule-log': row('x x x x x x x x . . x . x x . x'), // B4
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
  '/admin/outbound': row('x x x x x x x x . . x x x x x x'), // B10: TI
  '/admin/outbound/unresolved': row('x x x x x x x x . . x x x x . x'),
  '/admin/partner-exports': row('x x x x x . . x . . x x x . x x'), // B10: TI. B18: PN in the menu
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
  'dashboard': row('x x x x x x x x x x x x x x x x'), // B10: TI
  'work_queue': row('x x x x x x x x . . x x x . . x'),
  'lagkrav': row('x x x x x x x x . . x x x . . x'),
  'events': row('x x x x x x x x . . x x x . . x'),
  'customer_portfolio': row('x x x x x x x x x x x x x x . x'),
  'customers.list': row('x x x x x x x x x . x x x . . x'),
  'powers_of_attorney': row('x x x x x x x x x . x x x . . x'),
  'customer_applications': row('x x x x x x x x x . x x x . . x'),
  'customers.intake': row('x x x x x . x . . . . . . . . x'),
  'info_requests': row('x x x x x x x x x . x x x . . x'),
  'facility_requests': row('x x x x x x x x . . x x x . . x'),
  'customer_cases': row('x x . . x x x . . . x . . . . x'), // B14: DC, DH
  'messages': row('x x x x x x x x . . x x x . . x'),
  'gdpr_erasure': row('x x x x x . . . . . . . . . . x'),
  'billing': row('x x x x x x . x . . x x x . . x'),
  'billing_integrations': row('x x x x x x . x . . x x x . . x'),
  'billing_settings': row('x x x x x x . x . . x x x . . x'),
  'switches': row('x x x x x x . x . . x . x . . x'), // B18: SÄ
  'metering': row('x x x x x x . x . . x . x . . x'),
  'analytics': row('x x x x x x x x x x x x x x . x'),
  'outbound': row('x x x x x x x x . . x x x x x x'), // B10: TI
  'data_quality': row('x x x x x x x x . . x x x . x x'), // B10: TI
  'energy_sharing': row('x x x x . . . . . . . . . . . x'),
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
 * Company-menu items that no company role can see. All three require communication.write (or
 * are platformOnly), which no company role profile holds. Only super_admin in the company view
 * sees them. Plan 3.4/B14: the certificate pages close to Gridex before drift gets the right.
 */
export const MENU_ITEMS_NO_COMPANY_ROLE_SEES: Readonly<Record<string, string>> = {
  transport_exception_alarms: 'requiredPermissions communication.write; no company role holds it (plan 3.4/B14)',
  certificate_trust: 'requiredPermissions communication.write; no company role holds it (plan 3.4/B14)',
  certificate_crl_sources: 'platformOnly in the company menu, and communication.write',
}

/**
 * Menu items whose own requirement (canAccessAdminNavigationItem) admits a different set of roles
 * than the page guard behind the href. `menuOnly`: the menu would show it but the page denies.
 * `pageOnly`: the page lets the role in but the menu hides it. Keyed `<view>:<item key>`.
 */
export type RequirementMismatch = { menuOnly: readonly RoleKey[]; pageOnly: readonly RoleKey[]; reason: string }

export const MENU_PAGE_REQUIREMENT_MISMATCHES: Readonly<Record<string, RequirementMismatch>> = {
  'company_view:customers.intake': {
    menuOnly: [],
    pageOnly: ['customer_service_agent', 'partner_manager', 'compliance_manager'],
    reason: 'Menu uses page key customers.intake (customers.write); the page guards anyOf customers.write, masterdata.read and does not use its page key.',
  },
  'platform_view:customers.intake': {
    menuOnly: [],
    pageOnly: ['customer_service_agent', 'partner_manager', 'compliance_manager'],
    reason: 'Same item in the platform menu; only platform admins see that menu, so latent.',
  },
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
 * Platform-menu items marked platformOnly whose page key / requiredPermissions alone would admit
 * company roles that the page sends away. Hidden today only by the platformOnly flag; the page
 * key in ADMIN_PAGE_ACCESS does not describe the page (B4 closes the Ediel ones for good).
 */
export const PLATFORM_ONLY_FLAG_MASKS_PAGE_KEY: readonly string[] = [
  'users.roles', // users.list
  'portfolio', // pricing.engine
  'pricing', // pricing.engine
  'ediel.control_tower', // ediel.control_tower
  'ediel.messages.global', // ediel.workspace
  'ediel.messages', // ediel.workspace
  'ediel.workspace', // ediel.workspace
  'ediel.unresolved', // ediel.control_tower
  'ediel.requested_change_sources', // communication.read (page also needs customers.read)
  'ediel.regulated_supply_sources', // communication.read (page needs contracts.read, metering.read)
  'ediel.bilateral_customer_sources', // communication.read (page needs customers.read, contracts.read)
  'ediel.network_registry_sources', // anyOf instead of the page's allOf
  'ediel.ai_list', // anyOf instead of the page's allOf
  'communication_routes', // ediel.routes
  'ediel.actors', // ediel.routes
  'network_owners', // ediel.routes
  'ediel.route_readiness', // ediel.routes
  'ediel.auto_readiness', // ediel.routes
  'ediel.certificates', // ediel.routes
  'ediel_settings', // ediel.routes
  'roles', // roles.catalog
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

/**
 * H203 links — menu hrefs that canOpenAdminHref does not know. For an unknown path it returns true
 * for every role ("left to the page"), although the page sends some roles away. A link drawn with
 * canOpenAdminHref to any of these pages is therefore shown to roles that get redirected.
 */
export const HREF_UNMAPPED_PAGE_DENIES: readonly string[] = [
  '/admin/agreements/grid-owners',
  '/admin/analytics',
  '/admin/analytics/portfolio',
  '/admin/audit',
  '/admin/company-settings',
  '/admin/customer-cases',
  '/admin/customer-info-requests',
  '/admin/customer-login',
  '/admin/data-quality',
  '/admin/ediel',
  '/admin/ediel/actors',
  '/admin/ediel/agt',
  '/admin/ediel/ai-list',
  '/admin/ediel/auto-readiness',
  '/admin/ediel/bilateral-prodat-sources',
  '/admin/ediel/business-incidents',
  '/admin/ediel/certificate-trust',
  '/admin/ediel/certificate-trust/certificates',
  '/admin/ediel/certificates',
  '/admin/ediel/control-tower',
  '/admin/ediel/customer-source-agreements',
  '/admin/ediel/energy-sharing',
  '/admin/ediel/network-registry-sources',
  '/admin/ediel/ny-elhandlare',
  '/admin/ediel/ombud',
  '/admin/ediel/regulated-supply',
  '/admin/ediel/requested-changes',
  '/admin/ediel/routes',
  '/admin/ediel/rule-log',
  '/admin/ediel/settings',
  '/admin/ediel/system-tests',
  '/admin/ediel/test-center',
  '/admin/ediel/test-center/invoice-test',
  '/admin/ediel/transport-exception-alarms',
  '/admin/ediel/unresolved',
  '/admin/events',
  '/admin/facility-requests',
  '/admin/gdpr',
  '/admin/inbound-mail',
  '/admin/inbound-mail/diagnostics',
  '/admin/integrations/routes',
  '/admin/mail-review',
  '/admin/manual-mailboxes',
  '/admin/manual-requests',
  '/admin/messages',
  '/admin/metering',
  '/admin/network-owners',
  '/admin/operations/lagkrav',
  '/admin/partner-exports',
  '/admin/platform/analytics',
  '/admin/platform/api-clients',
  '/admin/platform/data-cleanup',
  '/admin/platform/ediel/messages',
  '/admin/platform/ediel/rules',
  '/admin/platform/ediel/runtime',
  '/admin/platform/go-live',
  '/admin/platform/legal-readiness',
  '/admin/platform/security',
  '/admin/platform/svk-import-runs',
  '/admin/platform/usage',
  '/admin/platform/white-labels',
  '/admin/powers-of-attorney',
  '/admin/pricing',
  '/admin/pricing/market-sources',
  '/admin/pricing/portfolio-settlements',
  '/admin/roles',
  '/admin/system-health',
  '/admin/system/auth-diagnostics',
  '/admin/system/tenant-integrity',
  '/admin/webhooks/deliveries',
  '/admin/website-applications',
  '/admin/whitelabel/actor-testing',
  '/admin/whitelabel/companies',
  '/admin/whitelabel/go-live',
  '/admin/whitelabel/portfolio',
  '/admin/work-queue',
]

/**
 * Menu hrefs that canOpenAdminHref maps correctly, but not once a "#fragment" is appended: the
 * prefix match only accepts "/" or "?" after the prefix. "/admin/billing#x" becomes an unknown
 * path that every role may open; "/admin/outbound/unresolved#x" falls back to the
 * "/admin/outbound" mapping (outbound.queue), which also admits partner_api_user.
 */
export const HREF_FRAGMENT_CHANGES_ANSWER: readonly string[] = [
  '/admin/billing',
  '/admin/companies',
  '/admin/contracts',
  '/admin/customers',
  '/admin/customers/intake',
  '/admin/ediel/ai-purpose-sources',
  '/admin/ediel/messages',
  '/admin/ediel/process-watches',
  '/admin/ediel/route-readiness',
  '/admin/operations/switches',
  '/admin/outbound',
  '/admin/outbound/unresolved',
  '/admin/users',
]
