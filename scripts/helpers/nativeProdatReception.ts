import { prodatCatalogEdition } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'

/** En gemensam tid för nya syntetiska PRODAT-svar, originalmejlet och den förväntade profilen. */
export function nativeProdatReception(received = new Date()) {
  const { associationAssignedCode: selectedVersion, guideVersion, guideRevision } = prodatCatalogEdition(received)
  return {
    received, receivedAt: received.toISOString(), edition: `${guideVersion}:r${guideRevision}`,
    version: { selectedVersion, messageTypeToken: prodatMessageTypeToken(selectedVersion) },
  }
}

export type NativeProdatMail = ReturnType<typeof nativeProdatReception> & { wire: string }
