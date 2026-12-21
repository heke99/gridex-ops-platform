'use server'
// R44.3 rad 127, 128, 132, 270: plattformsadmin registrerar eller återkallar det valda operativa
// bolagets aktiveringsbevis för S-läget. Databasen (SECURITY DEFINER, endast service_role)
// prövar på nytt att aktören är plattformsadmin och att beviset uppfyller alla krav.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { ENERGY_SHARING_PERMISSION } from '@/lib/ediel/energySharing/manualCases'
import { decideSModeInbound } from '@/lib/ediel/energySharing/sModeInbound'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import {
  recordSModeActivation, revokeSModeActivation, sModeActionErrorCode, sModeActivationEvidenceFromForm, sModeEnvironmentFromForm,
} from '@/lib/ediel/energySharing/sModeActivation'

const PATH = '/admin/ediel/energy-sharing'

async function serviceRpc() {
  const { supabaseService } = await import('@/lib/supabase/service')
  return async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabaseService.rpc(fn, args)
    return { data, error: error ? { message: error.message } : null }
  }
}

async function scope() {
  const access = await requirePlatformAdminActionAccess()
  const companyId = await requireOperationalCompanyId(access.userId)
  const { supabaseService } = await import('@/lib/supabase/service')
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await supabaseService.rpc(fn, args)
    return { data, error: error ? { message: error.message } : null }
  }
  return { actorUserId: access.userId, companyId, rpc }
}

function done(error: string | null): never {
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=1`)
}

export async function recordSModeActivationAction(formData: FormData) {
  const { actorUserId, companyId, rpc } = await scope()
  let error: string | null = null
  try {
    await recordSModeActivation(rpc, { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      evidence: sModeActivationEvidenceFromForm(formData) })
  } catch (caught) {
    error = sModeActionErrorCode(caught)
  }
  done(error)
}

export async function revokeSModeActivationAction(formData: FormData) {
  const { actorUserId, companyId, rpc } = await scope()
  let error: string | null = null
  try {
    await revokeSModeActivation(rpc, { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      edition: String(formData.get('edition') ?? '').trim() })
  } catch (caught) {
    error = sModeActionErrorCode(caught)
  }
  done(error)
}

/**
 * R44.3 rad 146–149: en person med behörigheten för energidelning i det valda bolaget beslutar om
 * ett mottaget S-svar som hållits. Beslutsreferensen anger underlaget personen har prövat; databasen
 * prövar på nytt behörighet, datumgräns, bolagets aktiveringsbevis och den egna Z13S:en.
 */
export async function decideSModeInboundAction(formData: FormData) {
  const access = await requireAdminActionAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const companyId = await requireOperationalCompanyId(access.userId)
  let error: string | null = null
  try {
    if (access.companyId !== companyId) throw new Error('ediel_smode_scope_mismatch')
    const decision = String(formData.get('decision') ?? '')
    if (decision !== 'apply' && decision !== 'dismiss') throw new Error('ediel_smode_invalid_command')
    await decideSModeInbound(await serviceRpc(), { companyId, actorUserId: access.userId, environment: sModeEnvironmentFromForm(formData),
      inboundId: String(formData.get('inbound_id') ?? ''), decision, decisionRef: String(formData.get('decision_ref') ?? '').trim() })
  } catch (caught) {
    error = sModeActionErrorCode(caught)
  }
  done(error)
}
