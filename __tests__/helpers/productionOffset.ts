// Påhittade uppgifter. Används i proven och i exempelfilerna i docs/billing.
import type { ProductionOffset, ProductionPart } from '@/lib/production/invoiceOffset'

const id = (n: number) => `39000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ore = (value: number) => String(Math.round(value))
/** 100 kWh à 80 öre. Momspliktig kund får 25 % moms, undantagen kund ingen. */
export function productionOffset(options: { taxable?: boolean; electricityOre?: number; fee?: boolean; carryInOre?: number; form?: ProductionPart['form']; mode?: 'deduct' | 'pay_out'; invoiceId?: string } = {}): ProductionOffset {
  const { taxable = false, electricityOre = 100000, fee = false, carryInOre = 0, form = 'self_billing', mode = 'deduct' } = options
  const net = 8000, vat = taxable ? 2000 : 0, feeOre = fee ? 2500 : 0
  const vatText = taxable ? null : 'Säljaren är undantagen från moms'
  const lines = [{ firstDay: '2026-11-01', lastDay: '2026-11-30', kwh: '100', modelId: id(9), modelName: 'Fast pris', averageOrePerKwh: '80', amountSekExVat: 80,
    vatStatus: taxable ? 'taxable' as const : 'exempt' as const, vatPercent: taxable ? 25 : 0, vatSek: vat / 100, vatText }]
  const fees = fee ? [{ description: 'Månadsavgift', firstDay: '2026-11-01', lastDay: '2026-11-30', amountSekExVat: 20, vatPercent: '25', vatSek: 5 }] : []
  const groups: ProductionPart['groups'] = [{ vatPercent: taxable ? 25 : 0, amountSekExVat: 80, vatSek: vat / 100, vatText }]
  const party = { street: 'Testvägen 1', postalCode: '111 11', city: 'Teststad', country: 'SE' }
  const amounts = { lines, fees, groups, kwh: '100', amountOre: ore(net), vatOre: ore(vat) }
  const total = net + vat - feeOre + carryInOre, applied = Math.min(total, mode === 'pay_out' ? 0 : electricityOre)
  return {
    companyId: id(1), invoiceId: options.invoiceId ?? id(1001), customerId: id(21), billingMonth: '2026-11', mode, electricityOre: ore(electricityOre), productionOre: ore(net + vat), feeOre: ore(feeOre),
    carryInOre: ore(carryInOre), appliedOre: ore(applied), carryOutOre: ore(total - applied), amountToPayOre: ore(electricityOre - applied), statementIds: [id(5)], notices: [],
    sha256: 'a'.repeat(64), frozenAt: '2026-12-01T08:00:00Z', reversedAt: null,
    section: { heading: 'Produktion', parts: [{ ...amounts, statementId: id(5), supplyPeriodId: id(51), periodMonth: '2026-11', form, productionOre: ore(net + vat), feeOre: ore(feeOre), correction: false,
      firstDay: '2026-11-01', lastDay: '2026-11-30', facilityId: '735999100000000011',
      documents: form === 'deduction_only' ? [] : [{ ...amounts, companyId: id(1), customerId: id(21), id: id(6), statementId: id(5), supplyPeriodId: id(51), number: 'P-001-1', issuedOn: '2026-12-01', electronic: true,
        kind: 'invoice', originalNumber: null, heading: 'Faktura genom självfakturering', firstDay: '2026-11-01', lastDay: '2026-11-30', objectionUntil: '2026-12-11', objectionInstructions: 'Hör av dig till kundservice.',
        approvalInstructions: 'Fakturan är godkänd om du inte hör av dig.', approvalMethod: 'silent', seller: { name: 'Anna Testsson', ...party, vatNumber: taxable ? 'SE000000000001' : null },
        buyer: { name: 'Exempel Elhandel AB', ...party }, point: { facilityId: '735999100000000011', gridArea: 'TST', priceArea: 'SE3' }, totalOre: ore(net + vat), feeOre: ore(fee ? 2000 : 0), feeVatOre: ore(fee ? 500 : 0) }] }] },
  }
}
