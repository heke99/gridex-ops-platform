import { requireAdminPageAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'

// The staff guard protects the shell. Only a named grant can authorize reading,
// including when the staff guard admits a platform administrator.
export async function archiveContext() {
  const { companyId, userId } = await requireAdminPageAccess({ allOf: [] })
  if (!companyId || !userId) return null
  try {
    if (await requireOperationalCompanyId(userId) !== companyId) return null
    const db = await createSupabaseServerClient()
    const { data, error } = await db.rpc('gridex_metering_archive_access_v1', { p_company_id: companyId })
    if (error || data?.companyId !== companyId || typeof data.owner !== 'boolean' || typeof data.canRead !== 'boolean') return null
    return { companyId, userId, owner: data.owner as boolean, canRead: data.canRead as boolean }
  } catch {
    return null
  }
}
