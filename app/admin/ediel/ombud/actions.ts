'use server'

// Ombudets avtal (G2-D-OMBUD-AVTAL). Bara plattformsadministratörer. Bolaget
// anges i formuläret; SQL prövar att relationen hör till bolaget, och varje
// ändring av ombudsstatus kräver ny AGT (ombud_status_change).
import { retryProductionApprovalAfterSave } from '@/lib/ediel/productionApprovalRetry'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import {
  setAgentMandate,
  createTransportAgentRelation,
  setTransportAgentStatus,
} from '@/lib/ediel/tenant/transportAgentAgreement'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmLocalToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

const PAGE = '/admin/ediel/ombud'
const messages = new Map([
  ['agent_handover_changed','Ärendelistan har ändrats. Granska den uppdaterade listan innan du kvitterar.'],
  ['agent_handover_too_early','Kvittera först när uppdraget har upphört.'],
  ['agent_handover_not_found','Överlämningsuppgiften saknas.'],
  ['agent_active_evidence_required','Ett aktivt uppdrag behöver dessa bevis. Ange en giltig ersättning.'],
  ['agent_evidence_invalid','Kontrollera referenser och datum. Bevisen får inte vara framtida.'],
  ['agent_evidence_forbidden','Du saknar rätt att ändra uppdragets bevis.'],
  ['agent_mandate_active','Starten kan inte ändras på ett aktivt uppdrag.'],
  ['ediel_transport_agent_not_distinct', 'Bolaget kan inte vara sitt eget ombud.'],
  ['agent_invalid_notice', 'Ange när varslet lämnades. Datumet får inte ligga i framtiden eller efter sista uppdragsdagen.'],
  ['agent_handover_required', 'Dokumentera överlämningen av öppna ärenden.'],
  ['agent_mandate_invalid_end', 'Ange ett slut efter uppdragets start.'],
  ['agent_mandate_not_found', 'Uppdraget hittades inte för det valda bolaget.'],
  ['agent_mandate_ended', 'Uppdraget har redan avslutats.'],
  ['agent_mandate_overlap', 'Bolaget har redan ett uppdrag under den perioden.'],
  ['agent_mandate_incomplete', 'Fyll i de uppgifter som saknas för uppdraget.'],
  ['agent_activation_forbidden', 'Bara en superadmin får aktivera ombudet.'],
  ['agent_activation_company_unavailable', 'Ombudet kan bara aktiveras för ett aktivt bolag eller ett bolag under anslutning.'],
  ['agent_mandate_not_started', 'Uppdraget har inte börjat ännu.'],
  ['agent_evidence_incomplete', 'Kontrollera att alla avtal, datum och godkännanden finns.'],
  ['supplier_areas_incomplete', 'Kontrollera nätområden och godkänd balansansvarig för både förbrukning och produktion.'],
  ['ediel_transport_agent_not_in_company', 'Uppdraget hittades inte för det valda bolaget.'],
  ['ediel_transport_agent_invalid_input', 'Ange ett skäl med högst 1 000 tecken.'],
  ['ediel_transport_agent_ambiguous', 'Det finns redan ett aktivt ombud för bolaget i den här miljön.'],
  ['ediel_transport_agent_mandate_role_not_held', 'Kontrollera att bolaget har alla roller i mandatet.'],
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
    retryProductionApprovalAfterSave(companyId)
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Ändringen kunde inte sparas.'
    const day = /^agent_first_possible_day (\d{4}-\d{2}-\d{2})$/.exec(reason)
    done(companyId, 'error', day ? 'Första möjliga bytesdag är '+day[1]+'.' : messages.get(reason) ?? reason)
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
    const {data:result,error} = await supabaseService.rpc('gridex_admin_set_ediel_transport_agent_agreement_v2',{
      p_company_id:companyId,p_relation_id:relationId,p_actor_user_id:userId,
      p_edi_agreement_reference:text(formData,'edi_agreement_reference'),
      p_edi_agreement_signed_on:date(formData,'edi_agreement_signed_on'),
      p_mandate_roles:roles,p_mandate_scope:text(formData,'mandate_scope'),
    })
    if (error) throw Error(error.message)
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
    if (requested !== 'true' && requested !== 'false') throw new Error('Välj en giltig status.')
    const enabled = requested === 'true'
    const result = await setTransportAgentStatus({ companyId, relationId, enabled, reason, actorUserId: userId })
    await audit({ actorUserId: userId, companyId, entityId: relationId, action: 'ediel_transport_agent_status_changed',
      metadata: { enabled, reason, changed: result.changed, agtRequired: result.agtRequired } })
    if (!result.changed) return 'Statusen var redan satt.'
    if (enabled) return 'Ombudet är aktiverat. Ny AGT krävs innan bolaget går i drift.'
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
export async function saveStartNoticeAction(form:FormData) {
  await run(form,async (companyId,userId)=>{
    const relation = text(form,'relation_id')
    if (!relation || !isUuid(relation)) throw Error('Välj uppdrag.')
    const {error} = await supabaseService.rpc('gridex_admin_set_agent_start_notice_v1',{
      p_company_id:companyId,p_relation_id:relation,p_notice_on:date(form,'notice_on'),
      p_start_on:date(form,'start_on'),p_actor_user_id:userId,
    })
    if (error) throw Error(error.message)
    await audit({companyId,actorUserId:userId,entityId:relation,action:'ediel_transport_agent_start_notice_saved',metadata:{noticeOn:date(form,'notice_on'),startOn:date(form,'start_on')}})
    return 'Startanmälan är sparad.'
  })
}

export async function saveEvidenceAction(form:FormData) {
  await run(form,async (companyId,userId)=>{
    const relation = text(form,'relation_id')
    if (!relation || !isUuid(relation)) throw Error('Välj uppdrag.')
    const fields = form.get('scope')==='agent'
      ? ['agent_edi_reference','agent_edi_signed_on','svk_approval_reference','svk_approved_on']
      : ['notice_reference','assignment_reference','assignment_signed_on','processing_signed_on']
    const evidence = Object.fromEntries(fields.filter(key=>form.has(key)).map(key=>[key,key.endsWith('_on')?date(form,key):text(form,key)]))
    const {error} = await supabaseService.rpc('gridex_admin_set_agent_evidence_v1',{
      p_company_id:companyId,p_relation_id:relation,p_actor_user_id:userId,p_evidence:evidence,
    })
    if (error) throw Error(error.message)
    await audit({companyId,actorUserId:userId,entityId:relation,action:'ediel_transport_agent_evidence_saved',metadata:{fields:Object.keys(evidence)}})
    return 'Bevisen är sparade.'
  })
}

export async function completeHandoverAction(form:FormData) {
  await run(form,async (companyId,userId)=>{
    const relation = text(form,'relation_id')
    if (!relation || !isUuid(relation)) throw Error('Välj uppdrag.')
    const ids = form.getAll('case_id').map(String)
    if (!ids.every(id=>isUuid(id))) throw Error('Kontrollera ärendelistan.')
    const {error} = await supabaseService.rpc('gridex_complete_agent_handover_v2',{
      p_open_case_ids:ids,
      p_company_id:companyId,p_relation_id:relation,p_actor_user_id:userId,
    })
    if (error) throw Error(error.message)
    return 'Överlämningen är kvitterad. Ärendena är oförändrade.'
  })
}

export async function savePublicationAction(form:FormData) {
  await run(form,async (companyId,userId)=>{
    const day = date(form,'published_on')
    if (!day) throw Error('Ange publiceringsdagen.')
    const {error} = await supabaseService.rpc('gridex_admin_set_agent_publication_v1',{
      p_company_id:companyId,p_published_on:day,p_actor_user_id:userId,
    })
    if (error) throw Error('Kontrollera publiceringsdagen och behörigheten för bolaget.')
    return 'Publiceringsdagen är sparad.'
  })
}
