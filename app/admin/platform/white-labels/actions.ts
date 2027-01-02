'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Only platform superadmins may attach or detach a tenant. The RPC re-checks
// gridex_user_is_platform_admin(), locks the company row and writes audit_logs.
export async function assignCompanyToWhiteLabelAction(formData: FormData) {
  await requirePlatformAdminActionAccess()
  const companyId = String(formData.get('company_id') ?? '')
  const platformRaw = String(formData.get('white_label_platform_id') ?? '')
  if (!UUID.test(companyId)) throw new Error('Välj ett bolag.')
  if (platformRaw && !UUID.test(platformRaw)) throw new Error('Ogiltig plattform.')

  const supabase = await createSupabaseServerClient()
  // Formuläret skickar plattformen som visades. Har någon annan hunnit ändra den nekas flytten.
  const expected = formData.get('expected_white_label_platform_id')
  if (expected !== null && expected !== '' && !UUID.test(String(expected))) throw new Error('Ogiltig plattform.')
  const { error } = expected === null
    ? await supabase.rpc('gridex_assign_company_to_whitelabel', {
      p_company_id: companyId,
      p_white_label_platform_id: platformRaw || null,
    })
    : await (supabase as unknown as { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }> })
      .rpc('gridex_assign_company_to_whitelabel_checked_v1', {
        p_company_id: companyId,
        p_white_label_platform_id: platformRaw || null,
        p_expected_white_label_platform_id: String(expected) || null,
      })
  if (error?.message.includes('white_label_assignment_changed')) {
    throw new Error(adminProblem('GX-PLATFORM-F154', 'Bolagets plattform har ändrats sedan sidan öppnades. Läs in sidan igen och kontrollera innan du flyttar bolaget.', 'verify'))
  }
  if (error) throw new Error(error.message)

  revalidatePath('/admin/platform/white-labels')
}
