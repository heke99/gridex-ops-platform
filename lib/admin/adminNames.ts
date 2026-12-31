import 'server-only'
import { tenantDb } from '@/lib/supabase/tenantDb'

/** Names for showing who made a shared platform decision. Never the id. A missing
 * name must not hide the decision itself. */
export async function readAdminNames(ids:readonly string[],companyId:string|null|undefined,currentUserId?:string) {
  const wanted=[...new Set(ids)]
  const names=new Map<string,string>()
  if (companyId && wanted.length) {
    // Unscoped: user_profiles has no company_id, and the platform administrator who
    // decided does not belong to the selected company.
    const {data,error}=await tenantDb(companyId).unscoped().from('user_profiles').select('id,full_name,email').in('id',wanted)
    if (!error) for (const row of data ?? []) {
      const name=row.full_name?.trim() || row.email?.trim()
      if (name) names.set(row.id,name)
    }
  }
  return (id:string)=>names.get(id) ?? (id===currentUserId ? 'dig' :
    companyId ? 'en administratör (namnet kunde inte hämtas)' : 'en administratör (välj ett bolag för att se namnet)')
}
