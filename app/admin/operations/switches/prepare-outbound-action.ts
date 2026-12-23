'use server'
// Förbereder Z03 från knappen och visar skälet när det stoppas. Ett fel som kastas från en
// serveråtgärd döljs för handläggaren i drift, så det väntade skälet skickas tillbaka som ett svar.
import { unstable_rethrow } from 'next/navigation'
import { queueSupplierSwitchOutboundAction } from '@/app/admin/cis/actions'
import { prepareSwitchZ03Action } from '@/app/admin/ediel/actions'
import { heldBasisText } from '@/lib/ediel/production/registeredBasisText'
import { userFacingMessage } from '@/lib/http/userMessage'

export type PrepareSwitchOutboundResult = { error: string } | null

async function withReason(work: () => Promise<void>): Promise<PrepareSwitchOutboundResult> {
  try {
    await work()
    return null
  } catch (error) {
    unstable_rethrow(error)
    const held = error instanceof Error ? heldBasisText(error.message) : ''
    return { error: held || userFacingMessage(error, { context: 'supplier_switch_prepare_outbound', fallback: 'Utskicket kunde inte förberedas. Försök igen, eller kontakta drift om felet kvarstår.' }) }
  }
}

export async function prepareSwitchOutboundAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  return withReason(() => queueSupplierSwitchOutboundAction(form))
}

/** "Förbered Z03" på kundkortet och i ärendet: samma åtgärd som förut, men skälet visas när den stoppas. */
export async function prepareZ03WithReasonAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  return withReason(() => prepareSwitchZ03Action(form))
}
