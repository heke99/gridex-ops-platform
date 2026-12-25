'use server'

import { revalidatePath } from 'next/cache'
import { isPlatformAdminContext } from '@/lib/admin/guards'
import { requireEdielCompanyWriteActionAccess } from '@/lib/ediel/actionAccess'
import { portalValidationReportStorageRows } from '@/lib/ediel/portal/parsePortalValidationReport'
import { supabaseService } from '@/lib/supabase/service'

function formString(value: FormDataEntryValue | null): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/** Samma svar för ett id i ett annat bolag som för ett id som inte finns. */
async function requireOwnReference(table: 'ediel_messages' | 'ediel_test_runs', id: string | null, companyId: string) {
  if (!id) return
  const { data, error } = await supabaseService.from(table).select('id').eq('id', id).eq('company_id', companyId).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Meddelandet eller testkörningen hittades inte i valt bolag.')
}

export async function importPortalValidationFeedbackAction(formData: FormData) {
  const requestedCompanyId = formString(formData.get('companyId'))
  const access = await requireEdielCompanyWriteActionAccess(requestedCompanyId)
  // Plattformens administratör får lämna bolaget tomt. En handläggares rapport hör alltid till ett bolag.
  const companyId = requestedCompanyId ?? (isPlatformAdminContext(access.context) ? null : access.companyId)
  const edielMessageId = formString(formData.get('edielMessageId'))
  const testRunId = formString(formData.get('testRunId'))
  const rawReport = formString(formData.get('rawReport'))
  if (!rawReport) throw new Error('Klistra in portalrapporten först.')

  const rows = portalValidationReportStorageRows({
    rawReport,
    companyId,
    edielMessageId,
    testRunId,
  }).map((row) => ({ ...row, created_by: access.context.userId }))

  if (rows.length === 0) throw new Error('Portalrapporten innehöll inga tolkbara steg.')

  if (companyId) {
    await requireOwnReference('ediel_messages', edielMessageId, companyId)
    await requireOwnReference('ediel_test_runs', testRunId, companyId)
  }

  const { error } = await supabaseService.from('ediel_portal_validation_feedback').insert(rows)
  if (error) throw error

  revalidatePath('/admin/ediel/portal-feedback')
  revalidatePath('/admin/ediel/automation')
}
