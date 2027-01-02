import { OWN_PRICE_AUTHOR_REQUIRED, SAVED_TERMS_REQUIRED } from '@/lib/customer-contracts/ownPriceAuthor'
import { isSigningRefusalMessage, PRICE_AREA_MISSING_MESSAGE, PRICE_ROW_MISSING_MESSAGE } from '@/lib/customer-contracts/signingRefusal'
import { INCOMPLETE_DRAFT_SIGNING_MESSAGE } from '@/lib/customer-contracts/organizationSigning'
import { INVOICE_FEE_REFUSED_MESSAGE } from '@/lib/customer-contracts/invoiceFeeRule'

const accessAdvice = 'Be bolagets administratör kontrollera din behörighet innan du fortsätter.'
const customerAdvice = new Set([
  accessAdvice,
  'Kunden hanteras av behörig handläggare.',
  'Kunden hittades inte.',
  'Du saknar behörighet för valt bolag.',
  'Du saknar behörighet för kundens bolag.',
  'Du saknar aktiv ändringsbehörighet för valt bolag.',
  'Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.',
])

function knownCustomerAdvice(message: string) {
  if (['Unauthorized', 'Forbidden', 'Behörighetskontrollen kunde inte verifieras.'].includes(message)) return accessAdvice
  return customerAdvice.has(message) ? message : null
}

export const earlyStartNotice = 'Kundens begäran om tidig start har registrerats.'
export const earlyStartError = 'Begäran kunde inte registreras. Kontrollera datum, underlag och om en begäran redan finns.'
export const signatureEvidenceAdvice = 'Signeringen behöver registreras via kundens signeringslänk eller import av ett redan signerat PDF-avtal. Behåll Väntar signering när anläggningskopplingen sparas.'
const unconfirmed = 'Signeringslänkens läge kunde inte bekräftas. Kontrollera befintliga länkar och utskick innan du skapar en ny länk.'
const signatureMessages = new Set([
  // Version 2 gör klart avtal med handskrivet pris före utskicket och kan då neka med de här beskeden.
  PRICE_AREA_MISSING_MESSAGE, PRICE_ROW_MISSING_MESSAGE,
  'Avtalet har egna tillägg och kan inte skickas för underskrift. Det går inte att rätta i det här avtalet. Skapa ett nytt avtal utan tilläggen, eller välj ett avtal från prislistan där de ingår.',
  'Avtalets villkor kunde inte göras klara. Ladda om sidan och försök igen.',
  'Avtalet har ändrats. Ladda om sidan och försök igen.',
  'Välj elområde (SE1–SE4). Ett fast pris gäller i kundens elområde.',
  'Elområde saknas. Välj en anläggning eller mätpunkt som har elområde SE1–SE4. Ett fast pris gäller i kundens elområde.',
  'Det fasta priset måste vara större än 0 öre/kWh.',
  'Ett eget portfölj- eller mixavtal kan inte skickas för underskrift, eftersom portföljens andelar saknas. Välj ett avtal från prislistan eller en annan avtalstyp.',
  'Ett avtal med handskrivet pris kan inte skickas för underskrift med egna tillägg. Ta bort tilläggen eller välj ett avtal från prislistan där de ingår.',
  unconfirmed, earlyStartError, signatureEvidenceAdvice, INCOMPLETE_DRAFT_SIGNING_MESSAGE, INVOICE_FEE_REFUSED_MESSAGE,
  'Ditt medlemskap i bolaget behöver vara aktivt för att begära underskrift.',
  'Formuläret har ändrats. Ladda om sidan innan du skickar en signeringslänk.',
  'Bolaget måste vara aktivt innan signeringslänken kan skickas.',
  'Kundavtalet hittades inte.',
  'Avtalet tillhör inte kunden eller bolaget.',
  'Avtalet hittades inte för kunden. Läs om sidan och försök igen.',
  'Avtalet kan inte skickas för signering i nuvarande status.',
  'Avtalet är redan signerat.',
  'Avtalet behöver en verifierad koppling till kundens anläggning. Välj och spara anläggningen på kundkortets avtal innan signeringslänken skickas.',
  'Kunden måste ha en giltig e-postadress för online-signering.',
  'Använd den e-postadress som är sparad på kundkortet.',
  SAVED_TERMS_REQUIRED, OWN_PRICE_AUTHOR_REQUIRED,
  'Spara först kundens e-postadress på kundkortet.',
  'Signeringsläget har ändrats. Ladda om sidan innan du skapar en ny länk.',
  'Nya avtal om elproduktion är avstängda för bolaget. Avtalet kan inte skapas, skickas för signering eller signeras. Löpande avtal påverkas inte.',
  'Signeringslänken kan inte skickas. Bolagets e-postavsändare är inte klar för avtalsmejl. Kontrollera bolagets e-postinställningar.',
])

// Samma besked kontrolleras både före omdirigering och när sidan öppnas.
// Avsändarkontrollen kan rapportera flera brister. Tillåt bara hela kända listor.
export function signatureAdvice(value: unknown): string {
  const message = value instanceof Error ? value.message : value
  if (typeof message !== 'string') return unconfirmed
  if (signatureMessages.has(message) || isSigningRefusalMessage(message)) return message
  const prefix = 'Signeringslänken kan inte skickas. Bolagets e-postinställningar saknar '
  if (message.startsWith(prefix) && message.endsWith('.')) {
    const parts = message.slice(prefix.length, -1).split(', ')
    const allowed = ['en avsändaradress', 'en verifierad domän', 'en aktiv mall för avtalsbekräftelse', 'att avtalsbekräftelsen är påslagen']
    const missing = allowed.filter(part => parts.includes(part))
    if (missing.length && prefix + missing.join(', ') + '.' === message) return message
  }
  return knownCustomerAdvice(message) ?? unconfirmed
}

// Behåll de kända beskeden i omdirigeringen. Lägg till nästa steg i vyn.
function withNextStep(message: string): string {
  switch (message) {
    case 'Kunden hittades inte.':
      return message + ' Öppna kundlistan och välj kunden på nytt.'
    case 'Kundavtalet hittades inte.':
    case 'Avtalet tillhör inte kunden eller bolaget.':
      return message + ' Öppna kundkortet och välj rätt avtal.'
    case 'Avtalet kan inte skickas för signering i nuvarande status.':
      return message + ' Kontrollera avtalets status på kundkortet.'
    case 'Avtalet är redan signerat.':
      return message + ' Kontrollera signeringstiden högst upp på sidan.'
    case 'Kunden måste ha en giltig e-postadress för online-signering.':
      return message + ' Kontrollera adressen med kunden och spara den på kundkortet.'
    case 'Kunden hanteras av behörig handläggare.':
      return message + ' Lämna över ärendet till en behörig kollega.'
    case 'Ditt medlemskap i bolaget behöver vara aktivt för att begära underskrift.':
    case 'Du saknar behörighet för valt bolag.':
    case 'Du saknar behörighet för kundens bolag.':
    case 'Du saknar aktiv ändringsbehörighet för valt bolag.':
      return message + ' ' + accessAdvice
    case 'Bolaget är pausat eller inte operativt. Ändringar är blockerade tills bolaget återaktiveras.':
    case 'Bolaget måste vara aktivt innan signeringslänken kan skickas.':
      return message + ' Be systemansvarig kontrollera bolagets status.'
    case 'Kunden saknar bolagskoppling och kan därför inte ändras säkert.':
      return message + ' Be systemansvarig kontrollera vilket bolag kunden tillhör.'
    case 'Anläggningen tillhör inte kunden eller bolaget.':
    case 'Avtalets mätpunkt kunde inte bekräftas för anläggningen.':
      return message + ' Kontrollera anläggningen och mätpunkten på kundkortet.'
    default:
      return message
  }
}

export function signaturePageAdvice(value: unknown): string {
  const message = signatureAdvice(value)
  if (message.startsWith('Signeringslänken kan inte skickas. Bolagets e-postinställningar saknar ')) {
    return message + ' Be bolagets administratör komplettera inställningarna.'
  }
  return withNextStep(message)
}

export function documentAdvice(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  switch (message) {
    case 'Kunden saknar bolagskoppling och kan därför inte ändras säkert.':
    case 'Anläggningen tillhör inte kunden eller bolaget.':
    case 'Välj anläggning och bekräfta att den signerade fullmakten omfattar leverantörsbyte.':
    case 'Välj ett signerat avtal för den här kunden och anläggningen.':
    case 'Avtalets mätpunkt kunde inte bekräftas för anläggningen.':
      return withNextStep(message)
    default:
      return withNextStep(knownCustomerAdvice(message) ?? 'Kontrollera att rätt kund, bolag och anläggning är valda innan du laddar upp dokumentet.')
  }
}

export function periodAdvice(error: unknown): string {
  switch (error instanceof Error ? error.message : '') {
    case 'Välj Ediel-miljö för mätvärdesbegäran.':
      return 'Välj miljö för mätvärdesbegäran.'
    case 'Periodens sista dag kan inte vara före den första.':
      return 'Välj ett slutdatum som inte ligger före startdatumet.'
    case 'Periodens första dag måste anges som YYYY-MM-DD.':
    case 'Periodens första dag är inte ett giltigt kalenderdatum.':
      return 'Ange ett giltigt startdatum för mätvärdena.'
    case 'Periodens sista dag måste anges som YYYY-MM-DD.':
    case 'Periodens sista dag är inte ett giltigt kalenderdatum.':
      return 'Ange ett giltigt slutdatum för mätvärdena.'
    default:
      return 'Kontrollera mätvärdesperiodens startdatum och slutdatum.'
  }
}

export function meteringPointAdvice(issues: ReadonlyArray<{ path: readonly PropertyKey[] }>): string {
  const advice = issues.map(issue => {
    switch (issue.path[0]) {
      case 'meter_point_id': return 'Ange mätpunktens nummer.'
      case 'site_id': return 'Välj anläggning.'
      case 'grid_owner_id': return 'Välj nätägare.'
      case 'measurement_type': return 'Välj vad mätpunkten mäter.'
      case 'reading_frequency': return 'Välj hur ofta mätpunkten läses av.'
      case 'price_area_code': return 'Välj elområde.'
      case 'status': return 'Välj status för mätpunkten.'
      default: return 'Öppna kundkortet igen och kontrollera att rätt kund och anläggning är valda.'
    }
  })
  return 'Mätpunkten kunde inte sparas. ' + [...new Set(advice)].join(' ')
}

export function endedMandateAdvice(status: 'revoked' | 'replaced' | 'expired') {
  const reason = { revoked: 'återkallad', replaced: 'ersatt', expired: 'utgången' }[status]
  return `Fullmakten är ${reason}. Be kunden om en ny fullmakt.`
}
