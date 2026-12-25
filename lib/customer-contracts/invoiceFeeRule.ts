/**
 * Fakturaavgift på elavtal, elmarknadslagen (2026:1281) 12 kap. 28 § från den 1 januari 2027 (25.18).
 * Ett uttagsavtal med en konsument som tecknas från den dagen kan inte ha fakturaavgift. Databasen har samma spärr
 * (gridex_guard_consumer_invoice_fee_v1). Företag, egen avgift för pappersfaktura och äldre avtal ändras inte.
 * Ren modul utan databas.
 */
export const CONSUMER_INVOICE_FEE_FREE_FROM = '2027-01-01'
export const CONSUMER_INVOICE_FEE_REFUSAL_CODE = 'consumer_contract_invoice_fee_not_allowed'

export const CONSUMER_INVOICE_FEE_REFUSED_MESSAGE =
  'Fakturaavgiften ska vara 0 kr. Från den 1 januari 2027 får en konsument inte betala för att få sin faktura (12 kap. 28 § elmarknadslagen).'
export const CONSUMER_OFFER_INVOICE_FEE_REFUSED_MESSAGE =
  'Avtalsmallen har en fakturaavgift och kan inte tecknas av en konsument från den 1 januari 2027. Publicera en version med 0 kr i fakturaavgift eller välj en annan mall.'
export const INVOICE_FEE_NOTICE =
  'Från den 1 januari 2027 är fakturaavgiften 0 kr för nya avtal med konsumenter (12 kap. 28 § elmarknadslagen). Avtal med företag, avgift för pappersfaktura och äldre avtal ändras inte här. Lagen kan gälla även dem, så stäm av med en jurist.'

export const CONSUMER_OFFER_FORECAST_MESSAGE =
  'Mallen kan inte tecknas av privatpersoner från den 1 januari 2027. Publicera en version med 0 kr i fakturaavgift.'

/** Mallen är till för konsumenter och har en avgift. Gäller oberoende av dagens datum, så att varningen syns i förväg. */
export const consumerOfferHasInvoiceFee = (offer: { customer_type?: string | null; energy_direction?: string | null; invoice_fee_sek?: number | string | null }): boolean =>
  offer.customer_type !== 'business' && offer.energy_direction !== 'production' && Number(offer.invoice_fee_sek ?? 0) > 0

/** Öppnar mallen med fakturaavgiften satt till 0 kr och allt annat oförändrat. Sparandet skapar versionen. */
export const zeroInvoiceFeeVersionHref = (companyId: string, offerId: string): string =>
  `/admin/contracts?company_id=${encodeURIComponent(companyId)}&edit_offer=${encodeURIComponent(offerId)}&invoice_fee=0#create-contract`

/** Dagen i svensk tid. */
export const swedishDay = (now: Date = new Date()): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)

export function consumerInvoiceFeeRefused(input: {
  customerType: string | null | undefined
  energyDirection?: string | null
  invoiceFeeSek: number | string | null | undefined
  /** Dagen avtalet tecknas, ÅÅÅÅ-MM-DD. Utan värde gäller i dag. */
  agreedOn?: string | null
}): boolean {
  return input.customerType === 'private' && input.energyDirection !== 'production'
    && Number(input.invoiceFeeSek ?? 0) > 0
    && (input.agreedOn ?? swedishDay()) >= CONSUMER_INVOICE_FEE_FREE_FROM
}

export const isConsumerInvoiceFeeRefusal = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && 'message' in error && String(error.message).includes(CONSUMER_INVOICE_FEE_REFUSAL_CODE))
