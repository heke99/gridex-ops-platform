import 'server-only'
import { supabaseService } from '@/lib/supabase/service'
import { isUuid } from '@/lib/validation/uuid'

type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown; status?: number }>
type AutomationChoice = { bindingId: string; version: string; enabled: boolean }
export type FirstZ03Status = { choice: AutomationChoice | null; companyId: string; allowed: boolean; pending: boolean; bindingId: string | null }

function successful(response: Awaited<ReturnType<Rpc>>) {
  return response.error === null && response.status === 200
}

// Inga uppgifter från en administratörs session skickas vidare till tjänstekontrollen.
export async function firstZ03Allowed(companyId: string, subject: { contractId: string } | { messageId: string }): Promise<boolean> {
  const contractId = 'contractId' in subject ? subject.contractId : null
  const messageId = 'messageId' in subject ? subject.messageId : null
  if (!isUuid(companyId) || !isUuid(contractId ?? messageId ?? '') || (!!contractId === !!messageId)) return false
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const result = await rpc('gridex_first_z03_allowed_v1', {
    p_company_id: companyId, p_contract_id: contractId, p_message_id: messageId,
  })
  return successful(result) && result.data === true
}

// Beslut och beslutsvy använder alltid den inloggades egen session.
async function sessionRpc(): Promise<Rpc> {
  const { createSupabaseServerClient } = await import('@/lib/supabase/server')
  const session = await createSupabaseServerClient()
  return session.rpc.bind(session) as unknown as Rpc
}

export async function readFirstZ03Status(companyId: string): Promise<FirstZ03Status> {
  if (!isUuid(companyId)) throw Error('first_z03_company_required')
  const result = await (await sessionRpc())('gridex_first_z03_status_v1', { p_company_id: companyId })
  const value = result.data as Partial<FirstZ03Status> | null
  const choice = value?.choice
  if (choice !== null && (!choice || typeof choice.enabled !== 'boolean'
    || typeof choice.bindingId !== 'string' || typeof choice.version !== 'string'
    || !isUuid(choice.bindingId) || !isUuid(choice.version)
    || (value?.bindingId && choice.bindingId !== value.bindingId))) throw Error('first_z03_status_unavailable')
  if (!successful(result) || !value || value.companyId !== companyId || typeof value.allowed !== 'boolean'
    || typeof value.pending !== 'boolean' || (value.pending && value.allowed)
    || (value.pending && value.bindingId !== null)
    || (value.bindingId !== null && (value.allowed || typeof value.bindingId !== 'string' || !isUuid(value.bindingId)))) {
    throw Error('first_z03_status_unavailable')
  }
  return { choice, companyId, allowed: value.allowed, pending: value.pending, bindingId: value.bindingId }
}

export async function confirmFirstZ03(companyId: string, bindingId: string, customerId: string, contractId: string, confirmed: boolean): Promise<void> {
  if (!isUuid(companyId) || !isUuid(bindingId) || !isUuid(customerId) || !isUuid(contractId) || confirmed !== true) throw Error('first_z03_confirmation_required')
  const result = await (await sessionRpc())('gridex_confirm_first_z03_v1', {
    p_company_id: companyId, p_binding_id: bindingId, p_customer_id: customerId, p_contract_id: contractId, p_confirm: confirmed,
  })
  if (!successful(result) || result.data !== true) throw Error('first_z03_confirmation_unverified')
}

/** Om ett nekat byte gäller bolagets första kund krävs en superadmins uttryckliga ja före en ny anmälan. */
export type FirstZ03ResendState = 'free' | 'confirm' | 'confirmed' | 'used'
export async function readFirstZ03ResendState(companyId: string, switchId: string): Promise<FirstZ03ResendState> {
  if (!isUuid(companyId) || !isUuid(switchId)) throw Error('first_z03_company_required')
  const result = await (await sessionRpc())('gridex_first_z03_resend_state_v1', { p_company_id: companyId, p_switch_id: switchId })
  if (!successful(result) || !['free', 'confirm', 'confirmed', 'used'].includes(result.data as string)) throw Error('first_z03_status_unavailable')
  return result.data as FirstZ03ResendState
}

export async function confirmFirstZ03Resend(companyId: string, switchId: string): Promise<void> {
  if (!isUuid(companyId) || !isUuid(switchId)) throw Error('first_z03_confirmation_required')
  const result = await (await sessionRpc())('gridex_confirm_first_z03_resend_v1', { p_company_id: companyId, p_switch_id: switchId, p_confirm: true })
  if (!successful(result) || result.data !== true) throw Error('first_z03_confirmation_unverified')
}

export async function changeZ03Automation(companyId: string, bindingId: string, version: string, enabled: boolean) {
  if (!isUuid(companyId) || !isUuid(bindingId) || !isUuid(version) || typeof enabled !== 'boolean')
    throw Error('z03_automation_change_required')
  const result = await (await sessionRpc())('gridex_set_z03_automation_v1', {
    p_company_id: companyId, p_binding_id: bindingId, p_version: version, p_enable: enabled,
  })
  if (!successful(result) || result.data !== true) throw Error('z03_automation_choice_unverified')
}

export async function requireZ03Automation(companyId: string, contractId: string) {
  if (!isUuid(companyId) || !isUuid(contractId)) throw Error('z03_automation_scope_required')
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const result = await rpc('gridex_z03_automation_contract_v1', { p_company_id: companyId, p_contract_id: contractId })
  if (!successful(result) || typeof result.data !== 'boolean') throw Error('z03_automation_unverified')
  if (!result.data) throw Error('z03_automation_paused')
}

// Separate side record. No changes to the intent, payload or market message.
export async function registerZ03Origin(companyId: string, contractId: string, switchId: string,
  intentId: string, actorUserId: string, manual: boolean) {
  if (![companyId, contractId, switchId, intentId, actorUserId].every(v => isUuid(v)) || typeof manual !== 'boolean')
    throw Error('z03_origin_scope_required')
  const rpc = manual ? await sessionRpc() : supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const result = await rpc('gridex_register_z03_origin_v1', {
    p_company_id: companyId, p_contract_id: contractId, p_switch_id: switchId,
    p_intent_id: intentId, p_actor_user_id: actorUserId, p_manual: manual,
  })
  if (!successful(result) || result.data !== true) {
    if (!manual && successful(result) && result.data === false) await requireZ03Automation(companyId, contractId)
    throw Error('z03_origin_unverified')
  }
}

export async function z03AutomationPaused(companyId: string, messageId: string) {
  if (!isUuid(companyId) || !isUuid(messageId)) return false
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as Rpc
  const result = await rpc('gridex_z03_automation_paused_v1', { p_company_id: companyId, p_message_id: messageId })
  return successful(result) && result.data === true
}
