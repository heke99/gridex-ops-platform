import 'server-only'
import { supabaseService } from '@/lib/supabase/service'

// Effective permissions of one user inside exactly one company. Uses the company-scoped RPC
// (company roles only grant inside their own company; denies apply per company), never the
// cross-company aggregate in getUserPermissions.
export async function getUserPermissionsInCompany(userId: string, companyId: string): Promise<string[]> {
  const { data, error } = await supabaseService.rpc('gridex_get_user_permissions_in_company', {
    p_user_id: userId,
    p_company_id: companyId,
  })
  if (error) throw error
  return Array.isArray(data) ? data.filter((key): key is string => typeof key === 'string') : []
}
