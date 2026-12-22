import { supabaseService } from '@/lib/supabase/service'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { AutomationConfigurationError, resolveAutomationActorId, validateAutomationUserConfig } from './automationConfig'

const FIX = 'En plattformsadministratör lägger till automationskontot som användare i bolaget med en roll som får hantera Ediel-meddelanden och leverantörsbyten. Kör sedan om steget.'

/**
 * The automation account carries out switches that sales and customer service order. It gets no rights by itself: without an
 * active membership and both rights in the company, those switches stand still, and someone has to be told.
 */
export class AutomationAccountCompanyError extends AutomationConfigurationError {
  override readonly nextRequiredAction = FIX
  constructor(message: string) {
    super(message)
    this.name = 'AutomationConfigurationError'
  }
}

/** Null when the account may act in the company; otherwise what is missing, in words staff understand. */
export async function automationAccountGap(companyId: string, actorUserId: string): Promise<string | null> {
  try {
    await assertEdielTenantActor({ companyId, actorUserId, permission: 'communication.write' })
  } catch (error) {
    if (!(error instanceof EdielExecutionFailure)) throw error
    return error.message === 'ediel_tenant_actor_forbidden'
      ? 'Automationskontot är inte en aktiv användare i bolaget.'
      : 'Automationskontot saknar rätt att hantera Ediel-meddelanden i bolaget (communication.write).'
  }
  const { data, error } = await supabaseService.rpc('gridex_actor_has_company_permission', { p_actor_user_id: actorUserId, p_company_id: companyId, p_permission: 'switching.write' })
  if (error) throw error
  return data === true ? null : 'Automationskontot saknar rätt att hantera leverantörsbyten i bolaget (switching.write).'
}

export async function requireAutomationAccountInCompany(companyId: string): Promise<string> {
  const actorUserId = resolveAutomationActorId()
  const gap = await automationAccountGap(companyId, actorUserId)
  if (gap) throw new AutomationAccountCompanyError(`${gap} Byten som säljare och kundtjänst beställer står stilla.`)
  return actorUserId
}

export type AutomationAccountStatus = { ok: boolean; message: string; nextStep: string | null }

/** The row in the go-live checklist. */
export async function automationAccountStatus(companyId: string): Promise<AutomationAccountStatus> {
  const config = await validateAutomationUserConfig()
  if (!config.ok || !config.userId) return { ok: false, message: 'Automationskontot är inte inställt eller inte aktivt i driftmiljön.', nextStep: 'Driftansvarig anger ett aktivt konto i GRIDEX_AUTOMATION_USER_ID.' }
  const gap = await automationAccountGap(companyId, config.userId)
  return gap ? { ok: false, message: gap, nextStep: FIX } : { ok: true, message: 'Automationskontot är med i bolaget och får genomföra de byten som säljare och kundtjänst beställer.', nextStep: null }
}
