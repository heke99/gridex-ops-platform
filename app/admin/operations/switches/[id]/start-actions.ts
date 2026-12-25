'use server'
// r4456: NY.12, Z03L-SANDFONSTER
import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { enqueueSupplierSwitchAutomation } from '@/lib/customer-operations/automation'
import { ensureSupplierSwitchRequestForReadySite } from '@/lib/customer-operations/supplierSwitchOrchestration'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { getSupplierSwitchRequestById } from '@/lib/operations/db'
import { reviseExpiredSwitchStart } from '@/lib/operations/retrySwitchStart'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { supabaseService } from '@/lib/supabase/service'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'

export async function confirmSwitchStart(_previous:string, form:FormData) {
  const guard = await requireAdminActionAccess({allOf:['switching.write','contracts.write']})
  const id = form.get('id'), date = form.get('date'), previous = form.get('previous')
  const failed = 'Datumet kunde inte sparas. Kontrollera kundens val, datumet och om bytet redan påbörjats.'
  if (typeof id !== 'string' || !isUuid(id) || typeof date !== 'string' || typeof previous !== 'string'
      || form.get('confirmed')!=='on') return failed
  let saved = false
  try {
    const request = await getSupplierSwitchRequestById(await createSupabaseServerClient(),id)
    if (!request) return failed
    const companyId = await assertCompanyAccessForGuard(request.company_id,guard)
    const scope = {companyId,customerId:request.customer_id,actorUserId:guard.userId}
    if (await protectedCustomerAccess({...scope,subject:'case'}) === 'denied') return failed
    saved = await reviseExpiredSwitchStart(supabaseService,request,{actorUserId:guard.userId,date,previous})
    if (!saved) return failed
    const result = await ensureSupplierSwitchRequestForReadySite({...scope,siteId:request.site_id,
      meteringPointId:request.metering_point_id,expectedRequestId:id,requestedStartDate:date,
      source:'switch_start_confirmation',automationOrigin:'switch_start_confirmation',automationKey:id,
      context:{contractId:request.contract_id ?? request.customer_contract_id}})
    revalidatePath(`/admin/customers/${request.customer_id}`)
    revalidatePath(`/admin/operations/switches/${id}`)
    if (!result.ok || !result.request || result.blockers.length) return 'Datumet har sparats. Bytet kräver fler kontroller.'
    // The job that met the passed window has ended, so the switch needs a new one to be sent.
    const job = await enqueueSupplierSwitchAutomation({...scope,siteId:request.site_id,
      meteringPointId:result.meteringPoint?.id ?? request.metering_point_id,source:'switch_start_confirmation',
      payloadContext:{supplier_switch_request_id:id,contract_id:request.contract_id ?? request.customer_contract_id,
        customer_id:request.customer_id,customer_site_id:request.site_id,site_id:request.site_id,
        metering_point_id:result.meteringPoint?.id ?? request.metering_point_id,requested_start_date:result.requestedStartDate,
        source:'switch_start_confirmation',idempotency_context:`supplier_switch_reconcile:${id}`}})
    return job.redirectedToManualFacilityRequest ? 'Datumet har sparats. Bytet kräver fler kontroller.'
      : 'Datumet har sparats och bytet ligger i kön.'
  } catch {
    return saved ? 'Datumet har sparats. Kör kontrollen av bytet igen.' : failed
  }
}
