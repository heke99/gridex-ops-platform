'use server'

import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import { adminProblem } from '@/lib/admin/adminProblem'
import { isPlatformAdminContext, requireAdminActionAccess } from '@/lib/admin/guards'
import { CUSTOMER_MOVE_OUT_REGISTER_PERMISSION, MASTERDATA_PERMISSIONS } from '@/lib/admin/masterdataPermissions'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { supabaseService } from '@/lib/supabase/service'
import { currentStockholmCalendarDate, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'
import { saveCustomerSiteAction } from './actions'
import { IDLE_CUSTOMER_ACTION_STATE, type CustomerActionState } from './customer-action-state'
import { closeCustomerLifecycleAction } from './profile-actions'

function reject(message: string): CustomerActionState {
  return { status: 'error', message }
}

// Only build the fields needed by the two existing writers. In particular,
// no site edits, general termination, or override of a confirmed switch.
export async function registerCustomerMove(
  _previous: CustomerActionState, form: FormData,
): Promise<CustomerActionState> {
  const field = (name: string) => {
    const values = form.getAll(name)
    return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : ''
  }
  const mode = field('mode')
  const customerId = field('customer_id')
  if (!isUuid(customerId) || (mode !== 'in' && mode !== 'out')) return reject('Öppna kundkortet och välj flytt på nytt.')
  let date: string
  try {
    date = strictIsoDate(field('date'))
  } catch {
    return reject('Ange ett giltigt flyttdatum med år, månad och dag. Inget har sparats.')
  }

  const data = new FormData()
  data.set('customer_id', customerId)
  if (mode === 'out') {
    // closeCustomerLifecycleAction closes the whole customer immediately.
    if (date > currentStockholmCalendarDate()) return reject('Utflytten ligger framåt i tiden. Registrera ett ärende för uppföljning. Kunden har inte avslutats.')
    if (field('confirm_close') !== 'AVSLUTA') return reject('Skriv AVSLUTA för att bekräfta att alla leveranser ska upphöra.')
    data.set('lifecycle_mode', 'move_out')
    data.set('move_out_date', date)
    data.set('confirm_close', 'AVSLUTA')
    data.set('create_follow_up_task', 'on')
  } else {
    const postal = field('postal_code').replace(/ /g, '')
    if (!field('street') || !field('city') || !/^\d{5}$/.test(postal)) {
      return reject('Fyll i gatuadress, femsiffrigt postnummer och ort för den nya anläggningen.')
    }
    data.set('site_name', field('street'))
    data.set('site_flow_type', 'move_in')
    data.set('status', 'pending_move')
    data.set('move_in_date', date)
    data.set('street', field('street'))
    data.set('postal_code', postal)
    data.set('city', field('city'))
  }

  const denied = 'Kontrollera att rätt bolag är valt och att du har behörighet att handlägga flytten.'
  const access = await requireAdminActionAccess(mode === 'out'
    ? { allOf: [MASTERDATA_PERMISSIONS.WRITE, CUSTOMER_MOVE_OUT_REGISTER_PERMISSION] }
    : { anyOf: ['sites.write', 'customers.write'] }).catch(() => null)
  if (!access || isPlatformAdminContext(access) || !canOpenCustomerDetail(access.permissions) ||
      !access.companyId || access.companyId !== field('company_id') || access.userId !== field('actor')) {
    return reject(denied)
  }

  try {
    const companyId = access.companyId
    if (await protectedCustomerAccess({ companyId, actorUserId: access.userId, customerId }) === 'denied') return reject(denied)
    const { data: customer, error } = await supabaseService.from('customers')
      .select('status, archived_at, lifecycle_closed_at, moved_out_at')
      .eq('company_id', companyId).eq('id', customerId).maybeSingle()
    if (error) throw error
    if (!customer) return reject(denied)
    if (customer.archived_at || customer.lifecycle_closed_at || customer.moved_out_at || customer.status !== 'active') {
      return reject('Kunden är inte aktiv. Kontrollera kundens status och tidigare flyttar innan du fortsätter.')
    }
    if (mode === 'out') {
      const result = await closeCustomerLifecycleAction(IDLE_CUSTOMER_ACTION_STATE, data)
      if (result.code === 'unexpected') throw new Error('move_out_unknown')
      if (result.status !== 'success') return result
      return { status: 'success', message: 'Utflytten är registrerad. Följ upp nätägarens besked, slutvärden och slutfaktura.' }
    }
    // A previous attempt can have saved the site before follow-up failed.
    // The address candidate may still be missing, so compare the persisted site name.
    const existing = await supabaseService.from('customer_sites').select('id')
      .eq('company_id', companyId).eq('customer_id', customerId)
      .eq('move_in_date', date).eq('site_name', field('street')).limit(1)
    if (existing.error || !Array.isArray(existing.data)) throw new Error('move_lookup_failed')
    if (existing.data.length) {
      return reject('Det finns redan en anläggning med samma namn och inflyttningsdatum. Kontrollera kundkortet innan du fortsätter.')
    }
    await saveCustomerSiteAction(data)
    return { status: 'success', message: 'Inflytten är registrerad. Kontrollera anläggningsnummer, nätägare och avtal innan leveransen kan börja.' }
  } catch {
    return { status: 'error', code: 'verify', message: adminProblem('GX-CUSTOMER-MOVE', 'Flytten kunde inte bekräftas.', 'verify') }
  }
}
