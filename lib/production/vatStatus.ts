/** PB.09, NY.65. The status on the day of delivery decides. It is never derived from the customer type. */
export type VatStatusKind = 'exempt' | 'taxable' | 'outside_vat' | 'foreign_seller'
export type CustomerVatStatus = {
  id: string; sequence: number; status: VatStatusKind; validFrom: string; vatNumber: string | null; registeredForOtherBusiness: boolean
  decisionDate: string | null; decisionRef: string | null; statedBy: string; statedAt: string; createdAt: string
}

export const VAT_EXEMPTION_TEXT = 'Undantag från skatteplikt enligt 18 kap. 4 § mervärdesskattelagen'
export const VAT_STATUS_LABELS: Record<VatStatusKind, string> = {
  exempt: 'Undantagen från moms', taxable: 'Momspliktig', outside_vat: 'Utanför momsen (handläggare avgör)', foreign_seller: 'Utan etablering i Sverige (handläggare avgör)',
}

/** The latest start date applies. Of two rows with the same start date, the later registered one. */
export function vatStatusOn<T extends Pick<CustomerVatStatus, 'validFrom' | 'sequence'>>(day: string, statuses: readonly T[]): T | null {
  return statuses.filter(row => row.validFrom <= day)
    .sort((a, b) => a.validFrom === b.validFrom ? b.sequence - a.sequence : a.validFrom < b.validFrom ? 1 : -1)[0] ?? null
}

export const EXEMPTION_LIMIT_SEK = 120_000
/** The company only sees its own compensation. The customer is responsible for the total. */
export function exemptionLimitAlert(input: { yearTotalsSek: readonly string[]; warningDistanceSek: string | null }): 'over' | 'near' | null {
  const largest = Math.max(0, ...input.yearTotalsSek.map(Number))
  if (!Number.isFinite(largest)) throw new Error('exemption_total_invalid')
  if (largest > EXEMPTION_LIMIT_SEK) return 'over'
  return input.warningDistanceSek !== null && largest >= EXEMPTION_LIMIT_SEK - Number(input.warningDistanceSek) ? 'near' : null
}

const ERRORS: Record<string, string> = {
  customer_vat_status_forbidden: 'Du saknar behörighet att ändra kundens momsstatus.',
  customer_vat_status_customer_not_found: 'Kunden hittades inte.',
  customer_vat_status_number_mismatch: 'Momspliktig kund måste ha ett momsnummer. Andra kunder ska inte ha något.',
  customer_vat_status_decision_required: 'Kunden är momsregistrerad för annan verksamhet och är därför momspliktig även för elen. Undantag kräver Skatteverkets beslut med datum och beteckning.',
  customer_vat_status_before_decision: 'Undantaget kan gälla tidigast från dagen för Skatteverkets beslut.',
}
export const vatStatusErrorText = (message: unknown): string => ERRORS[String(message)] ?? 'Uppgifterna är ofullständiga eller felaktiga. Kontrollera datum, momsnummer och vem som lämnade uppgiften.'
