'use server'
// V2-ED-DDQ: manuell rutin för energidelning. Bolaget är det valda operativa bolaget;
// databasen kontrollerar behörigheten igen och skriver revisionslogg.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { stockholmLocalToUtc } from '@/lib/time/stockholm'
import {
  ENERGY_SHARING_PERMISSION,
  energySharingNoteRequired,
  isEnergySharingStatus,
  validateEnergySharingPoint,
  validateEnergySharingRegistration,
} from '@/lib/ediel/energySharing/manualCases'

const PATH = '/admin/ediel/energy-sharing'
const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/

/** Formulärets tid är svensk lokal tid (Europe/Stockholm); databasen får UTC. */
function stockholmFormTimeToUtc(value: string | null): string {
  const local = LOCAL.exec(value ?? '')
  if (!local) return ''
  const [year, month, day, hour, minute] = local.slice(1, 6).map(Number)
  return stockholmLocalToUtc({ year, month, day, hour, minute }).toISOString()
}

function text(formData: FormData, key: string): string | null {
  const value = String(formData.get(key) ?? '').trim()
  return value || null
}

async function actor() {
  const access = await requireAdminActionAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const supabase = await createSupabaseServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Du måste vara inloggad.')
  const companyId = await requireOperationalCompanyId(user.id)
  if (access.userId !== user.id || access.companyId !== companyId) throw new Error('Välj rätt bolag för åtgärden.')
  return { supabase, companyId }
}

function done(error: string | null): never {
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

function rpcErrorCode(message: string): string {
  return /energy_sharing_[a-z_]+/.exec(message)?.[0] ?? 'energy_sharing_failed'
}

export async function registerEnergySharingCaseAction(formData: FormData) {
  const { supabase, companyId } = await actor()
  const input = {
    customerId: text(formData, 'customer_id'),
    meteringPointId: text(formData, 'metering_point_id') ?? '',
    notifiedAt: stockholmFormTimeToUtc(text(formData, 'notified_at')),
    sharingStartDate: text(formData, 'sharing_start_date'),
    note: text(formData, 'note'),
  }
  const invalid = validateEnergySharingRegistration(input)
  if (invalid) done(invalid)
  const { error } = await supabase.rpc('gridex_energy_sharing_register_v1' as never, {
    p_company_id: companyId,
    p_customer_id: input.customerId,
    p_metering_point_id: input.meteringPointId,
    p_notified_at: input.notifiedAt,
    p_sharing_start_date: input.sharingStartDate,
    p_note: input.note,
  } as never)
  done(error ? rpcErrorCode(error.message) : null)
}

export async function transitionEnergySharingCaseAction(formData: FormData) {
  const { supabase, companyId } = await actor()
  const caseId = text(formData, 'case_id')
  const toStatus = text(formData, 'to_status')
  const note = text(formData, 'note')
  if (!caseId || !isEnergySharingStatus(toStatus)) done('energy_sharing_invalid_command')
  if (energySharingNoteRequired(toStatus) && !note) done('energy_sharing_note_required')
  const { error } = await supabase.rpc('gridex_energy_sharing_transition_v1' as never, {
    p_company_id: companyId,
    p_case_id: caseId,
    p_to_status: toStatus,
    p_note: note,
  } as never)
  done(error ? rpcErrorCode(error.message) : null)
}

export async function addEnergySharingPointAction(formData: FormData) {
  const { supabase, companyId } = await actor()
  const input = {
    caseId: text(formData, 'case_id') ?? '',
    meteringPointId: text(formData, 'metering_point_id') ?? '',
    pointType: text(formData, 'point_type') ?? '',
    share: (text(formData, 'share') ?? '').replace(',', '.'),
    validFrom: text(formData, 'valid_from') ?? '',
    validTo: text(formData, 'valid_to'),
    note: text(formData, 'note'),
  }
  const invalid = validateEnergySharingPoint(input)
  if (invalid) done(invalid)
  const { error } = await supabase.rpc('gridex_energy_sharing_add_point_v1' as never, {
    p_company_id: companyId,
    p_case_id: input.caseId,
    p_metering_point_id: input.meteringPointId,
    p_point_type: input.pointType,
    p_share: input.share,
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo,
    p_note: input.note,
  } as never)
  done(error ? rpcErrorCode(error.message) : null)
}
