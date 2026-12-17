'use server'

import { userFacingMessage } from '@/lib/http/userMessage'
import { revalidatePath } from 'next/cache'
import { redirect, unstable_rethrow } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { BATCH2C_AUTOMATION_ACCESS, CONTROL_TOWER_ROW_ACCESS, controlTowerQueueTypeAccess } from '@/lib/operations/automationPermissions'
import { createCasesForBatch2CQueues, readBatch2CQueueItemType, resolveBatch2CQueueItem, runBatch2CPeriodMotor } from '@/lib/operations/batch2cAutomation'

async function resolveCompanyId(admin: Awaited<ReturnType<typeof requireAdminActionAccess>>): Promise<string> {
  const scope = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  if (!scope.companyId) throw new Error('Bolagskoppling saknas.')
  return scope.companyId
}

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim()
}

function revalidate() {
  revalidatePath('/admin/controltower')
  revalidatePath('/admin/operations/automation')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/billing/export-center')
}

function done(status: 'success' | 'error', message: string): never {
  const params = new URLSearchParams({ status, message })
  redirect(`/admin/controltower?${params.toString()}`)
}

export async function runControlTowerPeriodMotorAction(formData: FormData): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BATCH2C_AUTOMATION_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await runBatch2CPeriodMotor({
      companyId,
      actorUserId: admin.userId,
      startMonth: text(formData, 'start_month') || null,
      endMonth: text(formData, 'end_month') || null,
    })
    revalidate()
    done('success', `Periodmotor körd. ${result.gapsCreated} luckor, ${result.outboundRequestsCreated} requests och ${result.casesCreated} driftuppgifter hanterades.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { context: 'control_tower_action', fallback: 'Periodmotorn kunde inte köras.' }))
  }
}

export async function createControlTowerCasesAction(): Promise<void> {
  try {
    const admin = await requireAdminActionAccess(BATCH2C_AUTOMATION_ACCESS)
    const companyId = await resolveCompanyId(admin)
    const result = await createCasesForBatch2CQueues({ companyId, actorUserId: admin.userId })
    revalidate()
    done('success', `${result.casesCreated} nya uppföljningar skapades efter granskning av ${result.queuesScanned} köposter.`)
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { context: 'control_tower_action', fallback: 'Driftuppgifter kunde inte skapas från driftköer.' }))
  }
}

export async function resolveControlTowerQueueItemAction(formData: FormData): Promise<void> {
  try {
    // The queue row's own tenant, authorised for the actor; never the session default.
    const companyId = text(formData, 'company_id')
    if (!companyId) throw new Error('Bolag saknas för driftkön.')
    // Cheap first check: a permission for at least one resolvable queue type in this company.
    await requireCompanyOperationalActionAccess(companyId, CONTROL_TOWER_ROW_ACCESS)
    const claimedQueueType = text(formData, 'queue_type')
    const sourceId = text(formData, 'source_id')
    if (!claimedQueueType || !sourceId) throw new Error('Kötyp eller källa saknas.')
    // H33: the type that decides the permission is the queue row's own type in this company.
    const queueType = await readBatch2CQueueItemType({ companyId, sourceId, claimedQueueType })
    const requirement = controlTowerQueueTypeAccess(queueType)
    if (!requirement) throw new Error('Kötypen kan inte hanteras från driftöversikten.')
    const admin = await requireCompanyOperationalActionAccess(companyId, requirement)
    await resolveBatch2CQueueItem({ companyId, actorUserId: admin.userId, queueType, sourceId })
    revalidate()
    done('success', 'Driftkön markerades som hanterad eller redo för nästa steg.')
  } catch (error) {
    unstable_rethrow(error)
    done('error', userFacingMessage(error, { context: 'control_tower_action', fallback: 'Kön kunde inte uppdateras.' }))
  }
}
