'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { ENERGY_SHARING_PERMISSION } from '@/lib/ediel/energySharing/manualCases'
import { isUuid } from '@/lib/validation/uuid'

const route = '/admin/ediel/energy-sharing'
export async function savePairReview(form: FormData) {
  const value = (key: string) => String(form.get(key) ?? '').trim()
  const access = await requireAdminActionAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const companyId = await requireOperationalCompanyId(access.userId)
  if (access.companyId !== companyId || value('companyId') !== companyId) redirect(route+'?error=energy_sharing_forbidden')
  const ids = ['caseId','inputPointId','outputPointId'].map(value)
  if (!ids.every(isUuid) || !['true','false'].includes(value('revoked'))) redirect(route+'?error=energy_sharing_review_invalid')
  const revoked = value('revoked') === 'true'
  const details = revoked ? { reviewId: value('reviewId') } : {
    share: value('share').replace(',','.'),
    validFrom: value('validFrom'), validTo: value('validTo') || null,
    networkStart: value('networkStart'), requestDay: value('requestDay'),
    checks: Object.fromEntries(['GD1','GD2','GD3','GD4','GD5','GD6'].map(key => [key,value(key)==='yes'])),
  }
  const client = await createSupabaseServerClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user || user.id !== access.userId) redirect(route+'?error=energy_sharing_forbidden')
  const {data,error} = await client.rpc('gridex_record_energy_sharing_pair_v1' as never, {
    p_company_id:companyId, p_case_id:ids[0], p_input_point_id:ids[1], p_output_point_id:ids[2],
    p_review:{ ...details, decisionReason:value('decisionReason'), evidenceReference:value('evidenceReference'), revoked },
  } as never)
  if (error || !data) {
    const code = ['energy_sharing_forbidden','energy_sharing_review_dates','energy_sharing_review_missing'].find(key => error?.message===key)
    redirect(route+'?error='+(code ?? 'energy_sharing_review_invalid'))
  }
  revalidatePath(route)
  redirect(route+'?ok=1')
}
