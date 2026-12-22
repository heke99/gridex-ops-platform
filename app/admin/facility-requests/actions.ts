'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, isPlatformAdminContext } from '@/lib/admin/guards'
import { assertUserCanOperateCompany, requireOperationalCompanyId } from '@/lib/tenant/scope'
import { supabaseService } from '@/lib/supabase/service'
import { markFacilityLookupSentManually } from '@/lib/facility/facilityLookupWorkflow'
import { completeFacilityLookupAndRunNextSteps } from '@/lib/customer-operations/facilityResponseOrchestrator'
import { facilityIdFromInput, facilityIdInputIssue } from '@/lib/identity/gsrn'
import { facilityConflictMessage } from '@/lib/facility/facilityConflict'

function value(formData: FormData, key: string): string | null {
  const raw = formData.get(key)
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed.length > 0 ? trimmed : null
}

function required(formData: FormData, key: string, label: string): string {
  const raw = value(formData, key)
  if (!raw) throw new Error(`${label} saknas.`)
  return raw
}

async function resolveCompanyForRequest(requestId: string, guard: Awaited<ReturnType<typeof requireAdminActionAccess>>): Promise<string> {
  const { data, error } = await supabaseService
    .from('grid_owner_information_requests')
    .select('company_id')
    .eq('id', requestId)
    .maybeSingle()
  if (error) throw error
  const companyId = (data as { company_id?: string | null } | null)?.company_id ?? null
  if (!companyId) throw new Error('Anläggningsbegäran saknar bolagskoppling.')
  if (!isPlatformAdminContext(guard)) {
    const scopedCompanyId = guard.companyId === undefined ? await requireOperationalCompanyId(guard.userId) : guard.companyId
    if (scopedCompanyId !== companyId) {
      throw new Error('Du saknar åtkomst till bolagets anläggningsbegäran.')
    }
  }
  return assertUserCanOperateCompany(guard.userId, companyId)
}

export async function markFacilityLookupSentManuallyAction(formData: FormData) {
  const guard = await requireAdminActionAccess(['customers.write'])
  const requestId = required(formData, 'request_id', 'Anläggningsbegäran')
  const companyId = await resolveCompanyForRequest(requestId, guard)
  const channel = (value(formData, 'manual_channel') ?? 'portal') as 'email' | 'phone' | 'portal' | 'other'
  await markFacilityLookupSentManually({
    companyId,
    requestId,
    actorUserId: guard.userId,
    manualChannel: ['email', 'phone', 'portal', 'other'].includes(channel) ? channel : 'other',
    note: value(formData, 'note'),
  })
  revalidatePath('/admin/facility-requests')
}

export async function completeFacilityLookupAction(formData: FormData) {
  const guard = await requireAdminActionAccess(['customers.write'])
  const requestId = required(formData, 'request_id', 'Anläggningsbegäran')
  const companyId = await resolveCompanyForRequest(requestId, guard)
  const facilityId = facilityIdFromInput(value(formData, 'facility_id'))
  const meteringPointId = facilityIdFromInput(value(formData, 'metering_point_id'))
  const issue = facilityIdInputIssue(facilityId) ?? facilityIdInputIssue(meteringPointId, 'Mätpunkts-ID')
  if (issue) redirect(`/admin/facility-requests?error=${encodeURIComponent(issue)}`)
  const completion = await completeFacilityLookupAndRunNextSteps({
    companyId,
    requestId,
    actorUserId: guard.userId,
    source: 'manual',
    facilityId,
    meteringPointId,
    gridAreaCode: value(formData, 'grid_area_code'),
    priceAreaCode: value(formData, 'price_area_code'),
    note: value(formData, 'note'),
    rawPayload: {
      entered_from: 'admin_facility_requests_page',
      note: value(formData, 'note'),
    },
  })
  revalidatePath('/admin/facility-requests')
  // A conflict is a normal answer, not an exception: nothing was saved, so staff must be told.
  if (completion?.ok === false) {
    redirect(`/admin/facility-requests?error=${encodeURIComponent(facilityConflictMessage(completion.blockerCode))}`)
  }
}
