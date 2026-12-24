'use server'

import { revalidatePath } from 'next/cache'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

type ContactResult = { ok: boolean, message: string }

export async function saveOperationsContact(companyId: string, _previous: ContactResult | null, form: FormData): Promise<ContactResult> {
  const { userId } = await requirePlatformAdminActionAccess()
  const contactId = String(form.get('contact_id') ?? '')
  if (!isUuid(companyId) || !isUuid(contactId)) return { ok: false, message: 'Välj bolag och driftkontakt igen.' }
  const { data, error } = await supabaseService.rpc('gridex_admin_set_operations_contact_v1', {
    p_company_id: companyId, p_actor_user_id: userId, p_contact_user_id: contactId,
  })
  if (error?.message === 'operations_contact_super_admin_required') {
    return { ok: false, message: 'Endast en superadministratör kan välja driftkontakt.' }
  }
  if (error?.code === '22023') {
    return { ok: false, message: 'Välj en aktiv användare med en egen e-postadress i bolaget.' }
  }
  if (error || data?.id !== contactId) {
    return { ok: false, message: 'Driftkontakten kunde inte sparas. Ladda om sidan och försök igen.' }
  }
  revalidatePath('/admin/companies/' + companyId)
  revalidatePath('/admin/ediel/ny-elhandlare')
  return { ok: true, message: data.canWrite ? 'Driftkontakten har sparats.'
    : 'Driftkontakten har sparats. Personen saknar fortfarande behörigheten communication.write.' }
}
