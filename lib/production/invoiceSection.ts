import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'
import type { CompensationResult } from './compensation'

type Scope = { companyId: string; customerId: string; periodMonth: string }
type Statement = Scope & { id: string; supplyPeriodId: string; meteringPointId: string; invoiceable: boolean; result: CompensationResult }

// The caller supplies only current, approved statements. Fees are not part of the purchase price.
export function productionInvoiceSection(scope: Scope, statements: readonly Statement[], consumptionIncVatOre: string) {
  if (!/^-?\d+$/.test(consumptionIncVatOre) || !scope.companyId || !scope.customerId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(scope.periodMonth))
    throw new Error('production_invoice_scope_invalid')
  let compensation = BigInt(0), fee = BigInt(0)
  const periods = new Set<string>(), ids = new Set<string>()
  const points = statements.map(s => {
    const r = s.result
    if (!s.id || ids.has(s.id) || !s.meteringPointId || !s.supplyPeriodId || periods.has(s.supplyPeriodId) ||
      s.companyId !== scope.companyId || s.customerId !== scope.customerId || s.periodMonth !== scope.periodMonth ||
      !s.invoiceable || !r.invoiceable || r.holds.length || !r.lines.length || r.amountSekIncVat === null || r.feesSekIncVat === null)
      throw new Error('production_invoice_statement_invalid')
    ids.add(s.id)
    periods.add(s.supplyPeriodId)
    compensation += invoiceMinorUnits(invoiceDecimal(r.amountSekIncVat))
    fee += invoiceMinorUnits(invoiceDecimal(r.feesSekIncVat))
    return { statementId: s.id, meteringPointId: s.meteringPointId, lines: r.lines, fees: r.fees, groups: r.groups }
  })
  return { points, compensationOre: String(compensation), feeOre: String(fee), amountToPayOre: String(BigInt(consumptionIncVatOre) + fee - compensation) }
}
