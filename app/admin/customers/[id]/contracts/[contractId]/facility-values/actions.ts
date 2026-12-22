'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import {
  contractFacilityWriteBackNotice,
  keepContractSendFacilityValues,
  confirmedFacilityValues,
  readOpenContractFacilityConflict,
  registerContractSendFacility,
} from '@/lib/customer-contracts/contractFacilityWriteBack'
import { protectedCustomerAccess, RESTRICTED_CUSTOMER_MESSAGE } from '@/lib/customers/protectedIdentity'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

// Plan §11 phase 2: staff decide on the facility values that differ from the site after a
// contract was sent. The confirmed values come from the open conflict row in the database
// (company- and customer-bound), never from the form; the database overwrites only while
// the row still names the current stored value and the same protections (owner decision
// 2026-12-20: a grid-owner verified value and a value after signing may be overwritten this
// way, audited with the reason). Keeping the stored values closes the row; both decisions
// are audited.

const PERMISSION = ['contracts.write']
const GONE = 'Uppgifterna har redan hanterats eller ändrats. Kontrollera anläggningen på kundkortet.'
const FAILED = 'Beslutet kunde inte sparas. Försök igen eller uppdatera anläggningen på kundkortet.'

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

async function scope(formData: FormData) {
  const customerId = field(formData, 'customer_id')
  const contractId = field(formData, 'contract_id')
  const issueId = field(formData, 'issue_id')
  if (!isUuid(customerId) || !isUuid(contractId) || !isUuid(issueId)) {
    throw new Error('customer_id, contract_id och issue_id krävs')
  }
  const guard = await requireAdminActionAccess(PERMISSION)
  const { companyId } = await loadCustomerTenantContext(customerId, guard)
  await assertContractTenant({ companyId, customerId, contractId })
  // Re-resolved in the customer's company: a permission held elsewhere never counts here.
  const scoped = await requireCompanyOperationalActionAccess(companyId, PERMISSION)
  // R19. The values are the customer's address and facility; the page shows them only with the permission.
  if (await protectedCustomerAccess({ companyId, actorUserId: scoped.userId, customerId, subject: 'document' }) === 'denied') {
    throw new Error(RESTRICTED_CUSTOMER_MESSAGE)
  }
  return { companyId, customerId, contractId, issueId, actorUserId: scoped.userId }
}

function signaturePage(customerId: string, contractId: string, kind: 'notice' | 'warning', message: string): string {
  return `/admin/customers/${customerId}/contracts/${contractId}/signature?${kind}=${encodeURIComponent(message)}`
}

export async function confirmContractFacilityValuesAction(formData: FormData) {
  const s = await scope(formData)
  let target: string
  try {
    const conflict = await readOpenContractFacilityConflict(s)
    if (!conflict || !conflict.conflicts.length) {
      target = signaturePage(s.customerId, s.contractId, 'warning', GONE)
    } else {
      const values = confirmedFacilityValues(conflict.conflicts)
      const result = await registerContractSendFacility({
        companyId: s.companyId,
        customerId: s.customerId,
        contractId: s.contractId,
        actorUserId: s.actorUserId,
        facility: null,
        values,
        confirmIssueId: conflict.issueId,
      })
      if (result.status === 'failed' && result.code === 'confirmation_not_found') {
        target = signaturePage(s.customerId, s.contractId, 'warning', GONE)
      } else if (result.status === 'done' && result.conflicts.length && result.issueId) {
        // The stored value changed meanwhile: a new decision is needed on the new values.
        const params = new URLSearchParams({ issue: result.issueId, notice: GONE })
        target = `/admin/customers/${s.customerId}/contracts/${s.contractId}/facility-values?${params.toString()}`
      } else {
        const message = contractFacilityWriteBackNotice(result) ?? 'Anläggningsuppgifterna är bekräftade.'
        target = signaturePage(s.customerId, s.contractId, result.status === 'done' && !result.refused.length ? 'notice' : 'warning', message)
      }
    }
    revalidatePath(`/admin/customers/${s.customerId}`)
  } catch (error) {
    unstable_rethrow(error)
    console.error('[contracts] facility confirm failed', { companyId: s.companyId, contractId: s.contractId })
    target = signaturePage(s.customerId, s.contractId, 'warning', databaseRefusal(error)?.message ?? FAILED)
  }
  redirect(target)
}

export async function keepContractFacilityValuesAction(formData: FormData) {
  const s = await scope(formData)
  let target: string
  try {
    const result = await keepContractSendFacilityValues(s)
    target = result.status === 'kept'
      ? signaturePage(s.customerId, s.contractId, 'notice', 'Anläggningens sparade uppgifter behålls. Avtalets uppgifter sparades inte på anläggningen.')
      : signaturePage(s.customerId, s.contractId, 'warning', GONE)
    revalidatePath(`/admin/customers/${s.customerId}`)
  } catch (error) {
    unstable_rethrow(error)
    console.error('[contracts] facility keep failed', { companyId: s.companyId, contractId: s.contractId })
    target = signaturePage(s.customerId, s.contractId, 'warning', databaseRefusal(error)?.message ?? FAILED)
  }
  redirect(target)
}
