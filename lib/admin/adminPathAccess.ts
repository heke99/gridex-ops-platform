import {
  CUSTOMER_DETAIL_LAYOUT_READ,
  EDIEL_TRUST_ADMIN_REQUIREMENT,
  type AdminPageKey,
  type PermissionRequirement,
} from '@/lib/admin/accessModel'

/**
 * How the page behind an admin path decides access. Each entry mirrors the first guard call of
 * `app/admin/<path>/page.tsx` (or the loader it delegates to). Platform admins pass these guards,
 * but two pages check more afterwards and redirect a platform admin too:
 * /admin/billing/full-credit-reviews (without billing_adjustment.full_credit_decide) and
 * /admin/pricing/portfolio-settlements (when the superadmin RPC says no). canOpenAdminHref still
 * shows platform admins those links; that is fail-safe, the link just ends in a redirect.
 */
export type AdminPathAccess =
  /** `requireAdminPageKeyAccess(pageKey)`; platform-only keys send every company role away. */
  | { kind: 'pageKey'; pageKey: AdminPageKey }
  /** A direct permission guard; with several requirements, every one must hold (layout + page). */
  | { kind: 'requirement'; requirements: readonly PermissionRequirement[] }
  /** `requirePlatformAdminAccess()`, or a guard followed by a redirect of every company role. */
  | { kind: 'platform' }
  /** The customer card: layout guard plus page guard, see canOpenCustomerDetail. */
  | { kind: 'customerCard' }
  /** Retention pages: the database decides, the link helper does not judge them. */
  | { kind: 'database' }
  /** The page only redirects; the target page decides. */
  | { kind: 'redirect'; to: string }

const key = (pageKey: AdminPageKey): AdminPathAccess => ({ kind: 'pageKey', pageKey })
const anyOf = (...permissions: string[]): AdminPathAccess => ({ kind: 'requirement', requirements: [{ anyOf: permissions }] })
const allOf = (...permissions: string[]): AdminPathAccess => ({ kind: 'requirement', requirements: [{ allOf: permissions }] })
const platform: AdminPathAccess = { kind: 'platform' }
const database: AdminPathAccess = { kind: 'database' }
const customerCard: AdminPathAccess = { kind: 'customerCard' }
const redirectTo = (to: string): AdminPathAccess => ({ kind: 'redirect', to })

/**
 * Every page under app/admin. A `[param]` segment matches any one path segment. A static segment
 * wins over a dynamic one (`/admin/customers/intake` is not a customer card).
 */
export const ADMIN_PATH_ACCESS: Readonly<Record<string, AdminPathAccess>> = {
  '/admin': key('dashboard'),
  '/admin/agreements/grid-owners': platform,
  '/admin/analytics': key('analytics.workspace'),
  '/admin/analytics/deviations': key('analytics.workspace'),
  '/admin/analytics/forecast': key('analytics.workspace'),
  '/admin/analytics/portfolio': key('analytics.workspace'),
  '/admin/analytics/activity': key('analytics.workspace'),
  '/admin/analytics/reports': key('analytics.workspace'),
  '/admin/audit': key('audit.log'),

  '/admin/billing': allOf('billing_underlay.read'),
  '/admin/billing/ai-parser': key('billing.import'),
  '/admin/billing/export-center': redirectTo('/admin/billing'),
  '/admin/billing/full-credit-reviews': allOf('billing_adjustment.full_credit_decide'),
  '/admin/billing/import': key('billing.import'),
  '/admin/billing/integrations': key('billing.workspace'),
  '/admin/billing/invoices/[id]': allOf('billing_underlay.read'),
  '/admin/billing/partner-invoices': redirectTo('/admin/billing'),
  '/admin/billing/quality': key('billing.workspace'),
  '/admin/billing/invoice-information': anyOf('billing_underlay.read', 'billing.settings.manage'),
  '/admin/billing/settings': anyOf('billing_underlay.read', 'billing.settings.manage'),
  '/admin/billing/underlays': key('billing.workspace'),
  '/admin/billing/underlays/[id]': key('billing.workspace'),

  '/admin/companies': platform,
  '/admin/companies/[id]': platform,
  '/admin/companies/[id]/users': platform,
  '/admin/companies/[id]/villkor': platform,
  // requireAdminPageAccess, then every company role is redirected to /admin.
  '/admin/company-actor-status': platform,
  '/admin/company-settings': key('company.settings'),
  '/admin/company-settings/avsandare-och-f-skatt': key('company.settings'),
  // The company's payment methods: read with the page key, change with tenants.invite or users.write.
  '/admin/company-settings/betalsatt': key('company.settings'),
  // Contract templates (avtalsmallar): everyone with the company settings reads; the page and
  // the database let only the company's active owner edit and publish.
  '/admin/company-settings/avtalsmallar': key('company.settings'),
  '/admin/company-settings/avtalsmallar/[product]/[kind]': key('company.settings'),
  '/admin/contracts': anyOf('contracts.read'),
  '/admin/contracts/forlangningar/priser': key('contracts.catalog'),
  '/admin/contracts/villkorsandring': key('contracts.catalog'),
  '/admin/contracts/forlangningar': key('contracts.catalog'),
  '/admin/controltower': key('operations.control_tower'),
  '/admin/customer-applications': redirectTo('/admin/website-applications'),
  '/admin/customer-cases': key('support.cases'),
  '/admin/customer-cases/[caseId]': key('support.cases'),
  '/admin/customer-info-requests': key('customer.info_requests'),
  '/admin/customer-login': key('company.settings'),

  '/admin/customers': key('customers.list'),
  '/admin/customers/[id]': customerCard,
  // The customer layout guard also applies to every page below the card.
  '/admin/customers/[id]/contracts/[contractId]/facility-values': {
    kind: 'requirement',
    requirements: [CUSTOMER_DETAIL_LAYOUT_READ, { anyOf: ['contracts.write', 'contracts.read'] }],
  },
  '/admin/customers/[id]/contracts/[contractId]/signature': {
    kind: 'requirement',
    requirements: [CUSTOMER_DETAIL_LAYOUT_READ, { anyOf: ['contracts.write', 'contracts.read'] }],
  },
  '/admin/customers/[id]/fullmaktslank': {
    kind: 'requirement',
    requirements: [CUSTOMER_DETAIL_LAYOUT_READ, { allOf: ['poa.write', 'customers.read'] }],
  },
  '/admin/customers/duplicates': key('customers.list'),
  '/admin/customers/match-reviews': key('customers.list'),
  '/admin/customers/imports': anyOf('customers.write', 'customers.read', 'masterdata.read'),
  '/admin/customers/intake': key('customers.intake'),
  '/admin/customers/protected': allOf('customers.protected_identity.manage'),
  '/admin/customers/segments': key('customers.segments'),
  '/admin/customers/tenant-test': platform,
  '/admin/data-quality': key('operations.integrity'),

  '/admin/ediel': platform,
  '/admin/ediel/actors': platform,
  '/admin/ediel/agt': platform,
  '/admin/ediel/agt/[testCaseCode]': platform,
  '/admin/ediel/ai-list': allOf('communication.read', 'customers.read'),
  '/admin/ediel/ai-purpose-sources': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/anvisningar': platform,
  '/admin/ediel/auto-readiness': platform,
  '/admin/ediel/automation': platform,
  '/admin/ediel/bilateral-prodat-sources': allOf('communication.read', 'contracts.read', 'metering.read'),
  '/admin/ediel/brp-bortfall': allOf('communication.read'),
  '/admin/ediel/business-incidents': allOf('communication.read'),
  '/admin/ediel/certificate-trust': allOf(...EDIEL_TRUST_ADMIN_REQUIREMENT.allOf),
  '/admin/ediel/certificate-trust/certificates': allOf(...EDIEL_TRUST_ADMIN_REQUIREMENT.allOf),
  '/admin/ediel/certificates': platform,
  '/admin/ediel/certification': platform,
  '/admin/ediel/contract-originals': allOf('communication.read', 'customers.read', 'contracts.read'),
  // requirePlatformAdminAccess runs before the page key.
  '/admin/ediel/control-tower': platform,
  '/admin/ediel/customer-record-retention': database,
  '/admin/ediel/customer-source-agreements': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/e66-peak-reviews': allOf('metering.read'),
  '/admin/ediel/energy-sharing': allOf('ediel.energy_sharing.manage'),
  '/admin/ediel/last-resort': allOf('switching.read', 'metering.read', 'customers.read'),
  '/admin/ediel/last-resort/[caseId]': allOf('switching.read', 'metering.read', 'customers.read'),
  '/admin/ediel/last-resort/areas': allOf('switching.read', 'metering.read', 'customers.read'),
  '/admin/ediel/mail-readiness': platform,
  '/admin/ediel/mailboxes': platform,
  '/admin/ediel/masterdata-reconciliation': platform,
  '/admin/ediel/message-content-retention': database,
  '/admin/ediel/messages': platform,
  '/admin/ediel/messages/[id]': platform,
  '/admin/ediel/network-registry-sources': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/ny-elhandlare': platform,
  '/admin/ediel/ombud': platform,
  '/admin/ediel/operational-cases': key('customer.cases'),
  '/admin/ediel/outbox': platform,
  '/admin/ediel/outbox/[id]/attempt/[attemptId]': platform,
  '/admin/ediel/portal-feedback': platform,
  '/admin/ediel/process-watches': anyOf('communication.read'),
  '/admin/ediel/prodat-recovery': allOf('communication.read'),
  '/admin/ediel/producer-mandates': allOf('metering.write'),
  '/admin/ediel/readiness': platform,
  '/admin/ediel/regulated-supply': allOf('communication.read', 'contracts.read', 'metering.read'),
  '/admin/ediel/requested-changes': allOf('communication.read', 'customers.read'),
  '/admin/ediel/requested-customer-changes': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/route-readiness': platform,
  '/admin/ediel/routes': platform,
  '/admin/ediel/routes/legacy': platform,
  '/admin/ediel/rule-log': anyOf('communication.read'),
  '/admin/ediel/rule-profiles': platform,
  '/admin/ediel/rule-reviews': allOf('metering.write'),
  '/admin/ediel/settings': platform,
  '/admin/ediel/signed-brp-declarations': allOf('communication.read', 'customers.read', 'contracts.read'),
  '/admin/ediel/supply-rescission-sources': allOf('communication.read', 'contracts.read', 'metering.read'),
  '/admin/ediel/system-tests': platform,
  '/admin/ediel/system-tests/cases/[id]': platform,
  '/admin/ediel/test-center': platform,
  '/admin/ediel/test-center/invoice-test': platform,
  '/admin/ediel/test-center/metering-to-invoice': platform,
  '/admin/ediel/test-center/metering-to-invoice/trace/[edielMessageId]': platform,
  '/admin/ediel/transport-exception-alarms': allOf(...EDIEL_TRUST_ADMIN_REQUIREMENT.allOf),
  '/admin/ediel/unresolved': platform,

  '/admin/electricity-suppliers': platform,
  '/admin/events': key('operations.tasks'),
  '/admin/external-contract-intakes': redirectTo('/admin/website-applications'),
  '/admin/facility-requests': key('operations.tasks'),
  '/admin/gdpr': anyOf('customers.erasure.execute', 'customers.restriction.execute'),
  '/admin/gdpr/[caseId]': allOf('customers.erasure.execute'),
  '/admin/gdpr/restrictions/[restrictionId]': allOf('customers.restriction.execute'),
  '/admin/gdpr/restrictions/ediel-queue': allOf('customers.restriction.execute'),
  '/admin/inbound-mail': platform,
  '/admin/inbound-mail/[id]': platform,
  '/admin/inbound-mail/diagnostics': platform,
  '/admin/integrations/routes': platform,
  '/admin/mail-review': platform,
  '/admin/mail-review/[id]': platform,
  '/admin/manual-mailboxes': platform,
  '/admin/manual-requests': platform,
  '/admin/messages': key('operations.tasks'),
  '/admin/messages/[id]': key('operations.tasks'),
  '/admin/metering': allOf('metering.read'),
  '/admin/network-owners': platform,
  '/admin/network-owners/[id]/contact-channels': platform,

  '/admin/operations': key('operations.control_tower'),
  '/admin/operations/automation': key('operations.automation'),
  // Guard in lib/ediel/loadGridOwnerRequestForAdmin.ts.
  '/admin/operations/grid-owner-requests/[id]': key('operations.grid_owner_request_detail'),
  '/admin/operations/integrity': key('operations.integrity'),
  '/admin/operations/lagkrav': key('operations.tasks'),
  '/admin/operations/perioder': key('operations.automation'),
  '/admin/operations/ready-to-execute': key('operations.ready_to_execute'),
  '/admin/operations/switches': key('operations.switches'),
  '/admin/operations/switches/[id]': key('operations.switches'),
  '/admin/operations/sync': key('operations.sync'),
  '/admin/operations/tasks': key('operations.tasks'),
  '/admin/outbound': key('outbound.queue'),
  '/admin/outbound/missing-billing-underlays': key('outbound.missing_billing_underlays'),
  '/admin/outbound/missing-meter-values': key('outbound.missing_meter_values'),
  '/admin/outbound/ready-switches': key('outbound.ready_switches'),
  '/admin/outbound/unresolved': key('outbound.unresolved'),
  '/admin/partner-exports': key('partner_exports.workspace'),

  '/admin/platform/actor-testing': platform,
  '/admin/platform/actor-testing/[companyId]': platform,
  '/admin/platform/actor-testing/[companyId]/evidence': platform,
  '/admin/platform/analytics': platform,
  '/admin/platform/analytics/activity': platform,
  '/admin/platform/api-clients': platform,
  '/admin/platform/companies/[companyId]/analytics': platform,
  '/admin/platform/companies/[companyId]/testing': platform,
  '/admin/platform/contract-trace': anyOf('contracts.read'),
  '/admin/platform/customers/archived': platform,
  '/admin/platform/data-cleanup': platform,
  '/admin/platform/ediel/messages': platform,
  '/admin/platform/ediel/routes': platform,
  '/admin/platform/ediel/rules': platform,
  '/admin/platform/ediel/runtime': platform,
  '/admin/platform/ediel/versions': platform,
  '/admin/platform/go-live': platform,
  '/admin/platform/go-live/[companyId]': platform,
  '/admin/platform/go-live/[companyId]/route-wizard': platform,
  '/admin/platform/legal-readiness': key('platform.legal_readiness'),
  '/admin/platform/legal-templates': platform,
  '/admin/platform/metering-period-attribution': platform,
  '/admin/platform/security': platform,
  '/admin/platform/svk-import-runs': key('platform.svk_import_runs'),
  '/admin/platform/usage': platform,
  '/admin/platform/white-labels': platform,
  '/admin/platform/work-queue': key('platform.work_queue'),

  '/admin/powers-of-attorney': key('customer.powers_of_attorney'),
  '/admin/price-area-localities': platform,
  '/admin/pricing': platform,
  '/admin/pricing/campaigns': platform,
  '/admin/pricing/components': platform,
  '/admin/pricing/market-sources': key('pricing.engine'),
  '/admin/pricing/period-locks': platform,
  '/admin/pricing/portfolio-prices': redirectTo('/admin/pricing/portfolio-settlements'),
  '/admin/pricing/portfolio-settlements': platform,
  '/admin/pricing/price-plans': platform,
  '/admin/pricing/spot-prices': platform,
  '/admin/roles': platform,
  // No role profile holds admin.dashboard.read; only the platform-admin bypass opens it.
  '/admin/system-health': anyOf('admin.dashboard.read'),
  '/admin/system/auth-diagnostics': platform,
  '/admin/system/tenant-integrity': platform,
  '/admin/users': platform,
  '/admin/users/[id]': platform,
  '/admin/webhooks/deliveries': anyOf('integrations.read', 'integrations.write'),
  '/admin/website-applications': anyOf('customers.read', 'customers.write', 'billing_underlay.read'),
  '/admin/website-applications/[id]': anyOf('customers.read', 'customers.write', 'billing_underlay.read'),
  '/admin/whitelabel/actor-testing': anyOf('whitelabel.read'),
  '/admin/whitelabel/actor-testing/[companyId]': anyOf('whitelabel.read'),
  '/admin/whitelabel/companies': anyOf('whitelabel.read'),
  '/admin/whitelabel/activity': anyOf('whitelabel.read'),
  '/admin/whitelabel/go-live': anyOf('whitelabel.read'),
  '/admin/whitelabel/portfolio': anyOf('whitelabel.read'),
  '/admin/work-queue': key('operations.tasks'),
}

type CompiledPattern = { pattern: string; segments: readonly string[] }

const isDynamic = (segment: string) => segment.startsWith('[') && segment.endsWith(']')

/** The path of an href without its `?query` and `#fragment`. */
export function adminHrefPath(href: string): string {
  return href.split(/[?#]/, 1)[0]
}

function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  if (pattern.length !== path.length) return false
  return pattern.every((segment, index) => {
    const value = path[index]
    if (!isDynamic(segment)) return segment === value
    // An empty last segment ("/admin/operations/grid-owner-requests/") stands for "any detail page".
    return value !== '' || index === path.length - 1
  })
}

/** Compare two matching patterns: at the first segment where they differ, static wins. */
function moreSpecific(a: CompiledPattern, b: CompiledPattern): boolean {
  for (let index = 0; index < a.segments.length; index += 1) {
    const aDynamic = isDynamic(a.segments[index])
    const bDynamic = isDynamic(b.segments[index])
    if (aDynamic !== bDynamic) return !aDynamic
  }
  return false
}

/**
 * A lookup from an href to one of `patterns` (query and fragment ignored), or null. A trailing
 * slash is ignored ("/admin/billing/", "/admin/customers/<id>/"), except that "parent/" after a
 * parent without a page of its own stands for the parent's detail page.
 */
export function createAdminPathMatcher(patterns: readonly string[]): (href: string) => string | null {
  const registered = new Set(patterns)
  const compiled: readonly CompiledPattern[] = patterns.map((pattern) => ({ pattern, segments: pattern.split('/').slice(1) }))

  const lookup = (path: string): string | null => {
    if (registered.has(path)) return path
    const segments = path.split('/').slice(1)
    let best: CompiledPattern | null = null
    for (const entry of compiled) {
      if (segmentsMatch(entry.segments, segments) && (!best || moreSpecific(entry, best))) best = entry
    }
    return best?.pattern ?? null
  }

  return (href) => {
    const path = adminHrefPath(href)
    if (path.length > 1 && path.endsWith('/')) return lookup(path.slice(0, -1)) ?? lookup(path)
    return lookup(path)
  }
}

/** The registered page pattern for an admin path (query and fragment ignored), or null. */
export const findAdminPathPattern = createAdminPathMatcher(Object.keys(ADMIN_PATH_ACCESS))
