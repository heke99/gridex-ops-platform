'use server'
// R44.3 rad 127, 128, 132, 270: plattformsadmin registrerar eller återkallar det valda operativa
// bolagets aktiveringsbevis för S-läget. Databasen (SECURITY DEFINER, endast service_role)
// prövar på nytt att aktören är plattformsadmin och att beviset uppfyller alla krav.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
import {
  recordSModeActivation, revokeSModeActivation, sModeActionErrorCode, sModeActivationEvidenceFromForm, sModeEnvironmentFromForm,
} from '@/lib/ediel/energySharing/sModeActivation'

const PATH = '/admin/ediel/energy-sharing'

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
