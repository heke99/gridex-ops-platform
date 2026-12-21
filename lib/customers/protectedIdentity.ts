import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

// R19 / G2-SKYDDAD-ID. Customers with protected population registration.
// Source: Elmarknadshandboken 26B §1.2.1 and §4.1.4, PRODAT 26.A §2.6, EIFS 2025:1
// 10 kap. 1 §. The register is service-only. Every command and every read of it
// checks the named person's permission in the database and is written to the audit log.
// No function here logs, and no error carries a value from the register.

export const PROTECTED_IDENTITY_PERMISSION = 'customers.protected_identity.manage'
/** Neutral on purpose: ordinary staff see that a handler is needed, not why. */
export const RESTRICTED_CUSTOMER_LABEL = 'Begränsade uppgifter'

export class ProtectedIdentityError extends Error {
  constructor(readonly code: string) { super(code) }
}
export type ProtectedIdentityScope = { companyId: string; actorUserId: string }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error) throw new ProtectedIdentityError(/^protected_identity_[a-z_]+/.exec(error.message ?? '')?.[0] ?? 'protected_identity_unavailable')
  return data
}

const id = z.string().uuid()
const protectedCase = z.object({
  id, customerId: id, customerNumber: z.string().nullable(), evidenceReference: z.string().nullable(), evidenceDate: z.string().nullable(),
  registeredAt: z.string(), registeredBy: id.nullable(), revokedAt: z.string().nullable(), revokeReason: z.string().nullable(),
  points: z.array(z.object({
    meteringPointId: id, objectId: z.string().nullable(), gridOwnerId: id.nullable(), gridOwner: z.string().nullable(), gridEdielId: z.string().nullable(),
    binding: z.object({ id, evidenceReference: z.string(), evidenceDate: z.string(), registeredAt: z.string() }).nullable(),
  })),
  history: z.array(z.object({ action: z.string(), at: z.string(), by: id.nullable() })),
})
export type ProtectedIdentityCase = z.infer<typeof protectedCase>

export async function readProtectedIdentityCases(scope: ProtectedIdentityScope): Promise<ProtectedIdentityCase[]> {
  const rows = z.array(protectedCase).safeParse(await call('gridex_read_protected_identities_v1',
    { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId }))
  if (!rows.success) throw new ProtectedIdentityError('protected_identity_unavailable')
  return rows.data
}

type Evidence = { evidenceReference: string; evidenceDate: string }
export async function registerProtectedIdentity(scope: ProtectedIdentityScope, input: Evidence & { customerId: string }): Promise<void> {
  await call('gridex_register_protected_identity_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId,
    p_customer_id: input.customerId, p_evidence_reference: input.evidenceReference, p_evidence_date: input.evidenceDate })
}

export async function bindProtectedIdentity(scope: ProtectedIdentityScope, input: Evidence & {
  customerId: string; meteringPointId: string; gridCustomerId: string
}): Promise<void> {
  await call('gridex_bind_protected_identity_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId,
    p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId, p_grid_customer_id: input.gridCustomerId,
    p_evidence_reference: input.evidenceReference, p_evidence_date: input.evidenceDate })
}

export async function revokeProtectedIdentity(scope: ProtectedIdentityScope, rowId: string, reason: string): Promise<void> {
  await call('gridex_revoke_protected_identity_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_id: rowId, p_reason: reason })
}

export async function revealProtectedIdentity(scope: ProtectedIdentityScope, bindingId: string): Promise<string> {
  const value = z.object({ id, gridCustomerId: z.string().min(1) }).safeParse(await call('gridex_reveal_protected_identity_v1',
    { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_id: bindingId }))
  if (!value.success || value.data.id !== bindingId) throw new ProtectedIdentityError('protected_identity_unavailable')
  return value.data.gridCustomerId
}

/** Asked before the ordinary customer card reads names, numbers or addresses. */
export async function protectedCustomerAccess(scope: ProtectedIdentityScope & { customerId: string }): Promise<'none' | 'allowed' | 'denied'> {
  const access = await call('gridex_protected_customer_access_v1',
    { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_customer_id: scope.customerId })
  return access === 'denied' || access === 'allowed' ? access : 'none'
}

/** The company's protected customers, or every company's when the platform list has no company. */
export async function protectedCustomerIds(companyId: string | null): Promise<ReadonlySet<string>> {
  const query = companyId ? tenantSelect(companyId, 'customer_protected_identities', 'customer_id')
    : supabaseService.from('customer_protected_identities').select('customer_id')
  const { data, error } = await query.is('revoked_at', null).limit(1000)
  if (error) throw error
  const rows = (data ?? []) as unknown as { customer_id: string }[]
  // PostgREST returns at most 1000 rows. A list that may miss someone is not shown.
  if (rows.length >= 1000) throw new Error('protected_customer_scope_incomplete')
  return new Set(rows.map(row => row.customer_id))
}

const PERSONAL = ['first_name', 'last_name', 'company_name', 'email', 'phone', 'personal_number', 'org_number', 'apartment_number'] as const
/** Applied before any text search, so a name or number never finds the row. */
export function restrictCustomerRow<T extends { id: string }>(row: T, restricted: ReadonlySet<string>): T {
  if (!restricted.has(row.id)) return row
  return { ...row, ...Object.fromEntries(PERSONAL.filter(key => key in row).map(key => [key, null])), full_name: RESTRICTED_CUSTOMER_LABEL }
}
