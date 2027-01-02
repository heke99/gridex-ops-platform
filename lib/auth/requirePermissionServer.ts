import { accessRefusal } from '@/lib/admin/accessRefusal'
import { redirect } from 'next/navigation'
import { isStaffUiExcludedIdentity } from '@/lib/admin/accessModel'
import {
  ADMIN_ACCESS_DENIED_PATH,
  isPlatformAdminContext,
  requireAdminAccess,
  type GuardResult,
} from '@/lib/admin/guards'

export type CurrentUserPermissionContext = GuardResult

export async function getCurrentUserPermissionContext(): Promise<CurrentUserPermissionContext> {
  return requireAdminAccess()
}

export async function requirePermissionServer(permission: string) {
  const context = await getCurrentUserPermissionContext()

  if (isPlatformAdminContext(context)) {
    return context
  }

  if (isStaffUiExcludedIdentity(context) || !context.permissions.includes(permission)) {
    redirect(permission === 'billing_adjustment.full_credit_decide' ? accessRefusal.fullCredit : ADMIN_ACCESS_DENIED_PATH)
  }

  return context
}

export async function requireAnyPermissionServer(permissions: string[]) {
  const context = await getCurrentUserPermissionContext()

  if (isPlatformAdminContext(context)) {
    return context
  }

  if (isStaffUiExcludedIdentity(context) || !permissions.some((permission) => context.permissions.includes(permission))) {
    redirect(ADMIN_ACCESS_DENIED_PATH)
  }

  return context
}

export async function requireAllPermissionsServer(permissions: string[]) {
  const context = await getCurrentUserPermissionContext()

  if (isPlatformAdminContext(context)) {
    return context
  }

  if (isStaffUiExcludedIdentity(context) || !permissions.every((permission) => context.permissions.includes(permission))) {
    redirect(ADMIN_ACCESS_DENIED_PATH)
  }

  return context
}
