'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantUpdate } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'

export async function switchPortalAccountAction() {
  const supabase = await createSupabaseServerClient()
  const result = await supabase.auth.signOut({ scope: 'local' }).catch(() => null)

  if (!result || result.error) redirect('/portal?konto=byte-misslyckades')
  redirect('/login?next=%2Fportal')
}

/** Gör den valda kopplingen till den senast aktiverade. Portalens sidor och databasfunktioner läser samma ordning. */
export async function choosePortalCompanyAction(formData: FormData) {
  const companyId = formData.get('company_id')
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=%2Fportal')
  if (typeof companyId !== 'string' || !isUuid(companyId)) redirect('/portal?bolag=ej-bytt')

  const now = new Date().toISOString()
  const { data, error } = await tenantUpdate(companyId, 'customer_portal_accounts', { activated_at: now, updated_at: now })
    .eq('user_id', user.id)
    .eq('is_active', true)
    .eq('status', 'active')
    .select('id')
  if (error || !data?.length) redirect('/portal?bolag=ej-bytt')
  revalidatePath('/portal', 'layout')
  redirect('/portal')
}
