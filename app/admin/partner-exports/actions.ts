'use server'

// Beslut om en rad som fakturapartnern har avvisat. Bolaget kommer från exporten, aldrig från formuläret, och
// behörigheten prövas i just det bolaget.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requireCompanyScopedActionAccess } from '@/lib/admin/guards'
import { RejectedExportRefused, settleRejectedPartnerExport } from '@/lib/billing/rejectedPartnerExport'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/partner-exports'
const PERMISSION = ['partner_exports.write']

function text(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function done(code: string): never {
  redirect(`${PAGE}?decision=${encodeURIComponent(code)}`)
}

export async function settleRejectedPartnerExportAction(formData: FormData): Promise<void> {
  const context = await requireAdminActionAccess(PERMISSION)
  const exportId = text(formData, 'export_id'), action = text(formData, 'action')
  if (!isUuid(exportId) || (action !== 'release' && action !== 'cancel')) done('rejected_export_invalid')
  const scope = await resolveAdminTenantReadScope(context)
  const supabase = await createSupabaseServerClient()
  let query = supabase.from('partner_exports').select('company_id').eq('id', exportId)
  if (scope.companyId) query = query.eq('company_id', scope.companyId)
  const { data: row, error } = await query.maybeSingle()
  if (error) throw error
  if (!row?.company_id) done('rejected_export_not_found')
  await requireCompanyScopedActionAccess(row.company_id, PERMISSION)
  try {
    await settleRejectedPartnerExport({ companyId: row.company_id, exportId, actorUserId: context.userId, action,
      reason: text(formData, 'reason'), partnerChecked: formData.get('partner_checked') === 'yes' })
  } catch (failure) {
    if (!(failure instanceof RejectedExportRefused)) throw failure
    done(failure.code)
  }
  for (const path of [PAGE, '/admin/billing']) revalidatePath(path)
  done(action)
}
