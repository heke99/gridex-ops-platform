import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { personCustomerCards } from '@/lib/customers/mergedCustomerProtection'
import { openProtectedCustomerInView } from '@/lib/customers/protectedCustomerMask'

// R19 / G2-SKYDDAD-ID, F12. Customers with protected population registration, secrecy marking or fictitious details.
// Source: Elmarknadshandboken 26B §1.2.1 and §4.1.4, PRODAT 26.A §2.6, EIFS 2025:1
// 10 kap. 1 §. The register is service-only. Every command and every read of it
// checks the named person's permission in the database and is written to the audit log.
// No function here logs, and no error carries a value from the register.

export const PROTECTED_IDENTITY_PERMISSION = 'customers.protected_identity.manage'
export { RESTRICTED_CUSTOMER_LABEL, maskProtectedCustomers } from '@/lib/customers/protectedCustomerMask'

export class ProtectedIdentityError extends Error {
  constructor(readonly code: string) { super(code) }
}

/** F12. The type of protection is a choice between three. Reading is restricted and logged for all of them. */
export const PROTECTION_CLASSES = ['population_registration', 'secrecy_marking', 'fictitious_identity'] as const
export type ProtectionClass = (typeof PROTECTION_CLASSES)[number]
export type ProtectedIdentityScope = { companyId: string; actorUserId: string }

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)
  if (error) throw new ProtectedIdentityError(/^protected_identity_[a-z_]+/.exec(error.message ?? '')?.[0] ?? 'protected_identity_unavailable')
  return data
}

const id = z.string().uuid()
const protectedCase = z.object({
  id, customerId: id, customerNumber: z.string().nullable(), protectionClass: z.enum(PROTECTION_CLASSES), evidenceReference: z.string().nullable(), evidenceDate: z.string().nullable(),
  registeredAt: z.string(), registeredBy: id.nullable(), revokedAt: z.string().nullable(), revokeReason: z.string().nullable(),
  points: z.array(z.object({
    meteringPointId: id, objectId: z.string().nullable(), gridOwnerId: id.nullable(), gridOwner: z.string().nullable(), gridEdielId: z.string().max(64).nullable(),
    binding: z.object({ id, evidenceReference: z.string(), evidenceDate: z.string(), registeredAt: z.string() }).nullable(),
  })),
  history: z.array(z.object({ action: z.string(), at: z.string(), by: id.nullable() })),
})
export type ProtectedIdentityCase = z.infer<typeof protectedCase>

export async function readProtectedIdentityCases(scope: ProtectedIdentityScope, onIncomplete?: () => void): Promise<ProtectedIdentityCase[]> {
  const raw = await call('gridex_read_protected_identities_v1',
    { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId })
  if (!Array.isArray(raw)) throw new ProtectedIdentityError('protected_identity_unavailable')
  const rows: ProtectedIdentityCase[] = []
  for (const record of raw) {
    const parsed = protectedCase.safeParse(record)
    if (parsed.success) rows.push(parsed.data)
  }
  // No register data or counts in logs. Only the screen can opt into a
  // partial display and must show the warning. Other callers stay strict.
  if (rows.length !== raw.length) {
    if (!onIncomplete || !rows.length) throw new ProtectedIdentityError('protected_identity_unavailable')
    onIncomplete()
  }
  return rows
}

type Evidence = { evidenceReference: string; evidenceDate: string }
export async function registerProtectedIdentity(scope: ProtectedIdentityScope, input: Evidence & { customerId: string; protectionClass?: ProtectionClass }): Promise<void> {
  await call('gridex_register_protected_identity_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId,
    p_customer_id: input.customerId, p_evidence_reference: input.evidenceReference, p_evidence_date: input.evidenceDate,
    p_protection_class: input.protectionClass ?? 'population_registration' })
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

/** The customer's merged cards are the same person, so they are opened together. */
/** R19. A refusal in the staff API never opens a card, even for an authorised OPS reader. */
export async function logStaffProtectedDenial(scope: ProtectedIdentityScope & {
  customerId: string; subject: 'card' | 'case'
}): Promise<void> {
  const logged = await call('gridex_staff_protected_customer_denied_v1', {
    p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_customer_id: scope.customerId, p_subject: scope.subject,
  })
  if (logged !== true) throw new ProtectedIdentityError('protected_identity_unavailable')
}

async function openPersonInView(companyId: string, customerId: string): Promise<void> {
  for (const card of await personCustomerCards(companyId, customerId)) openProtectedCustomerInView(card)
}

/**
 * Asked before one customer's card, invoice or document is opened. The answer is logged. When
 * the person holds the permission, the read mask lifts for this customer on this page only.
 */
export async function protectedCustomerAccess(scope: ProtectedIdentityScope & {
  customerId: string; subject?: 'card' | 'case' | 'invoice' | 'document' | 'power_of_attorney' | 'intake' | 'merge'
}): Promise<'none' | 'allowed' | 'denied'> {
  const access = await call('gridex_protected_customer_access_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId,
    p_customer_id: scope.customerId, p_subject: scope.subject ?? 'card' })
  // An answer that is not understood is never read as "not protected".
  if (access !== 'none' && access !== 'allowed' && access !== 'denied') throw new ProtectedIdentityError('protected_identity_unavailable')
  if (access === 'allowed') await openPersonInView(scope.companyId, scope.customerId)
  return access
}

export const RESTRICTED_CUSTOMER_MESSAGE = 'Kunden hanteras av behörig handläggare.'
export const RESTRICTED_FILE_MESSAGE = 'Filen kan bara öppnas och lämnas över av en behörig handläggare.'

/**
 * The same question for something known by its own id: an invoice, a signed agreement, a
 * sent Ediel message or an archived source document. The database finds the customer.
 */
export async function customerFileAccess(guard: { companyId: string | null; userId: string }, fileId: string,
  subject: 'document' | 'invoice' = 'document'): Promise<'none' | 'allowed' | 'denied'> {
  const answer = z.object({ access: z.enum(['none', 'allowed', 'denied']), customerId: id.optional() }).safeParse(await call('gridex_protected_file_access_v1',
    { p_company_id: guard.companyId, p_actor_user_id: guard.userId, p_file_id: fileId, p_subject: subject }))
  if (!answer.success) throw new ProtectedIdentityError('protected_identity_unavailable')
  if (answer.data.access === 'allowed' && answer.data.customerId && guard.companyId) await openPersonInView(guard.companyId, answer.data.customerId)
  return answer.data.access
}
export async function requireCustomerFileAccess(guard: { companyId: string | null; userId: string }, fileId: string): Promise<void> {
  if (await customerFileAccess(guard, fileId) === 'denied') throw new ProtectedIdentityError('protected_identity_permission_required')
}

/** Before an invoice file or export run is opened: does it hold a protected customer, and may this person see it? Logged. */
export async function protectedExportAccess(scope: ProtectedIdentityScope, exportId: string): Promise<'none' | 'allowed' | 'denied'> {
  const access = await call('gridex_protected_export_access_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_export_id: exportId })
  if (access !== 'none' && access !== 'allowed' && access !== 'denied') throw new ProtectedIdentityError('protected_identity_unavailable')
  return access
}

/** Files that are handed over in the same request. Invoice files and direct sending are logged by the database itself. */
export async function logProtectedExportHandover(scope: ProtectedIdentityScope, exportId: string, channel: 'export_run' | 'consolidated_file'): Promise<void> {
  await call('gridex_log_protected_export_handover_v1', { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_export_id: exportId, p_channel: channel })
}

/** The names the product uses for the company's invoice provider; the database has the same list. */
export const isBillingPartner = (target: string) => ['billing_partner', 'file_export', 'nordfin', 'capway', 'capway_aptic'].includes(target.trim().toLowerCase())

/**
 * The company's protected customers with all their merged cards, or every company's when the platform list has no
 * company. Without a registration nobody is protected; otherwise the database follows the person in one answer.
 */
export async function protectedCustomerIds(companyId: string | null): Promise<ReadonlySet<string>> {
  const query = companyId ? tenantSelect(companyId, 'customer_protected_identities', 'customer_id')
    : supabaseService.from('customer_protected_identities').select('customer_id')
  const { data, error } = await query.is('revoked_at', null).limit(1)
  if (error) throw error
  if (!Array.isArray(data)) throw new ProtectedIdentityError('protected_identity_unavailable')
  if (data.length === 0) return new Set()
  const ids = z.array(id).min(1).safeParse(await call('gridex_protected_customer_ids_v1', { p_company_id: companyId }))
  if (!ids.success) throw new ProtectedIdentityError('protected_identity_unavailable')
  return new Set(ids.data)
}
