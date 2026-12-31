'use server'
// Ett nekat byte skickas igen som ett nytt ärende med ett nytt meddelande. Uppgifterna läses på nytt från kunden,
// anläggningen, avtalet och fullmakten. Handläggaren rättar dem där och skriver aldrig meddelandet själv.
import { redirect, unstable_rethrow } from 'next/navigation'
import { createSupplierSwitchRequestAction } from '@/app/admin/customers/[id]/actions'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { confirmFirstZ03Resend, readFirstZ03ResendState } from '@/lib/ediel/production/firstZ03Consent'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { userFacingMessage } from '@/lib/http/userMessage'
import { findOpenSupplierSwitchRequestForSite, getSupplierSwitchRequestById } from '@/lib/operations/db'
import { switchRejectedByAck } from '@/lib/operations/types'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'

export type ResendResult = { error: string } | null

export async function resendRejectedSwitchAction(_previous: ResendResult, form: FormData): Promise<ResendResult> {
  try {
    const guard = await requireAdminActionAccess([MASTERDATA_PERMISSIONS.WRITE])
    const id = form.get('switchRequestId'), start = form.get('requested_start_date')
    if (typeof id !== 'string' || !id) return { error: 'Ärendet saknas. Läs in sidan på nytt.' }
    if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return { error: 'Välj en startdag.' }
    const supabase = await createSupabaseServerClient()
    const rejected = await getSupplierSwitchRequestById(supabase, id)
    if (!rejected) return { error: 'Ärendet hittades inte.' }
    const companyId = await assertCompanyAccessForGuard(rejected.company_id, guard)
    if (!switchRejectedByAck(rejected) || rejected.lifecycle_blocked || rejected.paused_at) {
      return { error: 'Bara ett ärende som nätägaren har nekat kan skickas igen. Läs in sidan på nytt.' }
    }
    const scope = { customerId: rejected.customer_id, siteId: rejected.site_id, companyId }
    let current = await findOpenSupplierSwitchRequestForSite(supabase, scope)
    if (!current) {
      // Även ett slutfört, avbrutet eller nekat senare ärende gör det här svaret gammalt.
      const later = await tenantSelect(companyId, 'supplier_switch_requests', 'id').eq('customer_id', rejected.customer_id)
        .eq('site_id', rejected.site_id).neq('id', rejected.id).gte('created_at', rejected.created_at).limit(1)
      if (later.error) throw later.error
      if (!Array.isArray(later.data) || later.data.length) {
        return { error: 'Det finns ett senare ärende för anläggningen. Öppna det i stället. Inget har skickats.' }
      }
      const contractId = rejected.customer_contract_id ?? rejected.contract_id
      if (!contractId || (rejected.contract_id && rejected.contract_id !== contractId)) {
        return { error: 'Det nekade ärendet saknar ett bestämt avtal. Starta bytet från kundkortet.' }
      }
      // Bolagets första kund: en ny anmälan kräver ett uttryckligt ja, ett per nekat svar. Aldrig automatiskt.
      const first = await readFirstZ03ResendState(companyId, rejected.id)
      if (first === 'used') return { error: 'En ny anmälan har redan skickats efter det här svaret. Öppna det senaste ärendet.' }
      if (first === 'confirm') {
        if (form.get('confirm_first_resend') !== 'yes') {
          return { error: 'Det här är bolagets första kund. En superadmin måste bekräfta den nya anmälan i rutan ovanför knappen.' }
        }
        await confirmFirstZ03Resend(companyId, rejected.id)
      }
      const input = new FormData()
      input.set('contract_id', contractId)
      input.set('customer_id', rejected.customer_id)
      input.set('site_id', rejected.site_id)
      input.set('request_type', rejected.request_type)
      input.set('requested_start_date', start)
      // Samma väg, spärrar och kontroller som när bytet startas från kundkortet.
      await createSupplierSwitchRequestAction(input)
      current = await findOpenSupplierSwitchRequestForSite(supabase, scope)
    }
    if (!current) return { error: 'Inget har skickats. Öppna kundkortet och se vilka uppgifter som saknas.' }
    redirect(`/admin/operations/switches/${current.id}`)
  } catch (error) {
    unstable_rethrow(error)
    return { error: userFacingMessage(error, { context: 'supplier_switch_resend_rejected', known: { first_z03_confirmation_unverified: 'Bekräftelsen sparades inte. Bara en superadmin kan bekräfta. Inget har skickats.' },
      fallback: 'Ärendet kunde inte skickas igen. Försök igen.' }) }
  }
}
