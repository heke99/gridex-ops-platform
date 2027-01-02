'use server'
import { adminProblem } from '@/lib/admin/adminProblem'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { normalizeSwedishOrganizationNumber } from '@/lib/legal/tenantLegalProfile'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { getCompanyById } from '@/lib/tenant/governance'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'

// First registration only. No submitted supplier ID, name or address can
// change another company's record or the shared counterparty register.
export async function registerOwnSupplierAction(form: FormData) {
  const { userId } = await requirePlatformAdminActionAccess()
  const id = String(form.get('company_id') ?? '').trim()
  if (!id) throw new Error('Välj bolag först.')
  const companyId = await assertUserCanOperateCompany(userId, id)
  const company = await getCompanyById(companyId)
  if (!company || company.id !== id) throw new Error('Bolaget kunde inte bekräftas.')
  const path = `/admin/companies/${companyId}`
  function fail(message: string): never {
    redirect(`${path}?error=${encodeURIComponent(message)}#own-supplier`)
  }
  if (company.status !== 'active' || company.actor_role !== 'supplier' || !company.name?.trim()) {
    fail('Kontrollera att bolaget är aktivt och registrerat som elhandlare.')
  }
  let orgNumber: string
  try {
    orgNumber = normalizeSwedishOrganizationNumber(company.org_number ?? '')
    if (!orgNumber || normalizeSwedishOrganizationNumber(String(form.get('confirm_org_number') ?? '')) !== orgNumber) {
      orgNumber = ''
    }
  } catch {
    orgNumber = ''
  }
  if (!orgNumber) fail('Kontrollera organisationsnumret mot bolagets sparade uppgifter.')
  const existing = await tenantSelect(companyId, 'electricity_suppliers', 'id').eq('is_own_supplier', true).limit(1)
  if (existing.error) fail(adminProblem('GX-COMPANIES-D38', 'Den egna leverantören kunde inte kontrolleras. Försök igen.'))
  if (existing.data?.length) fail('Bolaget har redan en egen leverantör. Kontrollera leverantörsregistret.')
  // The unique company indexes also protect two concurrent submissions.
  const { error } = await tenantInsert(companyId, 'electricity_suppliers', {
    name: company.name.trim(), org_number: orgNumber, is_active: true, is_own_supplier: true,
    created_by: userId, updated_by: userId,
  })
  if (error) fail(error.code === '23505'
    ? 'Det finns redan en leverantör för bolaget med dessa uppgifter. Kontrollera leverantörsregistret.'
    : adminProblem('GX-COMPANIES-D39', 'Leverantören kunde inte registreras. Kontrollera bolagets uppgifter och försök igen.', 'input'))
  revalidatePath(path)
  revalidatePath('/admin/electricity-suppliers')
  redirect(`${path}?success=${encodeURIComponent('Bolaget är registrerat som egen elleverantör. Ladda om kundkortet innan du startar bytet.')}#own-supplier`)
}
