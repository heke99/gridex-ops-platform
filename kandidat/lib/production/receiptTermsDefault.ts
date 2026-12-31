// A draft belongs to the new legal entity. It is never a signed contract,
// a saved price, or permission to debit the customer. Keep old versions here.
export const newReceiptDraftVersion = 'quarter-2-floor-v1'

export function receiptTermsDraft(version: unknown, name: string) {
  const company = name.trim()
  if (version !== 'quarter-2-floor-v1' || !company) return null
  const introduction = company + ' tar emot den el som du matar in på nätet från din egen anläggning, så länge du köper el av oss och inte har avtal med någon annan om att ta emot den. För el som vi tar emot får du spotpriset per kvart i ditt elområde minus 2 öre per kWh, exklusive moms.'
  const payment = 'Ersättningen blir aldrig lägre än 0 öre per kWh. Du betalar alltså inget för inmatningen, även när spotpriset är negativt.'
  const settlement = 'Vi tar ingen månadsavgift. Ersättningen dras av på din elfaktura, och ett överskott sparas till nästa faktura.'
  return {
    version, introduction, payment, settlement,
    text: [introduction, payment, settlement].join(' '),
    price: {
      kind: 'quarter_hour' as const, name: 'Kvartspris med avdrag och nollgolv',
      adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0',
      negativePrice: 'floor_zero' as const, sharedUnusedCompensated: false,
    },
    mode: 'deduct' as const, surplus: 'next_invoice' as const,
  }
}

export type ReceiptTermsDraft = NonNullable<ReturnType<typeof receiptTermsDraft>>
