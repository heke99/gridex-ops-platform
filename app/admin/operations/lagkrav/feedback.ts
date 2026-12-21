export const NOTICE_FAILURE = 'Registreringen kunde inte bekräftas. Kontrollera uppgiftens status innan du försöker igen.'
export const QUARTERLY_FAILURE = 'Utskicket kunde inte bekräftas. Kontrollera uppgiften och kön innan du försöker igen.'
export const NOTICE_LOG_FAILURE = 'Kvittot har registrerats men loggningen kunde inte bekräftas. Registrera inte igen. Kontakta driftansvarig.'
export const QUARTERLY_LOG_FAILURE = 'Informationen är köad men loggningen kunde inte bekräftas. Skicka inte igen. Kontakta driftansvarig.'
const DENIED = 'Du saknar behörighet att utföra åtgärden.'

// Only messages written for this page (and the guards' own Swedish denials) are
// shown as they are; everything else, including database errors, gets the fallback.
const DISPLAYABLE_MESSAGES = new Set([
  'Uppgiften saknas.',
  'Uppgiften kan inte ändras i det här bolaget.',
  'Ange kanal och kvittoreferens.',
  'Klockslaget inträffar två gånger. Välj sommartid eller vintertid.',
  'Det angivna klockslaget finns inte i svensk tid.',
  'Vald sommartid eller vintertid gäller inte för det angivna klockslaget.',
  'Uppgiften saknar kund.',
  'Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.',
  'Du saknar aktiv ändringsbehörighet för valt bolag.',
])

export function safeMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || 'code' in error) return fallback
  if (error.message === 'Forbidden' || error.message === 'Unauthorized') return DENIED
  return DISPLAYABLE_MESSAGES.has(error.message) ? error.message : fallback
}

const results = new Map([
  ['notice-within', 'Kvittot har registrerats. Anmälningstiden ligger inom den interna fristen.'],
  ['notice-after', 'Kvittot har registrerats. Anmälningstiden ligger efter den interna fristen.'],
  ['quarterly-next', 'Informationen är köad och nästa kvartal är schemalagt.'],
  ['quarterly-end', 'Informationen är köad. Ingen ny påminnelse schemalades.'],
])

const errors = new Set([
  ...DISPLAYABLE_MESSAGES, DENIED, NOTICE_FAILURE, QUARTERLY_FAILURE, NOTICE_LOG_FAILURE, QUARTERLY_LOG_FAILURE,
])

// A link may carry a hint for the operator. It cannot certify delivery.
export function readFeedback(status: unknown, message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined
  if (status === 'error' && errors.has(message)) return message
  if (status === 'ok') return results.get(message)
}
