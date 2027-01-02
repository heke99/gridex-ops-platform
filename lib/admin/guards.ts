import { accessRefusal } from '@/lib/admin/accessRefusal'
// lib/admin/guards.ts
import { cache } from 'react'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { ADMIN_SELECTED_COMPANY_COOKIE } from '@/lib/admin/navigationPreferences'
import {
  getAdminPageRequirement,
  hasPermissionRequirement,
  isPlatformOnlyPageKey,
  isStaffUiExcludedIdentity,
  type AdminPageKey,
  type PermissionRequirement,
} from '@/lib/admin/accessModel'
import { hasActiveWhiteLabelMembership, listOperationalCompaniesForUser } from '@/lib/tenant/scope'
import { isCompanyWritableInTenantWorkspace } from '@/lib/tenant/lifecycle'
import { isPlatformAdminRole, normalizeRoleKey, resolveRoleKey } from '@/lib/rbac/roleKeys'

export type GuardResult = {
  userId: string
  email: string | null
  permissions: string[]
  roles: string[]
  isAdmin: boolean
  isPlatformAdmin: boolean
  /**
   * The company these permissions were resolved for. F-1: `permissions` is scoped
   * to this company, so a permission held in another company does not apply here.
   */
  companyId: string | null
}

type UserRoleRpcRow = string | {
  role_id?: string | null
  role_key?: string | null
  key?: string | null
  code?: string | null
  name?: string | null
}

class AdminIdentityInactiveError extends Error {}
/** Canonical context explicitly denied this signed-in user (e.g. a portal customer). Pages redirect; actions/APIs still throw. */
class AdminContextDeniedError extends Error {}

type CanonicalTenantContext = {
  authorized?: boolean
  reason_code?: string | null
  user_id?: string | null
  user_email?: string | null
  is_platform_admin?: boolean
  selected_company_id?: string | null
  roles?: unknown[]
  permissions?: unknown[]
}

async function readSelectedCompanyIdCookie(): Promise<string | null> {
  const cookieStore = await cookies()
  const value = cookieStore.get(ADMIN_SELECTED_COMPANY_COOKIE)?.value?.trim()
  return value ? value : null
}

const COMPANY_ADMIN_MEMBERSHIP_ROLES = new Set([
  'owner',
  'admin',
  'company_admin',
  'company_owner',
  'tenant_admin',
  'bolagsansvarig',
])
const COMPANY_READ_MEMBERSHIP_ROLES = new Set([
  'owner',
  'admin',
  'company_admin',
  'company_owner',
  'tenant_admin',
  'bolagsansvarig',
  'operations',
  'operations_manager',
  'operations_agent',
  'support',
  'customer_service',
  'customer_service_agent',
  'kundservice',
  'finance',
  'finance_readonly',
  'ekonomi',
  'viewer',
  'member',
])

/** H30: where a staff page sends a signed-in user it refuses. The page explains why. */
export const ADMIN_ACCESS_DENIED_PATH = '/no-access'

function roleFromRpcRow(row: UserRoleRpcRow): string | null {
  if (typeof row === 'string') return normalizeRoleKey(row)
  if (!row || typeof row !== 'object') return null
  return resolveRoleKey(row)
}

function normalizeRequirement(
  input: string[] | PermissionRequirement
): PermissionRequirement {
  if (Array.isArray(input)) {
    return { anyOf: input }
  }

  return input
}

/**
 * F-7: platform-admin status is decided by the database, never inferred from role
 * names. `canonical_authenticated_tenant_context` derives `is_platform_admin` from
 * a genuinely global platform role; re-deriving it here from the role list treated
 * any role whose *name* looked like a platform role as one, regardless of whether
 * it was scoped to a single company.
 *
 * The role-name check survives only as a fallback for callers that pass an object
 * without the authoritative flag.
 */
export function isPlatformAdminContext(
  input: Pick<GuardResult, 'roles' | 'permissions'> & { isPlatformAdmin?: boolean }
): boolean {
  if (typeof input.isPlatformAdmin === 'boolean') return input.isPlatformAdmin

  return input.roles.some((role) => {
    const normalized = normalizeRoleKey(role)
    return isPlatformAdminRole(normalized)
  })
}

const loadBaseAdminContext = cache(async function loadBaseAdminContext(): Promise<GuardResult> {
  const supabase = await createSupabaseServerClient()

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser()

  if (userError || !user) {
    redirect('/login')
  }

  // F-1: permissions are resolved for the company actually being operated, not as
  // a union across every company the user belongs to. The selected company comes
  // from the same cookie the operational scope uses; the database validates the
  // membership and falls back to the user's own company when it is absent or not
  // theirs.
  const selectedCompanyId = await readSelectedCompanyIdCookie()

  const { data: contextData, error: contextError } = await supabase.rpc(
    'canonical_authenticated_tenant_context',
    { p_selected_company_id: selectedCompanyId },
  )
  if (contextError) {
    console.error('[admin-guard] Canonical tenant context failed', {
      code: contextError.code,
      message: contextError.message,
    })
    throw new Error('Behörighetskontrollen kunde inte verifieras.')
  }

  const context = (contextData ?? {}) as CanonicalTenantContext
  if (!context.authorized || context.user_id !== user.id) {
    const message = `Behörighetskontrollen nekades (${context.reason_code ?? 'access_context_invalid'}).`
    if (context.authorized === false && context.reason_code === 'identity_not_active'
      && (context.user_id == null || context.user_id === user.id)) {
      throw new AdminIdentityInactiveError(message)
    }
    if (context.authorized === false && (context.user_id == null || context.user_id === user.id)) {
      throw new AdminContextDeniedError(message)
    }
    throw new Error(message)
  }

  const permissions = (Array.isArray(context.permissions) ? context.permissions : [])
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
  const roles = (Array.isArray(context.roles) ? context.roles : [])
    .map((row) => roleFromRpcRow(row as UserRoleRpcRow))
    .filter((value): value is string => typeof value === 'string' && value.length > 0)

  // F-7: authoritative, from the database. Never re-derived from role names,
  // JWT claims, user metadata or the request.
  const isPlatformAdmin = context.is_platform_admin === true

  // A platform admin granted only through admin_users has no user_roles rows, so
  // roles and permissions are empty; the server-validated flag still admits it.
  const isAdmin =
    (isPlatformAdmin || permissions.length > 0 || roles.some(isPlatformAdminRole)) &&
    !(roles.length === 1 && roles[0] === 'customer')

  return {
    userId: user.id,
    email: context.user_email ?? user.email ?? null,
    permissions,
    roles,
    isAdmin,
    isPlatformAdmin,
    companyId:
      typeof context.selected_company_id === 'string' && context.selected_company_id
        ? context.selected_company_id
        : null,
  }
})

/**
 * B10/H26: true when the signed-in identity is sent away from the whole staff area. Roles are
 * resolved for the selected company only; an identity with another operational membership is
 * admitted to the layout so the company switcher works, but every page and action guard still
 * refuses it while the selected company gives it only technical roles.
 */
async function isShutOutOfStaffUi(base: GuardResult): Promise<boolean> {
  if (!isStaffUiExcludedIdentity(base)) return false
  const memberships = await listOperationalCompaniesForUser(base.userId)
  return memberships.length <= 1
}

/** Plattformsmedlem utan eget bolag. Får bara öppna plattformens egna läsvyer, aldrig ett bolags sidor. */
export async function isWhiteLabelOnlyMember(base: Pick<GuardResult, 'userId' | 'roles' | 'permissions'> & { isPlatformAdmin?: boolean }): Promise<boolean> {
  if (isPlatformAdminContext(base)) return false
  if ((await listOperationalCompaniesForUser(base.userId)).length > 0) return false
  return hasActiveWhiteLabelMembership(base.userId)
}

const WHITE_LABEL_PERMISSIONS: ReadonlySet<string> = new Set(['whitelabel.read'])

function isWhiteLabelRequirement(requirement: PermissionRequirement): boolean {
  const required = [...(requirement.anyOf ?? []), ...(requirement.allOf ?? [])]
  return required.length > 0 && required.every((permission) => WHITE_LABEL_PERMISSIONS.has(permission))
}

export async function requireAdminAccess(options: { allowWhiteLabelMember?: boolean } = {}): Promise<GuardResult> {
  const base = await loadBaseAdminContext().catch((error: unknown) => {
    if (error instanceof AdminIdentityInactiveError) redirect('/login')
    if (error instanceof AdminContextDeniedError) redirect(accessRefusal.staff)
    throw error
  })

  if (await isShutOutOfStaffUi(base)) {
    // Not '/login': a signed-in user is sent straight back from the login page.
    redirect(ADMIN_ACCESS_DENIED_PATH)
  }

  if (!base.isAdmin) {
    redirect(accessRefusal.staff)
  }

  if (!isPlatformAdminContext(base)) {
    const memberships = await listOperationalCompaniesForUser(base.userId)
    if (memberships.length === 0 && !(options.allowWhiteLabelMember && await hasActiveWhiteLabelMembership(base.userId))) {
      redirect(accessRefusal.company)
    }
  }

  return base
}

export async function requirePlatformAdminAccess(): Promise<GuardResult> {
  const base = await requireAdminAccess()

  if (!isPlatformAdminContext(base)) {
    redirect(isStaffUiExcludedIdentity(base) ? ADMIN_ACCESS_DENIED_PATH : accessRefusal.platform)
  }

  return base
}

export async function requirePlatformAdminActionAccess(): Promise<GuardResult> {
  const base = await loadBaseAdminContext()

  if (!base.isAdmin || !isPlatformAdminContext(base)) {
    throw new Error('Endast platform admin kan utföra den här åtgärden.')
  }

  return base
}

export async function requireAdminPageAccess(
  requiredPermissions: string[] | PermissionRequirement = []
): Promise<GuardResult> {
  const requirement = normalizeRequirement(requiredPermissions)
  const base = await requireAdminAccess({ allowWhiteLabelMember: isWhiteLabelRequirement(requirement) })

  if (isPlatformAdminContext(base)) {
    return base
  }

  // B10/H26: in the selected company a technical-only identity opens no staff page, whatever it
  // holds. requireAdminAccess still admits it when it has another membership, so it can switch.
  if (isStaffUiExcludedIdentity(base) || !hasPermissionRequirement(base.permissions, requirement)) {
    redirect(ADMIN_ACCESS_DENIED_PATH)
  }

  return base
}

export async function requireAdminPageKeyAccess(
  pageKey: AdminPageKey
): Promise<GuardResult> {
  if (isPlatformOnlyPageKey(pageKey)) {
    return requirePlatformAdminAccess()
  }

  return requireAdminPageAccess(getAdminPageRequirement(pageKey))
}

export async function requireAdminActionAccess(
  requiredPermissions: string[] | PermissionRequirement = []
): Promise<GuardResult> {
  const base = await loadBaseAdminContext()

  // B10/H26: a technical-only identity runs no staff action in the selected company.
  if (!base.isAdmin || isStaffUiExcludedIdentity(base)) {
    throw new Error('Unauthorized')
  }

  if (isPlatformAdminContext(base)) {
    return base
  }

  const memberships = await listOperationalCompaniesForUser(base.userId)
  if (!memberships.some((membership) => isCompanyWritableInTenantWorkspace(membership.companyStatus))) {
    throw new Error('Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.')
  }

  const requirement = normalizeRequirement(requiredPermissions)

  if (!hasPermissionRequirement(base.permissions, requirement)) {
    throw new Error('Forbidden')
  }

  return base
}

export async function requireCompanyScopedAdminAccess(
  companyId: string,
  requiredPermissions: string[] | PermissionRequirement = []
): Promise<GuardResult> {
  const base = await requireAdminPageAccess(requiredPermissions)

  if (isPlatformAdminContext(base)) {
    return base
  }

  const memberships = await listOperationalCompaniesForUser(base.userId)
  const allowed = memberships.some(
    (membership) =>
      membership.companyId === companyId &&
      Boolean(normalizeRoleKey(membership.membershipRole) && COMPANY_READ_MEMBERSHIP_ROLES.has(normalizeRoleKey(membership.membershipRole) as string))
  )

  if (!allowed) {
    redirect(ADMIN_ACCESS_DENIED_PATH)
  }

  return base
}

export async function requireCompanyScopedActionAccess(
  companyId: string,
  requiredPermissions: string[] | PermissionRequirement = []
): Promise<GuardResult> {
  const base = await requireAdminActionAccess(requiredPermissions)

  if (isPlatformAdminContext(base)) {
    return base
  }

  const memberships = await listOperationalCompaniesForUser(base.userId)
  const allowed = memberships.some(
    (membership) =>
      membership.companyId === companyId &&
      isCompanyWritableInTenantWorkspace(membership.companyStatus) &&
      Boolean(normalizeRoleKey(membership.membershipRole) && COMPANY_ADMIN_MEMBERSHIP_ROLES.has(normalizeRoleKey(membership.membershipRole) as string))
  )

  if (!allowed) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }

  return base
}

/**
 * Membership roles that may carry out operational work in a company once the actor also holds the
 * action's permission. Entries are normalised role keys (normalizeRoleKey), because a membership
 * role is compared after normalisation: support, customer_service and kundservice become
 * customer_service_agent; company_owner, tenant_admin and bolagsansvarig become company_admin.
 * Read-only memberships are left out: viewer, and finance_readonly (finance and ekonomi normalise
 * to it). Admin-only work (users, roles, company settings) keeps requireCompanyScopedActionAccess,
 * which requires an admin membership.
 */
const COMPANY_OPERATIONAL_MEMBERSHIP_ROLES: ReadonlySet<string> = new Set([
  'owner',
  'admin',
  'company_admin',
  'operations',
  'operations_manager',
  'operations_agent',
  'customer_service_agent',
  'member',
])

function isOperationalMembershipRole(role: string | null | undefined): boolean {
  const normalized = normalizeRoleKey(role)
  return normalized !== null && COMPANY_OPERATIONAL_MEMBERSHIP_ROLES.has(normalized)
}

/**
 * H33 (F006): the guard for operational staff actions (Control Tower rows, website applications,
 * consolidated invoices, customer duplicates). A company actor passes with
 * - the action's permission, resolved for the company being changed (the selected company), and
 * - an active, non-viewer membership in that company, which must be writable.
 * No admin membership is needed. Platform admins pass as in requireCompanyScopedActionAccess.
 */
export async function requireCompanyOperationalActionAccess(
  companyId: string,
  requiredPermissions: string[] | PermissionRequirement = []
): Promise<GuardResult> {
  const base = await requireAdminActionAccess(requiredPermissions)

  if (isPlatformAdminContext(base)) {
    return base
  }

  // F-1: base.permissions were resolved for base.companyId only. A permission held in another
  // company never authorises a change here.
  if (base.companyId !== companyId) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }

  const memberships = await listOperationalCompaniesForUser(base.userId)
  const allowed = memberships.some(
    (membership) =>
      membership.companyId === companyId &&
      isCompanyWritableInTenantWorkspace(membership.companyStatus) &&
      isOperationalMembershipRole(membership.membershipRole)
  )

  if (!allowed) {
    throw new Error('Du saknar aktiv ändringsbehörighet för valt bolag.')
  }

  return base
}
