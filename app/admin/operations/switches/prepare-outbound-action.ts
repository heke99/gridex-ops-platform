'use server'
// Förbereder Z03 från knappen och visar skälet när det stoppas. Ett fel som kastas från en
// serveråtgärd döljs för handläggaren i drift, så det väntade skälet skickas tillbaka som ett svar.
import { unstable_rethrow } from 'next/navigation'
import { queueSupplierSwitchOutboundAction } from '@/app/admin/cis/actions'
import { prepareSwitchZ03Action } from '@/app/admin/ediel/actions'
import { ProdatRenderValidationError } from '@/lib/ediel/prodat/engine'
import { RouteDecisionBlockedError } from '@/lib/ediel/flows/routeDecisionContext'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { heldBasisText } from '@/lib/ediel/production/registeredBasisText'
import { traceApiError } from '@/lib/http/apiError'
import { userFacingMessage } from '@/lib/http/userMessage'

export type PrepareSwitchOutboundResult = { error: string } | null

/** Meddelandet gick inte att skriva. Koderna är för felsökning, handläggaren får skälet i klartext. */
function renderText(error: unknown): string {
  if (!(error instanceof ProdatRenderValidationError)) return ''
  const reasons = [...new Set(error.issues.map(issue => issue.code === 'PRODAT_INVOICEE_VALUE_MISMATCH' || issue.code === 'PRODAT_INVOICEE_EVIDENCE_INVALID'
    ? 'Ärendets uppgift om fakturamottagare stämmer inte med de godkända kunduppgifterna' : issue.title))]
  return `Anmälan kunde inte skapas. ${reasons.join('. ')}.`
}

async function withReason(work: () => Promise<void>): Promise<PrepareSwitchOutboundResult> {
  try {
    await work()
    return null
  } catch (error) {
    unstable_rethrow(error)
    if ((error instanceof Error && error.message === 'Forbidden') ||
        (error instanceof EdielExecutionFailure && error.disposition.kind === 'security_quarantine' &&
        ['EDIEL_TENANT_ACTOR_FORBIDDEN', 'EDIEL_TENANT_PERMISSION_FORBIDDEN'].includes(error.disposition.code))) {
      traceApiError('supplier_switch_prepare_outbound', error)
      return { error: 'Utskicket kräver ett aktivt medlemskap och rätt behörighet i det valda bolaget. Be bolagets administratör kontrollera din åtkomst.' }
    }
    if (error instanceof RouteDecisionBlockedError) {
      traceApiError('supplier_switch_prepare_outbound', error)
      const codes = new Set(error.decision.blockingReasons.map(issue => issue.code))
      const messages = []
      if (codes.has('production_send_locked')) messages.push('Bolaget får inte skicka till nätägaren ännu.')
      if (codes.has('production_route_profile_not_ready')) messages.push('Kopplingen till nätägaren saknas eller är inte klar.')
      if (codes.has('missing_route')) messages.push('Kopplingen till nätägaren saknas.')
      if (codes.has('ambiguous_route')) messages.push('Det finns flera kopplingar till nätägaren, och systemet kan inte välja mellan dem.')
      if (codes.has('missing_company_actor_setting')) messages.push('Bolagets Ediel-id saknas.')
      if (codes.has('ambiguous_sender_settings')) messages.push('Bolaget har flera Ediel-id, och systemet kan inte välja mellan dem.')
      if (codes.has('missing_grid_owner_id')) messages.push('Anläggningen saknar nätägare.')
      if (!messages.length) messages.push('Kopplingen till nätägaren kunde inte godkännas.')
      messages.push('Kontakta support, som kontrollerar bolagets koppling till nätägaren.')
      return { error: messages.join(' ') }
    }
    const held = renderText(error) || (error instanceof Error ? heldBasisText(error.message) : '')
    return { error: held || userFacingMessage(error, { context: 'supplier_switch_prepare_outbound', fallback: 'Anmälan kunde inte göras. Försök igen, eller kontakta support om felet är kvar.' }) }
  }
}

export async function prepareSwitchOutboundAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  return withReason(() => queueSupplierSwitchOutboundAction(form))
}

/** Första meddelandet på ett köat byte använder samma behörighets- och startkontroller som kundkortet. */
export async function prepareInitialSwitchOutboundAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  const { prepareInitialSwitchEdielFromCustomerAction } = await import('@/app/admin/customers/[id]/switch-actions')
  return withReason(() => prepareInitialSwitchEdielFromCustomerAction(form))
}

/** Anmälan på kundkortet och i ärendet: samma åtgärd som förut, men skälet visas när den stoppas. */
export async function prepareZ03WithReasonAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  return withReason(() => prepareSwitchZ03Action(form))
}
