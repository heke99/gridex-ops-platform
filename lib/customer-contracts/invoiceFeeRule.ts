/**
 * Fakturaavgift på elavtal, elmarknadslagen (2026:1281) 12 kap. 28 §, i sak samma regel som 9 kap. 27 § ellagen (25.18).
 * En elanvändare betalar inget för att få sin faktura. Det gäller konsumenter, företag och föreningar, och både
 * elektronisk faktura och pappersfaktura. Produktionsavtal, påminnelse- och kravavgifter och övriga avgifter berörs inte.
 * Nya avtal med avgift nekas, och databasen har samma spärr (gridex_guard_consumer_invoice_fee_v1). Äldre avtal ändras
 * inte, men nya fakturor får ingen rad för avgiften. Ren modul utan databas.
 */
export const INVOICE_FEE_REFUSAL_CODE = 'consumer_contract_invoice_fee_not_allowed'

export const INVOICE_FEE_REFUSED_MESSAGE =
  'Fakturaavgiften ska vara 0 kr. En elanvändare får inte betala för att få sin faktura, inte heller på papper (12 kap. 28 § elmarknadslagen).'
export const OFFER_INVOICE_FEE_REFUSED_MESSAGE =
  'Avtalsmallen har en avgift för fakturan och kan inte tecknas. Publicera en version utan avgiften eller välj en annan mall.'
export const INVOICE_FEE_NOTICE =
  'Fakturaavgiften är 0 kr för alla elavtal, även för företag och för faktura på papper (12 kap. 28 § elmarknadslagen). Äldre avtal ändras inte, men avgiften tas inte med på nya fakturor. Påminnelse- och kravavgifter berörs inte.'
export const OFFER_INVOICE_FEE_MESSAGE =
  'Mallen har en fakturaavgift och kan inte tecknas. Publicera en version med 0 kr i fakturaavgift.'
/** Står i fakturaunderlaget när avtalet har en avgift som inte tas ut. */
export const INVOICE_FEE_WAIVED_NOTICE = 'Fakturaavgift 0 kr enligt lag'

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields => value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
const FEE_CODES = ['invoice_fee', 'invoice_administration_fee']
// Samma mönster finns i gridex_is_invoice_fee_component_v1. Ändra båda.
const FEE_WORDS = /pappersfaktur|paper[ _-]?invoice|invoice[ _-]?(administration[ _-]?)?fee|faktur[a-zåäö]*[ _-]?(administrations?[ _-]?)?avgift|avgift för [a-zåäö ]*faktur|avi(serings)?[ _-]?avgift/
const OTHER_FEE_WORDS = /påminn|paminn|krav|inkass|dröjsm|drojsm|reminder|collection|dunning|overdue|late[ _-]?(fee|payment)/

/** Är priskomponenten en avgift för fakturan, på papper eller elektroniskt? Läser både sparade rader och prismotorns. */
export function isInvoiceFeeComponent(value: unknown): boolean {
  const row = fields(value), metadata = fields(row.metadata)
  const codes = [row.component_code, row.componentCode, row.component_type, row.componentType, metadata.component_code, metadata.component_key]
    .filter((code): code is string => typeof code === 'string').map(code => code.trim().toLowerCase())
  if (codes.some(code => FEE_CODES.includes(code))) return true
  const names = [row.name, row.label, row.customer_name, row.invoice_line_name].filter((name): name is string => typeof name === 'string').map(name => name.toLowerCase())
  const text = [...codes, ...names].join(' ')
  if (OTHER_FEE_WORDS.test(text)) return false
  // Ett tillägg som bara gäller den som får sin faktura på papper är en avgift för pappersfaktura, vad det än heter.
  const methods = fields(row.conditions).invoice_delivery_methods
  return FEE_WORDS.test(text) || (Array.isArray(methods) && methods.length === 1 && methods[0] === 'paper')
}

/** Beloppet för den högsta avgiften för fakturan bland raderna. Rader som inte är valda i avtalet räknas inte. */
export const invoiceFeeAmount = (rows: unknown): number => (Array.isArray(rows) ? rows : []).reduce((highest: number, value) => {
  const row = fields(value)
  if (row.selected === false || row.eligible === false || (row.calculation_inclusion ?? row.calculationInclusion) === 'excluded') return highest
  const amount = Number(row.amount ?? row.value ?? 0)
  return amount > highest && isInvoiceFeeComponent(row) ? amount : highest
}, 0)
export const hasInvoiceFeeComponent = (rows: unknown): boolean => invoiceFeeAmount(rows) > 0

type Offer = { energy_direction?: string | null; invoice_fee_sek?: number | string | null; optional_fee_lines?: unknown }
/** Mallen gäller uttag och har en fakturaavgift. */
export const offerHasInvoiceFee = (offer: Offer): boolean =>
  offer.energy_direction !== 'production'
    && (Number(offer.invoice_fee_sek ?? 0) > 0 || hasInvoiceFeeComponent(offer.optional_fee_lines))

/** Öppnar mallen med fakturaavgiften satt till 0 kr och allt annat oförändrat. Sparandet skapar versionen. */
export const zeroInvoiceFeeVersionHref = (companyId: string, offerId: string): string =>
  `/admin/contracts?company_id=${encodeURIComponent(companyId)}&edit_offer=${encodeURIComponent(offerId)}&invoice_fee=0#create-contract`

/** Dagen i svensk tid. */
export const swedishDay = (now: Date = new Date()): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(now)

export function invoiceFeeRefused(input: {
  energyDirection?: string | null
  invoiceFeeSek: number | string | null | undefined
  /** Övriga avgiftsrader i avtalet eller mallen. */
  components?: unknown
  /** Dagen avtalet tecknades, ÅÅÅÅ-MM-DD. Ett avtal från en tidigare dag kan läsas in som det är. Utan värde gäller i dag. */
  agreedOn?: string | null
}): boolean {
  return input.energyDirection !== 'production'
    && (Number(input.invoiceFeeSek ?? 0) > 0 || hasInvoiceFeeComponent(input.components))
    && (input.agreedOn ?? swedishDay()) >= swedishDay()
}

export const isInvoiceFeeRefusal = (error: unknown): boolean =>
  Boolean(error && typeof error === 'object' && 'message' in error && String(error.message).includes(INVOICE_FEE_REFUSAL_CODE))
