'use server'
// R44.3 rad 127, 128, 132, 270: plattformsadmin registrerar eller återkallar det valda operativa
// bolagets aktiveringsbevis för S-läget. Databasen (SECURITY DEFINER, endast service_role)
// prövar på nytt att aktören är plattformsadmin och att beviset uppfyller alla krav.
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { ENERGY_SHARING_PERMISSION } from '@/lib/ediel/energySharing/manualCases'
import {
  decideSModeRepeatHold, decideSModeRetroactive, defaultSModeOutboxDeps,
} from '@/lib/ediel/energySharing/sMode'
import { createSModeRequest, defaultSModeRequestDeps, sendSModeEnd, sendSModeRequest, withdrawSModeRequest } from '@/lib/ediel/energySharing/sModeRequest'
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

function done(error: string | null, ok = '1'): never {
  revalidatePath(PATH)
  redirect(error ? `${PATH}?error=${encodeURIComponent(error)}` : `${PATH}?ok=${ok}`)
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

/** Handläggare med energidelningsbehörighet i det valda bolaget; bolaget kommer aldrig från formuläret. */
const text = (formData: FormData, key: string) => String(formData.get(key) ?? '').trim()

/** Åtgärden kan ange ett eget besked, till exempel att begäran redan är lämnad. */
async function run(command: (actor: { actorUserId: string, companyId: string }) => Promise<string | void>) {
  const access = await requireAdminActionAccess({ allOf: [ENERGY_SHARING_PERMISSION] })
  const companyId = await requireOperationalCompanyId(access.userId)
  let error: string | null = null
  let ok = '1'
  try {
    if (access.companyId !== companyId) throw new Error('ediel_smode_scope_mismatch')
    ok = await command({ actorUserId: access.userId, companyId }) ?? ok
  } catch (caught) {
    error = sModeActionErrorCode(caught)
  }
  done(error, ok)
}

// A replay for a closed decision is harmless. Only an open second round needs a new reference.
function checkDecision(result: Record<string, unknown>, reason: string) {
  const request = result.request as { status?: string; hold_reason?: string } | undefined
  if (result.result === 'existing' && request?.status === 'held' && request.hold_reason === reason) {
    throw new Error('ediel_smode_new_reference_required')
  }
}

/**
 * D43.6, Sak.S07: beslut om en Z13S med bakåtdaterad start. Ett beslut avgör både posten och
 * Sak.S07-prövningen för samma fråga (20261223700400). Referensen anger det uttryckliga beskedet.
 */
export async function decideSModeRetroactiveAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    const decision = text(formData, 'decision')
    if (decision !== 'approved' && decision !== 'rejected') throw new Error('ediel_smode_invalid_command')
    const result = await decideSModeRetroactive(await serviceRpc(), { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      requestId: text(formData, 'request_id'), decision, decisionRef: text(formData, 'decision_ref') })
    checkDecision(result, 'retroactive_sak_s07')
  })
}

/** R21 (rad 298): beslut om en Z13S som hålls av 21-dagarsregeln; ett avslag inom perioden släpps aldrig. */
export async function decideSModeRepeatHoldAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    const decision = text(formData, 'decision')
    if (decision !== 'release' && decision !== 'withdraw') throw new Error('ediel_smode_invalid_command')
    const result = await decideSModeRepeatHold(await serviceRpc(), { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      requestId: text(formData, 'request_id'), decision, decisionRef: text(formData, 'decision_ref') })
    checkDecision(result, 'repeat_answer_pending')
  })
}

const handed = (sent: { result: string }) => sent.result === 'existing' ? 'already_handed' : undefined
const requestDeps = async () => defaultSModeRequestDeps(await defaultSModeOutboxDeps())

/** D43.1: ny begäran (Z13S) från ett uppdrag som är kopplat till delningen. Miljön är uppdragets egen. */
export async function createSModeRequestAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    const assignmentId = text(formData, 'assignment_id')
    const { tenantSelect } = await import('@/lib/supabase/tenantQuery')
    const { data, error } = await tenantSelect(companyId, 'ediel_service_assignments', 'environment').eq('id', assignmentId).maybeSingle()
    const environment = (data as { environment?: unknown } | null)?.environment
    if (error || environment !== 'test' && environment !== 'production') throw new Error('energy_sharing_assignment_not_found')
    await createSModeRequest(await requestDeps(), { companyId, actorUserId, environment, assignmentId })
  })
}

/**
 * D43.1: bygger meddelandet för en klar Z13S och lämnar det till den befintliga Ediel-utkorgen.
 * Datumgräns, bolagets bevis, underlaget, reservationen (21 dagar, F302, kund, motpart, F226)
 * och förmågespärren prövas på nytt; ingenting skickas här.
 */
export async function handOffSModeRequestAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    const sent = await sendSModeRequest(await requestDeps(), { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData), requestId: text(formData, 'request_id') })
    return handed(sent)
  })
}

/** Drar tillbaka en begäran som ännu inte har lämnats till utkorgen. */
export async function withdrawSModeRequestAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    await withdrawSModeRequest({ outbox: await defaultSModeOutboxDeps() }, { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      requestId: text(formData, 'request_id'), reason: text(formData, 'reason') })
  })
}

/** D43.5: avslutar ett godkänt tillstånd (Z18S) och lämnar avslutet till utkorgen. En person väljer orsaken. */
export async function handOffSModeEndAction(formData: FormData) {
  await run(async ({ actorUserId, companyId }) => {
    const sent = await sendSModeEnd(await requestDeps(), { companyId, actorUserId, environment: sModeEnvironmentFromForm(formData),
      relationId: text(formData, 'relation_id'), reason: text(formData, 'reason') || null })
    return handed(sent)
  })
}
