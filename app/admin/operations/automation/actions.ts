'use server'

import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { BATCH2B_AUTOMATION_ACCESS, BATCH2C_AUTOMATION_ACCESS, BILLING_BLOCKER_ACCESS } from '@/lib/operations/automationPermissions'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { runBatch2BAutomation, createBillingBlockerCasesForCompany } from '@/lib/operations/batch2bAutomation'
import { createCasesForBatch2CQueues, runBatch2CPeriodMotor } from '@/lib/operations/batch2cAutomation'
import { userFacingMessage } from '@/lib/http/userMessage'

async function resolveCompanyId(admin: Awaited<ReturnType<typeof requireAdminActionAccess>>): Promise<string> {
  const scope = await resolveAdminSelectedCompanyReadScope(admin)
  if (!scope.companyId) throw new Error('Bolagskoppling saknas.')
  return scope.companyId
}

function text(formData: FormData, key: string): string | null {
  const value = String(formData.get(key) ?? '').trim()
  return value || null
}

function revalidate() {
  revalidatePath('/admin/operations/automation')
  revalidatePath('/admin/operations/perioder')
  revalidatePath('/admin/controltower')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/customer-info-requests')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/billing/export-center')
}

function done(status: 'success' | 'error', message: string): never {
  const params = new URLSearchParams({ status, message })
  redirect(`/admin/operations/automation?${params.toString()}`)
}

export async function runBatch2BAutomationAction(): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BATCH2B_AUTOMATION_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await runBatch2BAutomation({ companyId, actorUserId: admin.userId })
    revalidate()
    if (result.billingBlockerFailures) {
      done('error', `Automation körd. ${result.casesCreated} driftuppgifter skapades. ${result.billingBlockerFailures} faktureringsrader behöver följas upp igen.`)
    }
    done('success', `Automation körd. ${result.requestsCreated} requests, ${result.casesCreated} driftuppgifter och ${result.blockersFound} blockerare hanterades.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { fallback: 'Automation kunde inte köras.', context: 'admin-automation' }))
  }
}

export async function runBatch2CPeriodMotorAction(formData: FormData): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BATCH2C_AUTOMATION_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await runBatch2CPeriodMotor({
      companyId,
      actorUserId: admin.userId,
      startMonth: text(formData, 'start_month'),
      endMonth: text(formData, 'end_month'),
    })
    revalidate()
    done('success', `Periodmotor körd för ${result.periodsChecked.length} perioder. ${result.gapsCreated} luckor, ${result.outboundRequestsCreated} requests och ${result.casesCreated} driftuppgifter hanterades.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { fallback: 'Periodmotorn kunde inte köras.', context: 'admin-automation' }))
  }
}

export async function createBillingBlockerCasesAction(): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BILLING_BLOCKER_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await createBillingBlockerCasesForCompany({ companyId, actorUserId: admin.userId })
    revalidate()
    if (result.failed) {
      done('error', `${result.casesCreated} driftuppgifter skapades. ${result.failed} faktureringsrader behöver följas upp igen.`)
    }
    done('success', `${result.casesCreated} driftuppgifter skapades för ${result.blockersFound} blockerade export-/underlagsrader.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { fallback: 'Driftuppgifter kunde inte skapas.', context: 'admin-automation' }))
  }
}

export async function createBatch2CQueueCasesAction(): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BATCH2C_AUTOMATION_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await createCasesForBatch2CQueues({ companyId, actorUserId: admin.userId })
    revalidate()
    done('success', `${result.casesCreated} nya uppföljningar skapades efter granskning av ${result.queuesScanned} köposter.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { fallback: 'Driftköer kunde inte kopplas till driftuppgifter.', context: 'admin-automation' }))
  }
}
