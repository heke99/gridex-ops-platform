// Money formatting shared by customer-facing and staff views (sv-SE, inc. VAT amounts as given).

export function formatSek(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('sv-SE', {
    style: 'currency',
    currency: 'SEK',
    maximumFractionDigits: 2,
  }).format(value)
}

export function formatInvoiceMoney(value: number | null | undefined, currency: string | null | undefined): string {
  if (currency == null || currency === 'SEK') return formatSek(value)
  if (typeof value !== 'number' || !Number.isFinite(value) || !/^[A-Z]{3}$/.test(currency)) return '—'
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency }).format(value)
}
