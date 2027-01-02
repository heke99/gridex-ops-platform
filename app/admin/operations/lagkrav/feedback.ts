import { adminProblem } from '@/lib/admin/adminProblem'
export const NOTICE_FAILURE = 'Registreringen kunde inte bekräftas. Kontrollera uppgiftens status innan du försöker igen.'
export const CONFIRMATION_RETRY_FAILURE = 'Bekräftelsen kunde inte startas om. Ladda om sidan och försök igen.'
export const SIGNER_FAILURE = 'Ändringen kunde inte sparas. Ladda om sidan och försök igen.'
export const SIGNER_NOT_WAITING = 'Fullmakten väntar inte längre på kontrollen. Ladda om sidan.'
export const QUARTERLY_FAILURE = 'Utskicket kunde inte bekräftas. Kontrollera uppgiften och kön innan du försöker igen.'
export const NOTICE_LOG_FAILURE = 'Kvittot har registrerats men loggningen kunde inte bekräftas. Registrera inte igen. Kontakta driftansvarig.'
export const QUARTERLY_LOG_FAILURE = 'Informationen är köad men loggningen kunde inte bekräftas. Skicka inte igen. Kontakta driftansvarig.'
const DENIED = 'Du saknar behörighet att utföra åtgärden.'
// Kvittots avslag från databasen (SV.07, T26, B.Q28). Uppgiften förblir öppen och eskalerad.
export const NOTICE_WRONG_RECIPIENT = 'Mottagaren är inte uppgiftens systemansvariga. Ange systemansvarigs Ediel-ID som anmälan skickades till.'
export const NOTICE_RECIPIENT_UNKNOWN = 'Systemansvarig saknar Ediel-ID. Komplettera mätpunktens nätägare och eskalera anmälan.'
export const NOTICE_INTERNAL_QUEUE = 'Ett internt köbesked är inget leveransbevis. Ange faktisk kanal och kvitto från systemansvarig.'
export const NOTICE_BEFORE_TERMINATION = 'Anmälningstiden ligger före uppsägningstiden. Kontrollera tiderna.'
export const NOTICE_CHANNEL_NOT_APPROVED = 'Kontaktvägen är inte godkänd för nätföretaget vid anmälningstiden. Välj en kontaktväg som plattformsadministratören har godkänt för just det nätföretaget.'
export const NOTICE_CHANNEL_REQUIRED = 'Välj en godkänd kontaktväg för nätföretaget.'
export const NOTICE_FIELDS_REQUIRED = 'Ange mottagare, kontaktväg, kvittoreferens och vad anmälan innehöll.'
export const NOTICE_NEEDS_Z08H = 'Uppsägningen är en hävning. Den anmäls till nätföretaget, och uppgiften stängs när nätföretaget har godkänt anmälan.'
export const NOTICE_KIND_MISSING = 'Uppsägningen saknar uppgift om den är en hävning eller en annan uppsägning. Rätta den registrerade uppsägningen på avtalet.'
export const NOTICE_WITHOUT_TERMINATION = 'Uppgiften saknar uppsägningstid och kan inte stängas här. Registrera leverantörens uppsägning på avtalet.'

export const ASSIGN_FAILURE = 'Ansvarig kunde inte sparas. Läs sidan på nytt innan du försöker igen.'
export const ASSIGN_CHOOSE = 'Välj en person.'
const ASSIGN_NOT_ALLOWED = 'Personen kan inte väljas. Ansvarig måste vara aktiv i bolaget och få ändra uppgifterna. Vid hävning måste personen få godkänna underlaget till hävningen, och kan inte vara den som registrerade eller rättade hävningen eller laddade upp underlaget. För en skyddad kund krävs också rätten till skyddade kunder.'
const ASSIGN_CLOSED = 'Uppgiften är redan stängd.'

const ASSIGN_REFUSALS: ReadonlyArray<readonly [string, string]> = [
  ['termination_notice_forbidden', DENIED],
  ['termination_notice_task_not_found', 'Uppgiften saknas.'],
  ['termination_notice_task_closed', ASSIGN_CLOSED],
  ['termination_notice_responsible_not_allowed', ASSIGN_NOT_ALLOWED],
]

const RECEIPT_REFUSALS: ReadonlyArray<readonly [string, string]> = [
  ['termination_notice_rescission_requires_z08h', NOTICE_NEEDS_Z08H],
  ['termination_notice_kind_missing', NOTICE_KIND_MISSING],
  ['termination_notice_content_required', NOTICE_FIELDS_REQUIRED],
  ['termination_notice_wrong_recipient', NOTICE_WRONG_RECIPIENT],
  ['termination_notice_recipient_unknown', NOTICE_RECIPIENT_UNKNOWN],
  ['termination_notice_internal_queue', NOTICE_INTERNAL_QUEUE],
  ['termination_notice_channel_not_approved', NOTICE_CHANNEL_NOT_APPROVED],
  ['termination_notice_before_termination', NOTICE_BEFORE_TERMINATION],
  ['termination_notice_task_without_termination_time', NOTICE_WITHOUT_TERMINATION],
]

// Only messages written for this page (and the guards' own Swedish denials) are
// shown as they are; everything else, including database errors, gets the fallback.
const DISPLAYABLE_MESSAGES = new Set([
  'Uppgiften saknas.',
  'Uppgiften kan inte ändras i det här bolaget.',
  NOTICE_FIELDS_REQUIRED, NOTICE_NEEDS_Z08H, NOTICE_KIND_MISSING,
  NOTICE_WRONG_RECIPIENT, NOTICE_RECIPIENT_UNKNOWN, NOTICE_INTERNAL_QUEUE, NOTICE_BEFORE_TERMINATION, NOTICE_WITHOUT_TERMINATION,
  NOTICE_CHANNEL_NOT_APPROVED, NOTICE_CHANNEL_REQUIRED,
  'Klockslaget inträffar två gånger. Välj sommartid eller vintertid.',
  'Det angivna klockslaget finns inte i svensk tid.',
  'Vald sommartid eller vintertid gäller inte för det angivna klockslaget.',
  'Uppgiften saknar kund.',
  'Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.',
  'Du saknar aktiv ändringsbehörighet för valt bolag.',
  DENIED, SIGNER_NOT_WAITING, ASSIGN_CHOOSE, ASSIGN_NOT_ALLOWED, ASSIGN_CLOSED,
])

function refusal(error: unknown, known: ReadonlyArray<readonly [string, string]>): string | null {
  const text = error instanceof Error ? error.message : ''
  for (const [code, message] of known) if (text.includes(code)) return message
  return null
}
/** Översätter databasens kända avslag till text för sidan. */
export const noticeReceiptRefusal = (error: unknown) => refusal(error, RECEIPT_REFUSALS)
export const noticeAssignRefusal = (error: unknown) => refusal(error, ASSIGN_REFUSALS)

export function safeMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || 'code' in error) return fallback
  if (error.message === 'Forbidden' || error.message === 'Unauthorized') return DENIED
  return DISPLAYABLE_MESSAGES.has(error.message) ? error.message : fallback
}

const results = new Map([
  ['notice-within', 'Kvittot har registrerats. Anmälan gjordes samma svenska kalenderdag som uppsägningen.'],
  ['notice-after', 'Kvittot har registrerats. Anmälan gjordes efter uppsägningsdagen och är markerad som sen.'],
  ['confirmation-retry', 'Bekräftelsen skickas inom några minuter.'],
  ['confirmation-running', 'Bekräftelsen är redan på väg. Ladda om sidan om en stund.'],
  ['signer-mode', 'Valet är sparat och gäller för nya signeringar.'],
  ['signer-confirmed', 'Kontrollen är klar. Fullmakten gäller och bytet fortsätter när dokumentet är sparat, normalt inom några minuter.'],
  ['signer-refused', 'Fullmakten är återkallad. Bytet väntar på en ny fullmakt.'],
  ['notice-assigned', 'Ansvarig är sparad.'],
  ['quarterly-next', 'Informationen är köad. När mejlet har skickats stängs uppgiften och nästa kvartal schemaläggs.'],
  ['quarterly-end', 'Informationen är köad. När mejlet har skickats stängs uppgiften. Ingen ny påminnelse schemaläggs.'],
])

const errors = new Set([
  ...DISPLAYABLE_MESSAGES, NOTICE_FAILURE, QUARTERLY_FAILURE, ASSIGN_FAILURE, NOTICE_LOG_FAILURE, QUARTERLY_LOG_FAILURE, CONFIRMATION_RETRY_FAILURE, SIGNER_FAILURE,
])

// A link may carry a hint for the operator. It cannot certify delivery.
export function readFeedback(status: unknown, message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined
  if (status === 'error' && errors.has(message)) {
    if (message === 'Uppgiften kan inte ändras i det här bolaget.') return message + ' Kontrollera att du har valt rätt bolag och att du får ändra uppgiften.'
    if (message === DENIED || message === 'Du saknar aktiv ändringsbehörighet för valt bolag.') return message + ' Be en behörig kollega ta hand om uppgiften.'
    if (message === CONFIRMATION_RETRY_FAILURE || message === SIGNER_FAILURE) {
      return adminProblem('GX-LEGAL-SAVE',message,'verify')
    }
    return message
  }
  if (status === 'ok') return results.get(message)
}
