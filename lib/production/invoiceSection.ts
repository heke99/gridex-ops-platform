import { invoiceDecimal, invoiceMinorUnits } from '@/lib/pricing/exactInvoiceDecimal'
import type { CompensationResult } from './compensation'
import type { ProductionNotice, ProductionOffset, ProductionPart } from './invoiceOffset'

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

export type ProductionInvoiceLine = {
  description: string; quantity: number | null; unit: string | null; unit_price_ex_vat: number | null
  amount_ex_vat: number; vat_rate: number; vat_amount: number; amount_inc_vat: number
  line_type: 'production' | 'production_fee' | 'production_balance'
}
type Offset = Pick<ProductionOffset, 'mode' | 'electricityOre' | 'carryInOre' | 'carryOutOre' | 'appliedOre' | 'amountToPayOre' | 'section'> & Partial<Pick<ProductionOffset, 'notices'>>
const ore = (sek: number) => invoiceMinorUnits(invoiceDecimal(sek))
const sek = (value: bigint) => Number(value) / 100
const zero = BigInt(0)
const line = (line_type: ProductionInvoiceLine['line_type'], description: string, ex: bigint, vat: bigint, percent: number, extra: Partial<ProductionInvoiceLine> = {}): ProductionInvoiceLine =>
  ({ description, quantity: null, unit: null, unit_price_ex_vat: null, amount_ex_vat: sek(ex), vat_rate: percent / 100, vat_amount: sek(vat), amount_inc_vat: sek(ex + vat), line_type, ...extra })
/** Samma momssats på flera rader blir en rad. Momsen är redan avrundad per sats i underlaget. */
function perRate<T extends { amountSekExVat: number; vatSek: number | null; vatPercent: number | string | null }>(rows: readonly T[]) {
  const sums = new Map<number, { ex: bigint; vat: bigint; rows: T[] }>()
  for (const row of rows) {
    const percent = Number(row.vatPercent), sum = sums.get(percent) ?? { ex: zero, vat: zero, rows: [] }
    if (row.vatPercent === null || row.vatSek === null || !Number.isFinite(percent)) throw new Error('production_invoice_section_invalid')
    sum.ex += ore(row.amountSekExVat); sum.vat += ore(row.vatSek); sum.rows.push(row)
    sums.set(percent, sum)
  }
  return [...sums].sort(([a], [b]) => b - a)
}
const documentNumbers = (part: ProductionPart) => part.documents.map(d => d.number).filter(Boolean)
const period = (part: Pick<ProductionPart, 'firstDay' | 'lastDay'>) => `${part.firstDay} – ${part.lastDay}`

/** Rader efter elens rader. Summan är exakt det som dras av, så att filens summa blir det kunden ska betala. */
export function productionInvoiceLines(offset: Offset): ProductionInvoiceLine[] {
  const lines: ProductionInvoiceLine[] = []
  for (const part of offset.section.parts) {
    const numbers = documentNumbers(part)
    const text = `${part.correction ? 'Rättelse av produktion' : 'Produktion'} ${period(part)}${numbers.length ? `, självfaktura ${numbers.join(', ')}` : ''}`
    for (const [percent, sum] of perRate(part.groups)) {
      const energy = part.lines.filter(l => l.vatPercent === percent)
      const quantity = energy.reduce((total, l) => total + Number(l.kwh), 0)
      lines.push(line('production', text, -sum.ex, -sum.vat, percent, { quantity: -Number(quantity.toFixed(6)) || 0, unit: 'kWh',
        unit_price_ex_vat: energy.length === 1 && energy[0].averageOrePerKwh !== null ? Number(energy[0].averageOrePerKwh) / 100 : null }))
    }
    for (const [percent, sum] of perRate(part.fees)) if (sum.ex !== zero || sum.vat !== zero)
      lines.push(line('production_fee', `Avgift för produktion ${period(part)}`, sum.ex, sum.vat, percent))
  }
  const carryIn = BigInt(offset.carryInOre), carryOut = BigInt(offset.carryOutOre)
  if (carryIn !== zero) lines.push(line('production_balance', carryIn > zero ? 'Sparat från tidigare produktion' : 'Kvar att reglera från tidigare produktion', -carryIn, zero, 0))
  if (carryOut !== zero) lines.push(line('production_balance', offset.mode === 'pay_out' || offset.section.surplus === 'pay_out' ? 'Ersättning som betalas ut separat' : 'Sparas till nästa faktura', carryOut, zero, 0))
  if (lines.reduce((sum, l) => sum + ore(l.amount_inc_vat), zero) !== -BigInt(offset.appliedOre)) throw new Error('production_invoice_section_invalid')
  return lines
}

/** Raderna i partnerns fil. Bara radtyper som finns i docs/billing/nordfin-exempelfil.xml, och som där alltid antal, enhet och pris. Beloppen är desamma. */
const PARTNER_LINE_TYPE: Record<string, string> = { production: 'energy_correction', production_fee: 'monthly_fee', production_balance: 'energy_correction' }
export function productionPartnerLines<T extends { line_type?: string | null; quantity: number | null; unit: string | null; unit_price_ex_vat: number | null; amount_ex_vat: number }>(lines: readonly T[]) {
  return lines.map(l => {
    const lineType = PARTNER_LINE_TYPE[l.line_type ?? '']
    if (!lineType) throw new Error('production_invoice_section_invalid')
    const quantity = l.quantity || (l.amount_ex_vat < 0 ? -1 : 1)
    return { ...l, line_type: lineType, quantity, unit: l.quantity ? l.unit : 'st',
      unit_price_ex_vat: l.unit_price_ex_vat ?? Number((l.amount_ex_vat / quantity).toFixed(6)) }
  })
}

export const productionSelfInvoiceNumbers = (offset: Pick<ProductionOffset, 'section'>) => offset.section.parts.flatMap(documentNumbers)

const decimal = (value: string) => value.replace('.', ',')
export function kronorText(value: bigint | string): string {
  const amount = BigInt(value), digits = String(amount < zero ? -amount : amount).padStart(3, '0')
  return `${amount < zero ? '-' : ''}${digits.slice(0, -2)},${digits.slice(-2)} kr`
}
const percentText = (percent: number | string | null) => `Moms ${decimal(String(percent))} %`

export type ProductionDocumentPart = { title: string; rows: string[] }
const WAITS_FOR: Record<string, string> = {
  vat_status_missing: 'din momsuppgift är klar', hold_vat_status: 'din momsuppgift är klar', hold_agreement: 'villkoren för självfakturering är godkända',
  hold_own_invoice: 'din egen faktura är registrerad', objected: 'din invändning är behandlad',
}
/** NY.64: kunden ser sin inmatning även när ersättningen ännu inte får avräknas. Inget belopp och ingen dag utlovas. */
const waitingParts = (notices: readonly ProductionNotice[] = []): ProductionDocumentPart[] => notices.filter(n => n.periodMonth).map(n => ({
  title: `Elproduktion ${n.periodMonth}`, rows: [...(n.kwh && Number(n.kwh) ? [`Inmatad el att ersätta ${decimal(n.kwh)} kWh`] : []),
    n.code === 'payout_not_in_mandate' ? 'Ersättningen avräknas inte på den här fakturan.'
      : `Ersättningen är inte avräknad på den här fakturan. Den avräknas när ${WAITS_FOR[n.code] ?? 'underlaget är kontrollerat'}.`] }))
/** Fakturans egen del om produktion (PF.01–PF.18). Samma text i portalen, i mejlet, på utskriften och på kundkortet. */
export function productionDocumentParts(offset: Pick<ProductionOffset, 'section'> & Partial<Pick<ProductionOffset, 'notices'>>): ProductionDocumentPart[] {
  return [...offset.section.parts.flatMap(part => {
    const energy = (l: ProductionPart['lines'][number]) => [
      `${l.firstDay} – ${l.lastDay}: ${decimal(l.kwh)} kWh${l.averageOrePerKwh === null ? '' : ` à ${decimal(l.averageOrePerKwh)} öre/kWh före moms`}, ${l.modelName}, ${kronorText(ore(l.amountSekExVat))} före moms`,
      ...(l.totalKwh !== undefined && l.sharedKwh !== undefined ? [`Inmatat ${decimal(l.totalKwh)} kWh, varav delad el utan ersättning ${decimal(l.sharedKwh)} kWh`] : []),
      ...(l.adjustmentOrePerKwh ? [`I priset ingår justering med ${decimal(l.adjustmentOrePerKwh)} öre/kWh`] : []),
    ]
    const vat = (groups: ProductionPart['groups']) => groups.map(g => `${kronorText(ore(g.amountSekExVat))} före moms. ${g.vatText || percentText(g.vatPercent)}: ${kronorText(ore(g.vatSek))}`)
    const fees = part.fees.map(f => `${f.description} ${f.firstDay} – ${f.lastDay}: ${kronorText(ore(f.amountSekExVat))} före moms. ${percentText(f.vatPercent)}: ${kronorText(ore(f.vatSek ?? 0))}`)
    if (!part.documents.length) return [{ title: part.correction ? 'Rättelse av ersättning för elproduktion' : 'Ersättning för elproduktion', rows: [
      ...(part.facilityId ? [`Produktionsanläggning ${part.facilityId}`] : []), ...part.lines.flatMap(energy), ...vat(part.groups),
      `Ersättning ${kronorText(part.productionOre)} inklusive moms`, ...fees] }]
    return part.documents.map((d, index) => {
      const party = (p: typeof d.buyer) => [p.name, p.street, [p.postalCode, p.city].filter(Boolean).join(' '), p.country].filter(Boolean).join(', ')
      return { title: `Självfakturering${d.number ? ` ${d.number}` : ''}`, rows: [
        d.heading, `Datum ${d.issuedOn ?? 'sätts när fakturan godkänns'}`, ...(d.originalNumber ? [`Avser tidigare självfaktura ${d.originalNumber}`] : []),
        `Säljare: ${party(d.seller)}${d.seller.vatNumber ? `, momsnummer ${d.seller.vatNumber}` : ''}`, `Köpare: ${party(d.buyer)}`,
        `Produktionsanläggning ${d.point.facilityId}, nätområde ${d.point.gridArea}, elområde ${d.point.priceArea}`,
        ...d.lines.flatMap(energy), ...vat(d.groups),
        `${d.kind === 'adjustment' ? 'Skillnad' : 'Summa'} ${decimal(d.kwh)} kWh: ${kronorText(d.amountOre)} före moms, moms ${kronorText(d.vatOre)}, ${kronorText(d.totalOre)} inklusive moms`,
        ...(index === 0 ? fees : []), d.approvalInstructions,
        ...(d.objectionInstructions ? [`${d.objectionUntil ? `Invänd senast ${d.objectionUntil}. ` : ''}${d.objectionInstructions}`] : []),
      ].filter(Boolean) }
    })
  }), ...waitingParts(offset.notices)]
}
export type ProductionInvoiceSummary = { amountToPay: number; toPayText: string; settled: boolean; heading: string; lines: ProductionInvoiceLine[]; parts: ProductionDocumentPart[] }
/** Allt som en vy, ett mejl eller en utskrift behöver. */
export function productionInvoiceSummary(offset: Offset): ProductionInvoiceSummary {
  const settled = BigInt(offset.amountToPayOre) === zero
  return { amountToPay: sek(BigInt(offset.amountToPayOre)), settled, heading: offset.section.heading, lines: productionInvoiceLines(offset), parts: productionDocumentParts(offset),
    toPayText: `Att betala: ${kronorText(offset.amountToPayOre)}${settled ? '. Fakturan är reglerad med din elproduktion. Du behöver inte betala något.' : ''}` }
}
