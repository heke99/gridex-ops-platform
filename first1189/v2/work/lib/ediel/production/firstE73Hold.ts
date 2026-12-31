import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'

export const FIRST_E73_HOLD = 'first_e73_owner_consent_required'

// Temporärt absolut stopp för nya sändningsförsök, även om avtal och väg är klara.
// Bara meddelandets egen identitet. Referenser i t.ex. APERAK eller UTILTS-ERR är inte frågor.
export function firstE73Held(message: {
  environment: string; direction: string; message_family: string; message_code: string
}): boolean {
  return message.environment === 'production' && message.direction === 'outbound' &&
    !isPrescribedEdielResponse(message) && message.message_family?.trim().toUpperCase() === 'UTILTS' &&
    message.message_code?.trim().toUpperCase() === 'E73'
}
