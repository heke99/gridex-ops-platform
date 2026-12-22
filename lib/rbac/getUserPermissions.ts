import { createSupabaseServerClient } from '@/lib/supabase/server'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { normalizeRoleKey, resolveRoleKey } from '@/lib/rbac/roleKeys'



type UserRoleRpcRow = string | {
  role_key?: string | null
  key?: string | null
  code?: string | null
  name?: string | null
}

type CompanyMembershipPermissionRow = {
  membership_role?: string | null
  role_key?: string | null
  status?: string | null
}

const MEMBERSHIP_ROLE_PERMISSION_PROFILE: Record<string, string> = {
  owner: 'company_admin',
  admin: 'company_admin',
  company_admin: 'company_admin',
  operations: 'operations_manager',
  operations_manager: 'operations_manager',
  operations_agent: 'operations_agent',
  support: 'customer_service_agent',
  customer_service: 'customer_service_agent',
  customer_service_agent: 'customer_service_agent',
  finance: 'finance_readonly',
  finance_readonly: 'finance_readonly',
  viewer: 'executive_readonly',
  member: 'customer_service_agent',
  company_owner: 'company_admin',
  tenant_admin: 'company_admin',
  bolagsansvarig: 'company_admin',
  kundservice: 'customer_service_agent',
  ekonomi: 'finance_readonly',
}

function addRoleProfilePermissions(target: Set<string>, roleKey: string | null | undefined) {
  const normalized = normalizeRoleKey(roleKey)
  if (!normalized) return
  const profileKey = ROLE_PERMISSION_PROFILES[normalized]
    ? normalized
    : MEMBERSHIP_ROLE_PERMISSION_PROFILE[normalized]

  const profile = profileKey ? ROLE_PERMISSION_PROFILES[profileKey] : null
  if (!profile) return

  for (const permission of profile.permissions) {
    target.add(permission)
  }
}

async function addRoleFallbackPermissions(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  target: Set<string>
) {
  const { data: roleRows, error: rolesError } = await supabase.rpc('gridex_get_user_roles', {
    p_user_id: userId,
  })

  if (!rolesError && Array.isArray(roleRows)) {
    for (const row of roleRows as UserRoleRpcRow[]) {
      if (typeof row === 'string') {
        addRoleProfilePermissions(target, row)
      } else if (row && typeof row === 'object') {
        addRoleProfilePermissions(target, resolveRoleKey(row))
      }
    }
  }

  const { data: memberships, error: membershipsError } = await supabase
    .from('company_memberships')
    .select('membership_role, role_key, status')
    .eq('user_id', userId)
    .eq('status', 'active')

  if (!membershipsError && Array.isArray(memberships)) {
    for (const membership of memberships as CompanyMembershipPermissionRow[]) {
      addRoleProfilePermissions(target, membership.role_key)
      addRoleProfilePermissions(target, membership.membership_role)
    }
  }
}

type PermissionRpcRow =
  | {
      permission_key?: string | null
    }
  | {
      gridex_get_user_permissions?: string[] | null
    }

function normalizePermissionRows(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  if (value.every((item) => typeof item === 'string')) {
    return value.filter((item): item is string => typeof item === 'string')
  }

  const firstRow = value[0] as PermissionRpcRow | undefined

  if (
    firstRow &&
    'gridex_get_user_permissions' in firstRow &&
    Array.isArray(firstRow.gridex_get_user_permissions)
  ) {
    return firstRow.gridex_get_user_permissions.filter(
      (item): item is string => typeof item === 'string'
    )
  }

  return (value as PermissionRpcRow[])
    .map((row) => ('permission_key' in row ? row.permission_key : null))
    .filter((item): item is string => typeof item === 'string' && item.length > 0)
}

type DenyOverrideRow = {
  permission_key?: string | null
  effect?: string | null
  is_active?: boolean | null
  valid_from?: string | null
  valid_to?: string | null
}

// Same half-open validity window that every main permission function uses
// (valid_from <= now < valid_to).
export function isDenyOverrideInForce(row: DenyOverrideRow, now: Date = new Date()): boolean {
  if (row.effect !== 'deny' || row.is_active === false) return false
  const at = now.getTime()
  if (row.valid_from && new Date(row.valid_from).getTime() > at) return false
  if (row.valid_to && new Date(row.valid_to).getTime() <= at) return false
  return true
}

export async function getUserPermissions(userId: string): Promise<string[]> {
  const supabase = await createSupabaseServerClient()

  const { data: permissionRows, error: permissionsError } = await supabase.rpc(
    'gridex_get_user_permissions',
    { p_user_id: userId }
  )

  const basePermissionRows = permissionsError ? [] : permissionRows

  // r443: main has no gridex_get_user_permission_overrides. The production body of
  // that RPC returned allow AND deny overrides from every company and this function
  // flattened them, so a company-scoped allow could leak into a company-blind set.
  // Main's contract is the table itself under RLS: only deny overrides are applied
  // here (deny still wins over the coded role fallback below); allows are company-
  // scoped and are resolved by the per-company permission engine only.
  const { data: denyRows, error: denyError } = await supabase
    .from('user_permission_overrides')
    .select('permission_key, effect, is_active, valid_from, valid_to')
    .eq('user_id', userId)
    .eq('effect', 'deny')

  // Fail closed: without the deny list the coded fallback could re-grant a denied key.
  if (denyError) throw denyError
  const safeDenyRows = (denyRows as DenyOverrideRow[] | null) ?? []

  const allowed = new Set(normalizePermissionRows(basePermissionRows))

  // DB permissions are the source of truth, but older tenants can miss role_permission rows
  // after schema repairs. Use the coded role profiles as a safe allow-fallback, then apply
  // explicit user overrides below so deny still wins.
  await addRoleFallbackPermissions(supabase, userId, allowed)

  const now = new Date()
  for (const row of safeDenyRows) {
    if (typeof row.permission_key === 'string' && row.permission_key && isDenyOverrideInForce(row, now)) {
      allowed.delete(row.permission_key)
    }
  }

  return Array.from(allowed)
}