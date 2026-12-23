'use server'
// Förbereder Z03 från knappen och visar skälet när det stoppas. Ett fel som kastas från en
// serveråtgärd döljs för handläggaren i drift, så det väntade skälet skickas tillbaka som ett svar.
import { unstable_rethrow } from 'next/navigation'
import { queueSupplierSwitchOutboundAction } from '@/app/admin/cis/actions'
import { heldBasisText } from '@/lib/ediel/production/registeredBasisText'
import { userFacingMessage } from '@/lib/http/userMessage'

export type PrepareSwitchOutboundResult = { error: string } | null

export async function prepareSwitchOutboundAction(_previous: PrepareSwitchOutboundResult, form: FormData): Promise<PrepareSwitchOutboundResult> {
  try {
    await queueSupplierSwitchOutboundAction(form)
    return null
  } catch (error) {
    unstable_rethrow(error)
    const held = error instanceof Error ? heldBasisText(error.message) : ''
    return { error: held || userFacingMessage(error, { context: 'supplier_switch_prepare_outbound', fallback: 'Utskicket kunde inte förberedas. Försök igen, eller kontakta drift om felet kvarstår.' }) }
  }
}
