'use server'

// R19. Values from the register travel only in form bodies and action results,
// never in an address, a log line or an error. The database checks the named
// person's permission again and writes the audit log.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  bindProtectedIdentity, PROTECTED_IDENTITY_PERMISSION, PROTECTION_CLASSES, ProtectedIdentityError, registerProtectedIdentity,
  revealProtectedIdentity, revokeProtectedIdentity, type ProtectedIdentityScope,
} from '@/lib/customers/protectedIdentity'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import { protectedErrorCode, protectedErrorMessage } from './feedback'

const PATH = '/admin/customers/protected'
const NEEDS = { allOf: [PROTECTED_IDENTITY_PERMISSION] }

function text(form: FormData, key: string): string {
  const value = form.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

async function scope(): Promise<ProtectedIdentityScope> {
  const selected = await requireAdminActionAccess(NEEDS)
  if (!selected.companyId) throw new ProtectedIdentityError('protected_identity_permission_required')
  const access = await requireCompanyOperationalActionAccess(selected.companyId, NEEDS)
  return { companyId: selected.companyId, actorUserId: access.userId }
}

async function run(result: string, work: (scope: ProtectedIdentityScope) => Promise<void>): Promise<never> {
  let query: string
  try {
    await work(await scope())
    query = `ok=${result}`
  } catch (error) { query = `error=${protectedErrorCode(error)}` }
  revalidatePath(PATH)
  redirect(`${PATH}?${query}`)
}

function evidence(form: FormData) {
  const evidenceReference = text(form, 'evidence_reference'), evidenceDate = text(form, 'evidence_date')
  if (!evidenceReference || !/^\d{4}-\d{2}-\d{2}$/.test(evidenceDate)) throw new ProtectedIdentityError('protected_identity_evidence_required')
  return { evidenceReference, evidenceDate }
}

export async function registerProtectedIdentityAction(form: FormData): Promise<void> {
  await run('registered', async own => {
    const reference = text(form, 'customer_ref'), proof = evidence(form)
    // A page opened before the choice existed has no such field and means what it said then: protected population registration.
    const chosen = form.has('protection_class') ? text(form, 'protection_class') : 'population_registration'
    const protectionClass = PROTECTION_CLASSES.find(value => value === chosen)
    if (!protectionClass) throw new ProtectedIdentityError('protected_identity_class_required')
    if (!reference || reference.length > 100) throw new ProtectedIdentityError('protected_identity_customer_not_found')
    const { data, error } = await tenantSelect(own.companyId, 'customers', 'id')
      .eq(isUuid(reference) ? 'id' : 'customer_number', reference).maybeSingle()
    if (error) throw error
    const customerId = (data as { id?: string } | null)?.id
    if (!customerId) throw new ProtectedIdentityError('protected_identity_customer_not_found')
    await registerProtectedIdentity(own, { customerId, protectionClass, ...proof })
  })
}

export async function bindProtectedIdentityAction(form: FormData): Promise<void> {
  await run('bound', async own => {
    const customerId = text(form, 'customer_id'), meteringPointId = text(form, 'metering_point_id')
    if (!isUuid(customerId) || !isUuid(meteringPointId)) throw new ProtectedIdentityError('protected_identity_point_required')
    await bindProtectedIdentity(own, { customerId, meteringPointId, gridCustomerId: text(form, 'grid_customer_id'), ...evidence(form) })
  })
}

export async function revokeProtectedIdentityAction(form: FormData): Promise<void> {
  await run('revoked', async own => {
    const rowId = text(form, 'row_id')
    if (!isUuid(rowId)) throw new ProtectedIdentityError('protected_identity_not_found')
    await revokeProtectedIdentity(own, rowId, text(form, 'reason'))
  })
}

export type RevealState = { value: string | null; error: string | null }
/** The value is returned to the open form only. Nothing is cached, stored or put in the address. */
export async function revealProtectedIdentityAction(_previous: RevealState, form: FormData): Promise<RevealState> {
  try {
    const rowId = text(form, 'row_id')
    if (!isUuid(rowId)) throw new ProtectedIdentityError('protected_identity_not_found')
    return { value: await revealProtectedIdentity(await scope(), rowId), error: null }
  } catch (error) { return { value: null, error: protectedErrorMessage(protectedErrorCode(error)) } }
}
