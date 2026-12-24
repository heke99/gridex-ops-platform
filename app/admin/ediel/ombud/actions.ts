'use server'

// Ombudets avtal (G2-D-OMBUD-AVTAL). Bara plattformsadministratörer. Bolaget
// anges i formuläret; SQL prövar att relationen hör till bolaget, och varje
// ändring av ombudsstatus kräver ny AGT (ombud_status_change).
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import {
  AGENT_ACTIVATION_STOP,
  setAgentMandate,
  createTransportAgentRelation,
  setTransportAgentAgreement,
  setTransportAgentStatus,
} from '@/lib/ediel/tenant/transportAgentAgreement'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/ediel/ombud'
const messages = new Map([
  ['ediel_transport_agent_not_distinct', 'Bolaget kan inte vara sitt eget ombud.'],
  ['agent_invalid_notice', 'Ange när varslet lämnades. Datumet får inte ligga i framtiden eller efter sista uppdragsdagen.'],
  ['agent_handover_required', 'Dokumentera överlämningen av öppna ärenden.'],
  ['agent_mandate_invalid_end', 'Ange ett slut efter uppdragets start.'],
  ['agent_mandate_not_found', 'Uppdraget hittades inte för det valda bolaget.'],
  ['agent_mandate_ended', 'Uppdraget har redan avslutats.'],
  ['agent_mandate_overlap', 'Bolaget har redan ett uppdrag under den perioden.'],
  ['agent_mandate_incomplete', 'Fyll i de uppgifter som saknas för uppdraget.'],
  ['agent_shared_ack_pending', AGENT_ACTIVATION_STOP],
])

function text(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function date(formData: FormData, key: string): string | null {
  const value = text(formData, key)
  if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Ange datum som ÅÅÅÅ-MM-DD.')
  return value ? strictIsoDate(value, 'Datumet') : null
}

function midnight(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return stockholmLocalToUtc({ year, month, day }).toISOString()
}

function company(formData: FormData): string {
  const value = text(formData, 'company_id')
  if (!value || !isUuid(value)) throw new Error('Välj bolag.')
  return value
}

function done(companyId: string | null, status: 'ok' | 'error', message: string): never {
  redirect(`${PAGE}?${companyId ? `company=${companyId}&` : ''}status=${status}&message=${encodeURIComponent(message)}`)
}

async function audit(input: { actorUserId: string; companyId: string; entityId: string; action: string; metadata: Record<string, unknown> }) {
  const { error } = await supabaseService.from('audit_logs').insert({
    actor_user_id: input.actorUserId, company_id: input.companyId, entity_type: 'tenant_counterparty_relation',
    entity_id: input.entityId, action: input.action, metadata: input.metadata,
  })
  if (error) throw error
}

async function run(formData: FormData, work: (companyId: string, userId: string) => Promise<string>): Promise<never> {
  let companyId: string | null = null
  let message: string
  try {
    const context = await requirePlatformAdminActionAccess()
    companyId = company(formData)
    message = await work(companyId, context.userId)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Ändringen kunde inte sparas.'
    done(companyId, 'error', messages.get(reason) ?? reason)
  }
  revalidatePath(PAGE)
  revalidatePath('/admin/ediel/agt')
  done(companyId, 'ok', message)
}

export async function createTransportAgentAction(formData: FormData): Promise<void> {
  await run(formData, async (companyId, userId) => {
    const environment = text(formData, 'environment')
    const actorId = text(formData, 'counterparty_actor_id')
    const validFrom = date(formData, 'valid_from')
    if (environment !== 'test' && environment !== 'production') throw new Error('Välj miljö.')
    if (!actorId || !isUuid(actorId) || !validFrom) throw new Error('Välj ombud och giltig från.')
    const id = await createTransportAgentRelation({ companyId, environment, counterpartyActorId: actorId, validFrom: midnight(validFrom), actorUserId: userId })
    await audit({ actorUserId: userId, companyId, entityId: id, action: 'ediel_transport_agent_created', metadata: { environment, counterpartyActorId: actorId, validFrom } })
    return 'Ombudet är registrerat som inaktivt. Fyll i avtal, mandat och Svk-godkännande innan det aktiveras.'
  })
}

export async function saveTransportAgentAgreementAction(formData: FormData): Promise<void> {
  await run(formData, async (companyId, userId) => {
    const relationId = text(formData, 'relation_id')
    if (!relationId || !isUuid(relationId)) throw new Error('Relationen saknas.')
    const roles = formData.getAll('mandate_roles').filter((value): value is string => typeof value === 'string')
    const result = await setTransportAgentAgreement({
      companyId, relationId,
      ediAgreementReference: text(formData, 'edi_agreement_reference'), ediAgreementSignedOn: date(formData, 'edi_agreement_signed_on'),
      mandateRoles: roles, mandateScope: text(formData, 'mandate_scope'),
      svkApprovedOn: date(formData, 'svk_approved_on'), svkApprovalReference: text(formData, 'svk_approval_reference'),
      actorUserId: userId,
    })
    await audit({ actorUserId: userId, companyId, entityId: relationId, action: 'ediel_transport_agent_agreement_saved',
      metadata: { mandateRoles: result.mandateRoles, agtRequired: result.agtRequired } })
    return result.agtRequired ? 'Avtalet är sparat. Mandatet ändrades, så ny AGT krävs.' : 'Avtalet är sparat.'
  })
}

export async function saveAgentMandateAction(formData: FormData): Promise<void> {
  await run(formData, async (companyId, userId) => {
    const relationId = text(formData, 'relation_id')
    if (!relationId || !isUuid(relationId)) throw new Error('Relationen saknas.')
    const validTo = date(formData, 'valid_to')
    const processingReference = text(formData, 'processing_reference')
    const functions = text(formData, 'mandate_functions')
    await setAgentMandate({
      companyId, relationId, processingReference, functions,
      validTo: validTo ? midnight(validTo) : null, actorUserId: userId,
    })
    await audit({ actorUserId: userId, companyId, entityId: relationId, action: 'ediel_transport_agent_mandate_saved',
      metadata: { validTo, hasProcessingReference: !!processingReference, hasFunctions: !!functions } })
    return 'Uppdraget är sparat.'
  })
}

export async function setTransportAgentStatusAction(formData: FormData): Promise<void> {
  await run(formData, async (companyId, userId) => {
    const relationId = text(formData, 'relation_id')
    const reason = text(formData, 'reason')
    if (!relationId || !isUuid(relationId)) throw new Error('Relationen saknas.')
    if (!reason) throw new Error('Ange skäl.')
    const requested = text(formData, 'enabled')
    if (requested === 'true') throw new Error(AGENT_ACTIVATION_STOP)
    if (requested !== 'false') throw new Error('Välj en giltig status.')
    const enabled = false
    const result = await setTransportAgentStatus({ companyId, relationId, enabled, reason, actorUserId: userId })
    await audit({ actorUserId: userId, companyId, entityId: relationId, action: 'ediel_transport_agent_status_changed',
      metadata: { enabled, reason, changed: result.changed, agtRequired: result.agtRequired } })
    if (!result.changed) return 'Statusen var redan satt.'
    return 'Ombudet är avaktiverat. Ny AGT krävs innan bolaget går i drift.'
  })
}

export async function closeAgentMandateAction(formData: FormData): Promise<void> {
  await run(formData, async (companyId, userId) => {
    const relationId = text(formData, 'relation_id')
    if (!relationId || !isUuid(relationId)) throw new Error('Relationen saknas.')
    const notice = date(formData, 'agent_notice_on')
    const lastDay = date(formData, 'last_day')
    const handover = text(formData, 'agent_handover')
    if (!notice || !lastDay || !handover) throw new Error('Fyll i varseldatum, slutdag och överlämning.')
    const { error } = await supabaseService.rpc('gridex_admin_close_agent_mandate_v1', {
      p_company_id: companyId, p_relation_id: relationId, p_actor_user_id: userId,
      p_notice_on: notice, p_last_day: lastDay, p_handover: handover,
    })
    if (error) throw new Error(messages.get(error.message) ?? 'Avslutet kunde inte sparas.')
    await audit({ actorUserId: userId, companyId, entityId: relationId, action: 'ediel_transport_agent_mandate_closed',
      metadata: { notice, lastDay } })
    return 'Avslutet är registrerat. Inga meddelanden har skickats.'
  })
}
