import {
  canOpenCustomerDetail,
  getAdminPageRequirement,
  hasPermissionRequirement,
  type PermissionRequirement,
} from '@/lib/admin/accessModel'

type LinkContext = { permissions: string[]; isPlatformAdmin?: boolean }

// Longest prefix first. Each entry mirrors the guard of the target page; unknown admin paths keep
// today's behaviour and are decided by the target page itself.
const PATH_REQUIREMENTS: Array<[prefix: string, requirement: PermissionRequirement]> = [
  ['/admin/operations/grid-owner-requests/', getAdminPageRequirement('operations.grid_owner_request_detail')],
  ['/admin/operations/ready-to-execute', getAdminPageRequirement('operations.ready_to_execute')],
  ['/admin/operations/switches', getAdminPageRequirement('operations.switches')],
  ['/admin/operations/tasks', getAdminPageRequirement('operations.tasks')],
  ['/admin/outbound/missing-meter-values', getAdminPageRequirement('outbound.missing_meter_values')],
  ['/admin/outbound/unresolved', getAdminPageRequirement('outbound.unresolved')],
  ['/admin/outbound', getAdminPageRequirement('outbound.queue')],
  ['/admin/billing/import', getAdminPageRequirement('billing.import')],
  ['/admin/billing/ai-parser', getAdminPageRequirement('billing.import')],
  ['/admin/billing', { anyOf: ['billing_underlay.read'] }],
  ['/admin/contracts', { anyOf: ['contracts.read'] }],
  ['/admin/customers/intake', { anyOf: ['customers.write', 'masterdata.read'] }],
  ['/admin/ediel/ai-purpose-sources', { allOf: ['communication.read', 'customers.read', 'contracts.read'] }],
  ['/admin/ediel/process-watches', { anyOf: ['communication.read'] }],
]

// Pages whose sub-pages have their own, different guards: only the exact path is mapped.
const EXACT_REQUIREMENTS: Record<string, PermissionRequirement> = {
  '/admin/operations': getAdminPageRequirement('operations.control_tower'),
}

// Pages that send every company role away. A company role must never get a link to them.
const PLATFORM_ONLY_PREFIXES = [
  '/admin/ediel/route-readiness',
  '/admin/ediel/messages',
  '/admin/ediel/outbox',
  '/admin/companies',
  '/admin/users',
  '/admin/company-actor-status',
]

function matches(path: string, prefix: string): boolean {
  if (prefix.endsWith('/')) return path.startsWith(prefix)
  return path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`)
}

/** Whether a staff member would be let in by the page behind an internal admin link. */
export function canOpenAdminHref(context: LinkContext, href: string): boolean {
  if (context.isPlatformAdmin) return true
  if (PLATFORM_ONLY_PREFIXES.some((prefix) => matches(href, prefix))) return false
  const customerCard = /^\/admin\/customers\/[0-9a-f-]{36}(?:[/?#]|$)/i
  if (customerCard.test(href)) return canOpenCustomerDetail(context.permissions)
  if (href === '/admin/customers' || href.startsWith('/admin/customers?')) {
    return hasPermissionRequirement(context.permissions, getAdminPageRequirement('customers.list'))
  }
  const exact = EXACT_REQUIREMENTS[href.split(/[?#]/)[0]]
  if (exact) return hasPermissionRequirement(context.permissions, exact)
  const entry = PATH_REQUIREMENTS.find(([prefix]) => matches(href, prefix))
  return entry ? hasPermissionRequirement(context.permissions, entry[1]) : true
}
