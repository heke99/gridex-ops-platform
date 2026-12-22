import { describedWithTerm, regulatedPriceTerm } from '@/lib/billing/consumerPriceDisplay'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

/**
 * EIFS 2024:2 4 kap. 4 §: a customer whose price is set per hour or quarter-hour gets consumption, price and cost for
 * each interval of the invoiced period. The rows are the stored evidence the invoice was priced from
 * (pricing_interval_evidence of the locked pricing run); nothing is priced again here.
 */

type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

export type PriceInterval = 'hour' | 'quarter'
export type SpecificationRow = { start: string; end: string; kwh: number; sekPerKwh: number; costSek: number }
export type SpecificationDay = { date: string; kwh: number; costSek: number; rows: SpecificationRow[] }
export type SpecificationSite = { underlayId: string; label: string }
export type InvoiceIntervalSpecification = {
  sites: SpecificationSite[]
  selected: SpecificationSite
  interval: PriceInterval
  /** Share of the consumption priced per interval, in percent; below 100 for a mixed contract. */
  sharePercent: number
  days: SpecificationDay[]
  kwh: number
  costSek: number
  /** VAT rate of the interval price, as a fraction. */
  vatRate: number
  /** Markups, variable costs and discounts charged per kWh on the same invoice. */
  surcharges: Array<{ label: string; sekPerKwhIncVat: number }>
}

/** The interval each billing underlay was priced by; an underlay that was not priced per interval is left out. */
export async function pricedIntervals(companyId: string, underlayIds: string[]): Promise<Map<string, PriceInterval>> {
  const found = new Map<string, PriceInterval>()
  for (let start = 0; start < underlayIds.length; start += 10) {
    await Promise.all(underlayIds.slice(start, start + 10).map(async underlayId => {
      const { data, error } = await tenantSelect(companyId, 'pricing_interval_evidence', 'resolution').eq('billing_underlay_id', underlayId).limit(1)
      if (error) throw error
      const resolution = (data as unknown as Row[] | null)?.[0]?.resolution
      if (resolution === 'hour' || resolution === 'quarter') found.set(underlayId, resolution)
    }))
  }
  return found
}

async function invoiceUnderlayIds(companyId: string, invoice: Row): Promise<string[]> {
  if (invoice.source_system !== 'invoice_group_v1') {
    const id = text(invoice.billing_underlay_id)
    return id ? [id] : []
  }
  const { data, error } = await supabaseService.rpc('gridex_read_consolidated_invoice_legal_sources_v1' as never,
    { p_company_id: companyId, p_invoice_id: String(invoice.id) } as never)
  if (error) throw error
  const ids = (data as { underlayIds?: unknown } | null)?.underlayIds
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
}

/** Whether the invoice has a specification to show; cheap enough for the invoice page. */
export async function invoiceHasIntervalSpecification(companyId: string, invoice: Row): Promise<boolean> {
  return (await pricedIntervals(companyId, await invoiceUnderlayIds(companyId, invoice))).size > 0
}

const PAGE = 1_000

async function evidenceRows(companyId: string, runId: string): Promise<Row[]> {
  const rows: Row[] = []
  // query-loop-budget: paginated-scan page=1000
  for (;;) {
    const { data, error } = await tenantSelect(companyId, 'pricing_interval_evidence', 'metering_interval_start,metering_interval_end,resolution,consumption_kwh,price_sek_per_kwh')
      .eq('pricing_run_id', runId).order('metering_interval_start', { ascending: true }).order('id', { ascending: true }).range(rows.length, rows.length + PAGE - 1)
    if (error) throw error
    const page = (data ?? []) as unknown as Row[]
    rows.push(...page)
    if (page.length === 0) return rows
  }
}

/**
 * The specification for one facility of an invoice the caller has already read as the signed-in customer's own.
 * Null when the invoice was not priced per interval, or the asked facility is not on the invoice.
 */
export async function readInvoiceIntervalSpecification(companyId: string, invoice: Row, wantedUnderlayId?: string | null): Promise<InvoiceIntervalSpecification | null> {
  const ids = await invoiceUnderlayIds(companyId, invoice)
  const intervals = await pricedIntervals(companyId, ids)
  const priced = ids.filter(id => intervals.has(id))
  const selectedId = wantedUnderlayId ? priced.find(id => id === wantedUnderlayId.toLowerCase()) : priced[0]
  if (!selectedId) return null

  const [underlays, runs] = await Promise.all([
    tenantSelect(companyId, 'billing_underlays', 'id,total_kwh,customer_site_id,site_id').in('id', priced),
    tenantSelect(companyId, 'pricing_runs', 'id').eq('billing_underlay_id', selectedId).eq('status', 'locked').order('locked_at', { ascending: false }).limit(1),
  ])
  if (underlays.error) throw underlays.error
  if (runs.error) throw runs.error
  const underlayRows = (underlays.data ?? []) as unknown as Row[]
  const siteOf = (row: Row) => text(row.customer_site_id) ?? text(row.site_id)
  const siteIds = [...new Set(underlayRows.flatMap(row => siteOf(row) ?? []))]
  const sites = siteIds.length === 0 ? { data: [], error: null } : await tenantSelect(companyId, 'customer_sites', 'id,facility_id,former_facility_id').in('id', siteIds)
  if (sites.error) throw sites.error
  const facility = new Map(((sites.data ?? []) as unknown as Row[]).map(row => [String(row.id), text(row.facility_id) ?? text(row.former_facility_id)]))
  const label = (id: string) => {
    const row = underlayRows.find(entry => entry.id === id)
    const facilityId = row ? facility.get(siteOf(row) ?? '') : null
    return facilityId ? `Anläggning ${facilityId}` : 'Anläggning'
  }
  const runId = text((runs.data as unknown as Row[] | null)?.[0]?.id)
  const underlay = underlayRows.find(row => row.id === selectedId)
  if (!runId || !underlay) throw new Error('invoice_interval_specification_source_missing')

  const [evidence, priceLines] = await Promise.all([
    evidenceRows(companyId, runId),
    tenantSelect(companyId, 'pricing_preview_lines', 'line_type,description,unit,unit_price_ex_vat,vat_rate,metadata')
      .eq('pricing_run_id', runId),
  ])
  if (priceLines.error) throw priceLines.error
  const lines = (priceLines.data ?? []) as unknown as Row[]
  const sourceType = (line: Row) => ((line.metadata ?? {}) as Row).source_type
  const spot = lines.filter(line => sourceType(line) === 'spot')
  const sharePercent = spot.reduce<number>((sum, line) => sum + (priceNumber((line.metadata as Row).weight_percent) ?? Number.NaN), 0)
  const vatRate = priceNumber(spot[0]?.vat_rate)
  if (vatRate === null || vatRate < 0 || vatRate > 1 || spot.some(line => priceNumber(line.vat_rate) !== vatRate)) throw new Error('invoice_interval_specification_vat_invalid')
  const surcharges = lines.filter(line => line.line_type !== 'base_price' && !sourceType(line) && String(line.unit ?? '').toLowerCase() === 'kwh').map(line => {
    const price = priceNumber(line.unit_price_ex_vat), rate = priceNumber(line.vat_rate)
    if (price === null || rate === null) throw new Error('invoice_interval_specification_surcharge_invalid')
    return { label: describedWithTerm(regulatedPriceTerm(line), text(line.description) ?? 'Påslag'), sekPerKwhIncVat: price * (1 + rate) }
  }).filter(line => line.sekPerKwhIncVat !== 0)
  if (!(sharePercent > 0 && sharePercent <= 100)) throw new Error('invoice_interval_specification_share_invalid')

  const days = new Map<string, SpecificationDay>()
  let kwh = 0, costSek = 0
  for (const row of evidence) {
    const start = text(row.metering_interval_start), end = text(row.metering_interval_end)
    const quantity = priceNumber(row.consumption_kwh), price = priceNumber(row.price_sek_per_kwh)
    if (!start || !end || quantity === null || price === null) throw new Error('invoice_interval_specification_row_invalid')
    const entry = { start, end, kwh: quantity, sekPerKwh: price, costSek: quantity * price * sharePercent / 100 }
    const date = stockholmDateForInstant(start)
    const day = days.get(date) ?? { date, kwh: 0, costSek: 0, rows: [] }
    day.rows.push(entry); day.kwh += quantity; day.costSek += entry.costSek
    days.set(date, day)
    kwh += quantity; costSek += entry.costSek
  }
  // The specification must be the whole invoiced quantity, or it is not shown.
  const invoiced = priceNumber(underlay.total_kwh)
  if (days.size === 0 || invoiced === null || Math.abs(Math.abs(invoiced) - Math.abs(kwh)) > 0.001) throw new Error('invoice_interval_specification_incomplete')
  return {
    sites: priced.map(id => ({ underlayId: id, label: label(id) })), selected: { underlayId: selectedId, label: label(selectedId) },
    interval: intervals.get(selectedId)!, sharePercent, days: [...days.values()], kwh, costSek, vatRate, surcharges,
  }
}

export type ConsumerIntervalPrice = { energySekPerKwh: number; surchargeSekPerKwh: number; sekPerKwh: number }

export function surchargePerKwh(specification: InvoiceIntervalSpecification): number {
  return specification.surcharges.reduce((sum, line) => sum + line.sekPerKwhIncVat, 0)
}

/** What a consumer pays per kWh in one interval: electricity price and per-kWh markup, both including VAT. */
export function consumerIntervalPrice(specification: InvoiceIntervalSpecification, row: SpecificationRow): ConsumerIntervalPrice {
  const energySekPerKwh = row.sekPerKwh * (1 + specification.vatRate), surchargeSekPerKwh = surchargePerKwh(specification)
  return { energySekPerKwh, surchargeSekPerKwh, sekPerKwh: energySekPerKwh + surchargeSekPerKwh }
}

/** Cost including VAT and per-kWh markup for a row, a day or the whole period, for the share priced per interval. */
export function consumerIntervalCost(specification: InvoiceIntervalSpecification, part: { kwh: number; costSek: number }): number {
  return part.costSek * (1 + specification.vatRate) + part.kwh * specification.sharePercent / 100 * surchargePerKwh(specification)
}

const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const offset = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', timeZoneName: 'longOffset' })

export function intervalLabel(row: SpecificationRow): string {
  return `${clock.format(new Date(row.start))}–${clock.format(new Date(row.end))}`
}

/** "+01:00" or "+02:00": tells the two hours apart when summer time ends. */
export function intervalOffset(row: SpecificationRow): string {
  return offset.formatToParts(new Date(row.start)).find(part => part.type === 'timeZoneName')?.value.replace('GMT', '') || '+00:00'
}

export function swedishDecimal(value: number, digits: number, minimum = 0): string {
  return value.toLocaleString('sv-SE', { minimumFractionDigits: minimum, maximumFractionDigits: digits, useGrouping: false }).replace('\u2212', '-')
}

/** Semicolon separated with decimal comma and a byte order mark, as Swedish spreadsheet programs expect. */
export function intervalSpecificationCsv(specification: InvoiceIntervalSpecification, consumer: boolean): string {
  const lines = [`Datum;Tid;Tidsförskjutning mot UTC;Förbrukning (kWh);${consumer
    ? 'Elpris inkl. moms (öre/kWh);Påslag inkl. moms (öre/kWh);Pris inkl. påslag och moms (öre/kWh);Kostnad inkl. påslag och moms (kr)'
    : 'Elpris exkl. påslag och moms (öre/kWh);Kostnad exkl. påslag och moms (kr)'}`]
  const amounts = (row: SpecificationRow) => {
    if (!consumer) return [row.sekPerKwh * 100, row.costSek]
    const price = consumerIntervalPrice(specification, row)
    return [price.energySekPerKwh * 100, price.surchargeSekPerKwh * 100, price.sekPerKwh * 100, consumerIntervalCost(specification, row)]
  }
  for (const day of specification.days) {
    for (const row of day.rows) {
      lines.push([day.date, intervalLabel(row), intervalOffset(row), swedishDecimal(row.kwh, 6), ...amounts(row).map(value => swedishDecimal(value, 6))].join(';'))
    }
  }
  return `\ufeff${lines.join('\r\n')}\r\n`
}
