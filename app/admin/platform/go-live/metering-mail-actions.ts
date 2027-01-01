'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { meteringMailRpc } from '@/lib/metering/mailRequest/store'
import { isUuid } from '@/lib/validation/uuid'

/** Samma val som på kundkortet. Databasen kräver superadmin och sparar vem som ändrade. */
export async function setCompanyMeteringMailAction(companyId: string, form: FormData) {
  if (!isUuid(companyId)) throw Error('metering_mail_company_required')
  const { userId } = await requirePlatformAdminActionAccess()
  const choice = form.getAll('enabled').map(String)
  let outcome = 'matmejl-oklart'
  if (choice.length === 1 && ['on', 'off'].includes(choice[0])) try {
    const enabled = choice[0] === 'on'
    if (await meteringMailRpc<boolean>('gridex_metering_mail_set_sending_v1',
      { p_company_id: companyId, p_actor_user_id: userId, p_enabled: enabled }) === enabled) outcome = enabled ? 'matmejl-pa' : 'matmejl-av'
  } catch {
    // Sidan läser om vad som gäller.
  }
  const path = '/admin/platform/go-live/' + companyId
  revalidatePath(path)
  redirect(path + '?beslut=' + outcome + '#matvardesmejl')
}
