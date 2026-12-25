import { after } from 'next/server'

/** Kallas av formulären som fyller i en uppgift. Ett bolag som en superadmin redan har godkänt aktiveras om det var det sista som saknades.
 * Körs när svaret har skickats, så att sparandet aldrig väntar eller faller på det. Utan bolag prövas alla som väntar. */
export function retryProductionApprovalAfterSave(companyId: string | null): void {
  try {
    after(async () => {
      try { await (await import('@/lib/ediel/productionAttestation')).retryPendingProductionApprovals({ companyId }) }
      catch (error) { console.error('[production-attestation] retry after save failed', { companyId, error }) }
    })
  } catch { /* Utanför en begäran tar bakgrundskörningen över. */ }
}
