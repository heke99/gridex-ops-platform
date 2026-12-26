import { selfBillingRpc } from './selfBilling'
import { csvLine } from './payouts'
import { kronorFromOre } from './oreText'

/** Månadens bokningar för produktion i ett bolag. Alla belopp i ören. Rapporten har inga uppgifter om enskilda kunder. */
export type MonthReport = {
  companyId: string; month: string; finished: boolean; openingOre: string; compensationOre: string; compensationVatOre: string; feeOre: string; feeVatOre: string
  otherOre: string; usedOre: string; paidOutOre: string; closingOre: string; problems: string[]
}
type RetentionRow = { source: string; fiscalYearEnd: string | null; keptThrough: string | null; records: number }
export type ProductionRetention = { companyId: string; deletionActivated: false; fiscalYearEnd: string | null; rows: RetentionRow[] }

const PROBLEMS: Record<string, string> = {
  sum: 'Ingående saldo och månadens bokningar ger inte det utgående saldot.',
  compensation: 'Bokad ersättning stämmer inte med uträkningen för månaden.',
  fee: 'Bokad avgift stämmer inte med uträkningen för månaden.',
  used: 'Bokat avdrag stämmer inte med fakturan.',
  paid_out: 'Bokad utbetalning stämmer inte med utbetalningslistan.',
}
/** Räknar om summan här också. Databasens eget svar räcker inte som bevis. */
export function reportProblems(report: MonthReport): string[] {
  const [opening, compensation, fee, other, used, paidOut, closing] = [report.openingOre, report.compensationOre, report.feeOre, report.otherOre, report.usedOre, report.paidOutOre, report.closingOre].map(BigInt)
  const codes = new Set(report.problems)
  if (opening + compensation - fee + other - used - paidOut !== closing) codes.add('sum')
  return [...codes].map(code => PROBLEMS[code] ?? 'Rapporten stämmer inte. Kontrollera bokningarna.')
}
/** Samma rader på sidan och i filen. Raderna med tecken summerar till det utgående saldot. */
export function reportRows(report: MonthReport): ReadonlyArray<{ label: string; ore: string; part?: true; total?: true }> {
  const minus = (ore: string) => String(-BigInt(ore))
  return [
    { label: 'Sparat när månaden började', ore: report.openingOre, total: true },
    { label: 'Ersättning till kunderna, med moms', ore: report.compensationOre },
    { label: 'varav moms på ersättningen', ore: report.compensationVatOre, part: true },
    { label: 'Er avgift, med moms', ore: minus(report.feeOre) },
    { label: 'varav moms på avgiften', ore: minus(report.feeVatOre), part: true },
    { label: 'Ingående saldon och rättelser', ore: report.otherOre },
    { label: 'Avdraget på elfakturor', ore: minus(report.usedOre) },
    { label: 'Godkänt för utbetalning', ore: minus(report.paidOutOre) },
    { label: 'Sparat när månaden slutade', ore: report.closingOre, total: true },
  ]
}
export function reportCsv(report: MonthReport): string {
  const problems = reportProblems(report)
  return [['Månad', 'Rad', 'Belopp kr'], ...reportRows(report).map(row => [report.month, row.label, kronorFromOre(row.ore)]),
    [report.month, 'Kontroll', problems.length ? `STÄMMER INTE: ${problems.join(' ')}` : 'Stämmer']].map(csvLine).join('\r\n')
}

export async function readMonthReport(companyId: string, actorUserId: string, month: string): Promise<MonthReport> {
  const report = await selfBillingRpc<MonthReport>('ediel_production_month_report_v1', { p_company_id: companyId, p_actor_user_id: actorUserId, p_month: month })
  if (report.companyId !== companyId || report.month !== month || !Array.isArray(report.problems)) throw new Error('production_report_scope_invalid')
  return report
}

export const RETENTION_SOURCES: Record<string, string> = {
  self_billing_documents: 'Självfakturor', self_billing_deliveries: 'När självfakturor skickades', compensation_statements: 'Uträkningar av ersättning', credit_ledger: 'Bokningar på kundens saldo',
  invoice_offsets: 'Avdrag på fakturor', settled_invoices: 'Fakturor på 0 kr', production_payouts: 'Utbetalningar',
}
/** Hur länge underlaget sparas. Inget tas bort härifrån. Utan känt räkenskapsår finns ingen dag. */
export async function readProductionRetention(companyId: string, actorUserId: string): Promise<ProductionRetention> {
  const value = await selfBillingRpc<ProductionRetention>('ediel_production_retention_v1', { p_company_id: companyId, p_actor_user_id: actorUserId })
  if (value.companyId !== companyId || value.deletionActivated !== false || !Array.isArray(value.rows)) throw new Error('production_retention_scope_invalid')
  return value
}
