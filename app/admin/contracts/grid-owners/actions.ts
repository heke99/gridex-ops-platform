'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireCompanyOperationalActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

const base = '/admin/contracts/grid-owners'
export async function confirmAgreementParty(companyId: string, agreementId: string, revision: number, page: number, form: FormData) {
  const admin = await requireCompanyOperationalActionAccess(companyId, { allOf: ['contracts.read', 'contracts.write'] })
  if (!companyId || admin.companyId !== companyId || !admin.permissions.includes('contracts.write')) {
    throw Error('Välj rätt bolag och kontrollera att du får ändra avtal.')
  }
  const kind = form.get('kind')
  const name = form.get('name')
  const back = base + '?page=' + (Number.isSafeInteger(page) && page > 0 ? page : 1)
  if ((kind !== 'party' && kind !== 'agent') || typeof name !== 'string' || name.trim().length < 1 ||
      name.trim().length > 200 || form.get('checked') !== 'yes' || !Number.isSafeInteger(revision)) {
    redirect(back + '&result=missing')
  }
  const { data, error } = await supabaseService.rpc('gridex_confirm_grid_owner_party_v1', {
    p_company_id: companyId, p_actor_user_id: admin.userId, p_agreement_id: agreementId, p_revision: revision,
    p_kind: kind, p_name: name.trim(), p_original_checked: true,
  })
  if (error || data !== 'confirmed') redirect(back + '&result=failed')
  revalidatePath(base)
  revalidatePath('/admin/agreements/grid-owners')
  redirect(back + '&result=saved')
}
