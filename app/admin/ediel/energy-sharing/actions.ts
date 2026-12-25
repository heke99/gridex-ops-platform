'use server'
// V2-ED-DDQ: manuell rutin för energidelning. Bolaget är det valda operativa bolaget;
// databasen kontrollerar behörigheten igen och skriver revisionslogg.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { reviewSharingStart } from '@/lib/ediel/operations/sharingStartReviews'
import { isUuid } from '@/lib/validation/uuid'
import {
  ENERGY_SHARING_PERMISSION,
  energySharingNoteRequired,
  isEnergySharingStatus,
  validateEnergySharingEnd,
  validateEnergySharingPoint,
  validateEnergySharingRegistration,
} from '@/lib/ediel/energySharing/manualCases'

const PATH = '/admin/ediel/energy-sharing'

function stockholmFormTimeToUtc(value: string | null, offset: string | null): string {
  try {
    return stockholmDateTimeInputToUtc(value ?? '', offset)
  } catch {
    // Let registration validation handle missing, skipped and repeated local times.
    return ''
  }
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
  return { supabase, companyId, actorUserId: user.id }
}

// Sak.S07: en start före anmälan registreras som en fråga med ansvarig. Ärendet är redan
// sparat, så ett fel här tas om av det schemalagda jobbet och stoppar inte registreringen.
async function registerStartQuestion(companyId: string, caseId: unknown, actorUserId: string) {
  if (typeof caseId !== 'string' || !isUuid(caseId)) return
  await reviewSharingStart({ companyId, caseId, actorUserId }).catch((error: unknown) => {
    console.warn('[sharing-start] Frågan registreras av nästa schemalagda körning', caseId, (error as { code?: string } | null)?.code)
  })
}

function done(error: string | null): never {
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

function rpcErrorCode(message: string): string {
  return /energy_sharing_[a-z_]+|sharing_start_question_open/.exec(message)?.[0] ?? 'energy_sharing_failed'
}

export async function registerEnergySharingCaseAction(formData: FormData) {
  const { supabase, companyId, actorUserId } = await actor()
  const input = {
    customerId: text(formData, 'customer_id'),
    meteringPointId: text(formData, 'metering_point_id') ?? '',
    notifiedAt: stockholmFormTimeToUtc(text(formData, 'notified_at'), text(formData, 'notified_offset')),
    sharingStartDate: text(formData, 'sharing_start_date'),
    note: text(formData, 'note'),
  }
  const invalid = validateEnergySharingRegistration(input)
  if (invalid) done(invalid)
  const { data, error } = await supabase.rpc('gridex_energy_sharing_register_v1' as never, {
    p_company_id: companyId,
    p_customer_id: input.customerId,
    p_metering_point_id: input.meteringPointId,
    p_notified_at: input.notifiedAt,
    p_sharing_start_date: input.sharingStartDate,
    p_note: input.note,
  } as never)
  if (!error) await registerStartQuestion(companyId, data, actorUserId)
  done(error ? rpcErrorCode(error.message) : null)
}

export async function transitionEnergySharingCaseAction(formData: FormData) {
  const { supabase, companyId, actorUserId } = await actor()
  const caseId = text(formData, 'case_id')
  const toStatus = text(formData, 'to_status')
  const note = text(formData, 'note')
  if (!caseId || !isEnergySharingStatus(toStatus)) done('energy_sharing_invalid_command')
  if (toStatus === 'avslutad') {
    if (text(formData, 'company_id') !== companyId) done('energy_sharing_forbidden')
    if (!isUuid(caseId)) done('energy_sharing_invalid_command')
    const lastDay = text(formData, 'last_day')
    const invalid = validateEnergySharingEnd(lastDay, note)
    if (invalid) done(invalid)
    const { data, error } = await supabase.rpc('gridex_energy_sharing_end_v1' as never, {
      p_company_id: companyId, p_case_id: caseId, p_last_day: lastDay, p_note: note,
    } as never)
    if (error) done(rpcErrorCode(error.message))
    const receipt = data as { caseId?: string; from?: string; to?: string; lastDay?: string } | null
    if (receipt?.caseId !== caseId || receipt.from !== 'bekraftad' || receipt.to !== toStatus || receipt.lastDay !== lastDay) {
      done('energy_sharing_failed')
    }
    await registerStartQuestion(companyId, caseId, actorUserId)
    done(null)
  }
  if (energySharingNoteRequired(toStatus) && !note) done('energy_sharing_note_required')
  const { error } = await supabase.rpc('gridex_energy_sharing_transition_v1' as never, {
    p_company_id: companyId,
    p_case_id: caseId,
    p_to_status: toStatus,
    p_note: note,
  } as never)
  if (!error) await registerStartQuestion(companyId, caseId, actorUserId)
  done(error ? rpcErrorCode(error.message) : null)
}

export async function addEnergySharingPointAction(formData: FormData) {
  const { supabase, companyId } = await actor()
  const externalSupplier = formData.has('external_supplier')
  if (externalSupplier && text(formData, 'external_supplier') !== 'yes') done('energy_sharing_external_invalid')
  if (externalSupplier && text(formData, 'company_id') !== companyId) done('energy_sharing_forbidden')
  const input = {
    externalSupplier,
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
  const args = {
    p_company_id: companyId,
    p_case_id: input.caseId,
    p_metering_point_id: input.meteringPointId,
    p_share: input.share,
    p_valid_from: input.validFrom,
    p_valid_to: input.validTo,
    p_note: input.note,
  }
  if (externalSupplier) {
    const { data, error } = await supabase.rpc('gridex_energy_sharing_add_external_v1' as never, args as never)
    if (error) done(rpcErrorCode(error.message))
    done(typeof data === 'string' && isUuid(data) ? null : 'energy_sharing_failed')
  }
  const { error } = await supabase.rpc('gridex_energy_sharing_add_point_v1' as never, {
    ...args, p_point_type: input.pointType,
  } as never)
  done(error ? rpcErrorCode(error.message) : null)
}

// SV.10: ärendets startdatum måste vara samma som uppdragets innan mätvärden begärs.
export async function setEnergySharingStartAction(formData: FormData) {
  const { supabase, companyId, actorUserId } = await actor()
  const caseId = text(formData, 'case_id')
  if (!caseId || !isUuid(caseId)) done('energy_sharing_invalid_command')
  const { error } = await supabase.rpc('gridex_energy_sharing_set_start_v1' as never, {
    p_company_id: companyId,
    p_case_id: caseId,
    p_sharing_start_date: text(formData, 'sharing_start_date'),
  } as never)
  if (!error) await registerStartQuestion(companyId, caseId, actorUserId)
  done(error ? rpcErrorCode(error.message) : null)
}

// D26, SV.10: S17 visar inte ändamålet, så ärendet kopplas till uppdraget innan begäran sänds.
export async function linkEnergySharingServiceAction(formData: FormData) {
  const { supabase, companyId, actorUserId } = await actor()
  const caseId = text(formData, 'case_id')
  const assignmentId = text(formData, 'assignment_id')
  if (!caseId || !isUuid(caseId) || !assignmentId || !isUuid(assignmentId)) done('energy_sharing_invalid_command')
  const { error } = await supabase.rpc('gridex_energy_sharing_link_service_v1' as never, {
    p_company_id: companyId,
    p_case_id: caseId,
    p_assignment_id: assignmentId,
  } as never)
  // Nätavtalets start är känd först nu och kan ge en fråga om startdatumet.
  if (!error) await registerStartQuestion(companyId, caseId, actorUserId)
  done(error ? rpcErrorCode(error.message) : null)
}
