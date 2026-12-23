/**
 * The payment methods a company can offer (ellagen 9 kap. 29 §, from 2027 elmarknadslagen
 * 12 kap. 30 §). Not the invoice delivery method (e-mail, paper, e-invoice): that says how the
 * invoice reaches the customer, this says how the customer pays it.
 *
 * Pure module: usable on the server, in client components and in tests. The database checks the
 * same values and derives the same contract text (20261231940000).
 */
export const PAYMENT_METHODS = ['bankgiro_ocr', 'direct_debit', 'e_invoice_bank', 'swish', 'card'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_METHOD_LABELS: Readonly<Record<PaymentMethod, string>> = Object.freeze({
  bankgiro_ocr: 'Bankgiro med OCR-nummer',
  direct_debit: 'Autogiro',
  e_invoice_bank: 'E-faktura i internetbanken',
  swish: 'Swish',
  card: 'Kort',
})

export const PAYMENT_METHOD_DESCRIPTIONS: Readonly<Record<PaymentMethod, string>> = Object.freeze({
  bankgiro_ocr: 'Kunden betalar fakturan själv till bankgiro med fakturans OCR-nummer.',
  direct_debit: 'Beloppet dras från kundens konto på förfallodagen. Kräver kundens medgivande.',
  e_invoice_bank: 'Kunden godkänner fakturan i sin internetbank.',
  swish: 'Kunden betalar fakturan med Swish.',
  card: 'Kunden betalar fakturan med kort.',
})

/** How each method reads in the contract. */
const CONTRACT_PHRASES: Readonly<Record<PaymentMethod, string>> = Object.freeze({
  bankgiro_ocr: 'faktura via bankgiro med OCR-nummer',
  direct_debit: 'autogiro (efter kundens medgivande)',
  e_invoice_bank: 'e-faktura i internetbanken',
  swish: 'Swish',
  card: 'kort',
})

export const MINIMUM_PAYMENT_METHODS = 2
export const PAYMENT_METHODS_LEGAL_REASON =
  'Ellagen 9 kap. 29 § kräver att en elleverantör erbjuder kunden flera betalningssätt. Från 2027 står samma krav i elmarknadslagen 12 kap. 30 §. Kunden får inte missgynnas för sitt val.'

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && (PAYMENT_METHODS as readonly string[]).includes(value)
}

/** The text the contract and the summary print, or null when nothing is chosen. */
export function paymentMethodsContractText(methods: readonly PaymentMethod[]): string | null {
  const parts = methods.map((method) => CONTRACT_PHRASES[method])
  if (!parts.length) return null
  const text = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} eller ${parts.at(-1)}`
  return text[0].toUpperCase() + text.slice(1)
}

export const PAYMENT_METHOD_CHANGE_STATUSES = ['requested', 'awaiting_consent', 'active', 'failed', 'cancelled', 'replaced'] as const
export type PaymentMethodChangeStatus = (typeof PAYMENT_METHOD_CHANGE_STATUSES)[number]

export const PAYMENT_METHOD_STATUS_LABELS: Readonly<Record<PaymentMethodChangeStatus, string>> = Object.freeze({
  requested: 'Begärt',
  awaiting_consent: 'Väntar på medgivande',
  active: 'Aktivt',
  failed: 'Misslyckat',
  cancelled: 'Avbrutet',
  replaced: 'Ersatt',
})

export const PAYMENT_METHOD_SYNC_STATUSES = ['waiting_provider_field', 'acknowledged', 'failed', 'cancelled'] as const
export type PaymentMethodSyncStatus = (typeof PAYMENT_METHOD_SYNC_STATUSES)[number]

export const PAYMENT_METHOD_SYNC_LABELS: Readonly<Record<PaymentMethodSyncStatus, string>> = Object.freeze({
  waiting_provider_field: 'Väntar på bekräftat fält hos leverantören – ändra manuellt och kvittera',
  acknowledged: 'Ändrat hos leverantören, kvitterat av personal',
  failed: 'Kunde inte ändras hos leverantören',
  cancelled: 'Avbruten',
})

export const PAYMENT_METHOD_CHANNEL_LABELS: Readonly<Record<string, string>> = Object.freeze({
  ops: 'Personal på kundkortet',
  portal: 'Kunden på Mina sidor',
  staff_api: 'Kundtjänst via API',
})
