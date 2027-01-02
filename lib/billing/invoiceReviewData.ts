import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { checkLockedAdditions } from '@/lib/pricing/templateConditions'
import { readInvoiceReviewMonth } from '@/lib/billing/invoiceReviewMonth'
import { readInvoiceReviewPages } from '@/lib/billing/invoiceReviewPages'
import { listInvoiceFileHandoffs } from '@/lib/billing/invoiceFileHandoff'
import { isReplacedUnderlay } from '@/lib/billing/underlayPeriodOverlap'
import { readBillingRows } from '@/lib/pricing/adminData'
import { isDispatchImplemented, loadTenantInvoiceProviderSelection, type DispatchProvider, type InvoiceProviderEnvironment } from '@/lib/billing/providers/registry'
import { supabaseService } from '@/lib/supabase/service'

export type InvoiceReviewStatus =
  | 'missing_meter_values'
  | 'blocked'
  | 'preparing'
  | 'ready_for_review'
  | 'approved'
  | 'file_created'
  | 'sent'
  | 'failed'

export type InvoiceReviewRow = {
  underlayId: string
  invoiceExportItemId: string | null
  customerInvoiceId: string | null
  customerId: string
  customerNumber: string | null
  customerName: string
  billingMonth: string
  periodStart: string | null
  periodEnd: string | null
  totalKwh: number | null
  amountIncVat: number | null
  /** Bara när fakturan har ett avdrag för produktion. */
  amountToPay?: number | null
  priceArea: string | null
  contractType: string | null
  contractName: string | null
  status: InvoiceReviewStatus
  hasApprovedCalculation: boolean
  statusLabel: string
  blocker: string | null
  edielSourceNeedsReview?: boolean
  reservationReview?: boolean
  /** OPS-1811-10: other unsent drafts for the same underlay on another invoice path. */
  competingDrafts?: InvoiceReviewCompetingDraft[]
}

export type InvoiceReviewCompetingDraft = {
  invoiceExportItemId: string
  provider: string | null
  environment: string | null
  createdAt: string | null
}

export type InvoiceReviewLifecycleStage =
  | 'awaiting_invoice_projection'
  | 'invoice_projected'
  | 'approved'
  | 'file_created'
  | 'dispatched'

type Row = Record<string, unknown>
type InvoicePath = { provider: DispatchProvider; environment: InvoiceProviderEnvironment }

export function invoiceReviewActivePath(selection: { invoice_export_target_system?: unknown; billing_provider_environment?: unknown } | null): InvoicePath | null {
  const provider = selection?.invoice_export_target_system
  const environment = selection?.billing_provider_environment
  return isDispatchImplemented(provider) && (environment === 'test' || environment === 'production')
    ? { provider, environment }
    : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function objectValue(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}

function monthParts(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value.trim())
  if (!match) throw new Error('Ogiltig fakturamånad. Förväntat format YYYY-MM.')
  return { year: Number(match[1]), month: Number(match[2]) }
}

function customerName(customer: Row | null) {
  if (!customer) return 'Okänd kund'
  const company = text(customer.company_name)
  if (company) return company
  const personal = [text(customer.first_name), text(customer.last_name)].filter(Boolean).join(' ')
  return personal || text(customer.name) || text(customer.customer_number) || 'Okänd kund'
}

function approvalStatus(metadata: unknown) {
  return text(objectValue(objectValue(metadata).approval).status)
}

function isOpenInvoiceReservation(item: Row | null, invoice: Row | null) {
  return item?.status === 'pending' && (!invoice || invoice.status === 'draft') && !text(item.export_file_id)
}

function isEarlierInvoiceReservation(item: Row | null, run: Row | null, activePath: InvoicePath | null) {
  if (!activePath) return false
  // OPS-1811-10: a NULL path is unknown, never proof of the active path. The monthly
  // approval only selects items and runs on exactly the active path, so the list
  // must not offer an unknown-path reservation as ready for review either.
  return [item, run].some(row => text(row?.provider) !== activePath.provider ||
    text(row?.environment) !== activePath.environment)
}

function readFileExportStatus(item: Row | null, invoice: Row | null, handedOver: boolean) {
  const id = text(item?.export_file_id)
  if (id) return { id, label: handedOver ? 'Skickad' : 'Fil skapad', needsAction: false }

  // A legacy marker identifies the file path without proving a saved file.
  if (item?.provider_status === 'exported_to_file' || text(invoice?.partner_invoice_reference)?.startsWith('file:')) {
    return { id: null, label: 'Filstatus behöver kontrolleras', needsAction: true }
  }
  return null
}

/** Files whose handover to the invoice partner has been confirmed. An older file has no confirmation and keeps its label. */
async function readHandedOverFiles(companyId: string, items: Row[]): Promise<Set<string>> {
  const ids = items.filter(item => item.status === 'sent').map(item => text(item.export_file_id)).filter((id): id is string => id !== null)
  if (!ids.length) return new Set()
  const files = await listInvoiceFileHandoffs(companyId, ids).catch(() => new Map())
  return new Set([...files.values()].filter(file => file.confirmedAt).map(file => file.fileId))
}

function deriveStatus(input: {
  underlay: Row
  item: Row | null
  invoice: Row | null
  run: Row | null
  activePath: InvoicePath | null
  blockReason: string | null
  competingDrafts: number
  handedOver: boolean
}): {
  status: InvoiceReviewStatus
  label: string
  blocker: string | null
  reservationReview?: boolean
} {
  const itemStatus = text(input.item?.status)
  const invoiceStatus = text(input.invoice?.status)
  const fileExport = readFileExportStatus(input.item, input.invoice, input.handedOver)
  if (input.invoice && fileExport) {
    return fileExport.id
      ? { status: input.handedOver ? 'sent' : 'file_created', label: fileExport.label, blocker: null }
      : { status: 'failed', label: fileExport.label, blocker: 'Kontrollera den sparade fakturafilen.' }
  }
  // The export item records the attempt before the invoice mirror is updated.
  const exportStatus = invoiceExportStatus(itemStatus)
  if (exportStatus.needsAction) {
    return {
      status: 'failed',
      label: exportStatus.label,
      blocker: 'Kontrollera överföringen till fakturapartnern.',
    }
  }
  if (input.invoice && (itemStatus === 'sent' || invoiceStatus === 'sent')) {
    return { status: 'sent', label: 'Skickad', blocker: null }
  }
  if (input.competingDrafts > 0) {
    return {
      status: 'blocked',
      label: 'Konkurrerande utkast',
      blocker: 'Ett oskickat utkast från en annan fakturaväg finns för samma underlag. Det äkta utkastet visas; granska det andra innan något godkänns.',
      reservationReview: true,
    }
  }
  const { blockReason } = input
  if ((num(input.underlay.missing_values_count) ?? 0) > 0 || blockReason === 'missing_meter_values') {
    return { status: 'missing_meter_values', label: 'Saknar mätvärden', blocker: 'Kompletta mätvärden saknas för fakturaperioden.' }
  }
  if (input.underlay.status !== 'validated' || input.underlay.readiness_status !== 'ready') {
    return { status: 'blocked', label: 'Flaggad', blocker: blockReason ?? 'Faktureringsunderlaget är inte klart.' }
  }
  if (isOpenInvoiceReservation(input.item, input.invoice) && isEarlierInvoiceReservation(input.item, input.run, input.activePath)) {
    return {
      status: 'blocked',
      label: 'Tidigare reservation',
      blocker: 'En reservation från en annan fakturaleverantör eller miljö måste stämmas av innan underlaget kan beredas på nytt.',
      reservationReview: true,
    }
  }
  if (input.item && !input.invoice) {
    return { status: 'preparing', label: 'Faktura projiceras', blocker: null }
  }
  if (input.invoice && approvalStatus(input.item?.metadata) === 'approved') {
    return { status: 'approved', label: 'Godkänd', blocker: null }
  }
  if (input.invoice && itemStatus === 'pending') {
    return { status: 'ready_for_review', label: 'Klar för granskning', blocker: null }
  }
  return { status: 'preparing', label: 'Förbereds', blocker: null }
}

async function loadUnderlays(companyId: string, billingMonth: string, customerId?: string | null): Promise<Row[]> {
  const { year, month } = monthParts(billingMonth)
  const rows = await readInvoiceReviewPages(afterId => {
    let query = supabaseService
      .from('billing_underlays')
      .select('id,customer_id,contract_id,customer_contract_id,status,readiness_status,total_kwh,billing_period_start,billing_period_end,missing_values_count,price_area,billing_block_reason')
      .eq('company_id', companyId)
      .eq('underlay_year', year)
      .eq('underlay_month', month)
      .order('id', { ascending: true })
      .limit(1_000)
    // A selected customer is read with the company filter, not filtered after the whole month.
    if (customerId) query = query.eq('customer_id', customerId)
    return afterId === null ? query : query.gt('id', afterId)
  }, 'invoice_review_underlay_cursor_not_advanced')
  return rows.filter(row => !isReplacedUnderlay(row))
}

async function loadByIds(input: {
  table: string
  select: string
  companyId: string
  column: string
  ids: string[]
  excludeCancelled?: boolean
}): Promise<Row[]> {
  if (!input.ids.length) return []
  // Independent 200-id groups may be fetched together. Cursors stay serial
  // inside each group. The three parallel primary-key lookups share a budget
  // of six workers, and the two earlier passes each run on their own.
  const chunks = Array.from({ length: Math.ceil(input.ids.length / 200) }, (_, index) =>
    input.ids.slice(index * 200, (index + 1) * 200))
  const groups = await mapWithConcurrency(chunks, input.column === 'id' ? 2 : 4, async chunk => {
    const outstanding = input.column === 'id' ? new Set(chunk) : null
    return readInvoiceReviewPages(async afterId => {
      // Only a primary-key lookup can be proven complete without another
      // request. A short page or a full page alone proves nothing.
      if (outstanding?.size === 0) return { data: [], error: null }
      const query = supabaseService
        .from(input.table)
        .select(input.select)
        .eq('company_id', input.companyId)
        .in(input.column, chunk)
        .order('id', { ascending: true })
        .limit(200)
      if (input.excludeCancelled) query.neq('status', 'cancelled')
      const response = await (afterId === null ? query : query.gt('id', afterId))
      if (outstanding && Array.isArray(response.data)) {
        for (const row of response.data as unknown as Row[]) {
          if (typeof row?.id === 'string') outstanding.delete(row.id)
        }
      }
      return response
    }, input.excludeCancelled ? 'invoice_review_item_cursor_not_advanced' : 'invoice_review_related_cursor_not_advanced')
  })
  return groups.flat()
}

function invoicePathKey(row: Row) {
  return `${text(row.provider) ?? ''}|${text(row.environment) ?? ''}`
}

/** Same rule as the approval: two drafts share a path only when both paths are known and equal. */
function isSameKnownInvoicePath(a: Row, b: Row) {
  return text(a.provider) !== null && text(a.environment) !== null && invoicePathKey(a) === invoicePathKey(b)
}

/** An unsent draft that has not been written to an invoice file. */
export function isOpenUnsentInvoiceDraft(row: Row) {
  return row.status === 'pending' && !text(row.export_file_id)
}

/**
 * The visible item per underlay is the latest active one, past historical attempts.
 * OPS-1811-10: when unsent drafts on different invoice paths exist for the same
 * underlay, the genuine (first created) draft stays visible and the others are
 * surfaced for review; a draft from another path never hides or replaces it.
 */
function activeInvoiceItemByUnderlay(items: Row[]): Map<string, { item: Row; competing: Row[] }> {
  const active = items.sort((a, b) => (text(a.created_at) ?? '').localeCompare(text(b.created_at) ?? ''))
  const byUnderlay = new Map<string, Row[]>()
  for (const row of active) {
    const key = text(row.billing_underlay_id) ?? ''
    byUnderlay.set(key, [...(byUnderlay.get(key) ?? []), row])
  }
  const result = new Map<string, { item: Row; competing: Row[] }>()
  for (const [key, rows] of byUnderlay) {
    const open = rows.filter(isOpenUnsentInvoiceDraft)
    const genuine = open[0]
    // A NULL provider or environment competes with every other open draft (fail closed).
    const competing = genuine ? open.filter(row => row !== genuine && !isSameKnownInvoicePath(row, genuine)) : []
    if (competing.length > 0) {
      result.set(key, { item: genuine, competing })
    } else {
      result.set(key, { item: rows[rows.length - 1], competing: [] })
    }
  }
  return result
}

type ReviewInput = {
  companyId: string
  billingMonth: string
  activePath?: InvoicePath | null
  customerId?: string | null
}

// Bara den aktörsoberoende läsningen som redan pågår, aldrig färdiga svar.
// Kontroller av åtkomst, godkännande och källor ligger kvar hos varje läsare.
const pending = new Map<string, Promise<InvoiceReviewRow[]>>()

export async function listInvoiceReviewRows(input: ReviewInput, view?: 'overview'): Promise<InvoiceReviewRow[]> {
  // Behåll det snäva kundurvalet redan vid första databasfrågan.
  if (view !== 'overview' || input.customerId) return reviewRows(input, null)

  const { companyId, billingMonth, activePath } = input
  const key = JSON.stringify([companyId, billingMonth, activePath?.provider, activePath?.environment])
  let request = pending.get(key)
  if (!request) {
    const { year, month } = monthParts(billingMonth)
    request = readInvoiceReviewMonth(companyId, year, month)
      .then(data => reviewRows(input, data))
      .finally(() => pending.delete(key))
    pending.set(key, request)
  }
  // Ett eget resultat per sida, även för underlag med konkurrerande utkast.
  return (await request).map(row => row.competingDrafts
    ? { ...row, competingDrafts: row.competingDrafts.map(draft => ({ ...draft })) } : { ...row })
}

async function reviewRows(input: ReviewInput, scoped: Awaited<ReturnType<typeof readInvoiceReviewMonth>> | null): Promise<InvoiceReviewRow[]> {
  const underlays = scoped?.underlays ?? await loadUnderlays(input.companyId, input.billingMonth, input.customerId)
  const underlayIds = underlays.map((row) => text(row.id)).filter((value): value is string => Boolean(value))
  const items = scoped?.items ?? await loadByIds({
    table: 'invoice_export_items',
    select: 'id,billing_underlay_id,customer_id,status,total_kwh,amount_inc_vat,metadata,export_run_id,export_file_id,provider_status,provider,environment,created_at',
    companyId: input.companyId,
    column: 'billing_underlay_id',
    ids: underlayIds,
    excludeCancelled: true,
  })
  const selectedByUnderlay = activeInvoiceItemByUnderlay(items)
  const itemByUnderlay = new Map([...selectedByUnderlay].map(([key, value]) => [key, value.item]))
  const activeItems = Array.from(itemByUnderlay.values())
  const itemIds = activeItems.map((row) => text(row.id)).filter((value): value is string => Boolean(value))
  const invoices = scoped?.invoices ?? await loadByIds({
    table: 'customer_invoices',
    select: 'id,invoice_export_item_id,status,total_kwh,consumption_kwh,amount_inc_vat,amount_to_pay,partner_invoice_reference',
    companyId: input.companyId,
    column: 'invoice_export_item_id',
    ids: itemIds,
  })
  const invoiceByItem = new Map(invoices.map((row) => [text(row.invoice_export_item_id) ?? '', row]))
  const customerIds = Array.from(new Set(underlays.map((row) => text(row.customer_id)).filter((value): value is string => Boolean(value))))
  const contractIds = Array.from(new Set(underlays.map((row) => text(row.customer_contract_id) ?? text(row.contract_id)).filter((value): value is string => Boolean(value))))
  const runIds = input.activePath ? [...new Set(activeItems
    .filter(item => item.status === 'pending' && !text(item.export_file_id))
    .map(item => text(item.export_run_id)).filter((id): id is string => id !== null))] : []
  const [customers, contracts, runs] = scoped ? [scoped.customers, scoped.contracts, scoped.runs] : await Promise.all([
    loadByIds({ table: 'customers', select: 'id,customer_number,first_name,last_name,company_name,name', companyId: input.companyId, column: 'id', ids: customerIds }),
    loadByIds({ table: 'customer_contracts', select: 'id,contract_name,contract_type,price_area_used', companyId: input.companyId, column: 'id', ids: contractIds }),
    loadByIds({ table: 'invoice_export_runs', select: 'id,provider,environment', companyId: input.companyId, column: 'id', ids: runIds }),
  ])
  const handedOver = await readHandedOverFiles(input.companyId, activeItems)
  const runById = new Map(runs.map(run => [text(run.id), run]))
  const customerById = new Map(customers.map((row) => [text(row.id) ?? '', row]))
  const contractById = new Map(contracts.map((row) => [text(row.id) ?? '', row]))

  const names = new Intl.Collator('sv')
  return underlays.map((underlay) => {
    const underlayId = text(underlay.id) ?? ''
    const item = itemByUnderlay.get(underlayId) ?? null
    const competing = selectedByUnderlay.get(underlayId)?.competing ?? []
    const invoice = item ? invoiceByItem.get(text(item.id) ?? '') ?? null : null
    const customerId = text(underlay.customer_id) ?? ''
    const customer = customerById.get(customerId) ?? null
    const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
    const contract = contractId ? contractById.get(contractId) ?? null : null
    const rawBlockReason = text(underlay.billing_block_reason)
    const reasons = rawBlockReason?.split(';').map(reason => reason.trim()) ?? []
    const sourceReason = (reason: string) => /^source_basis_unqualified(?::|$)/.test(reason)
    const hasSourceIssue = reasons.some(sourceReason)
    const blockReason = hasSourceIssue ? reasons.filter(reason => !sourceReason(reason)).join('; ') || null : rawBlockReason
    const state = deriveStatus({
      underlay, item, invoice, blockReason,
      run: runById.get(text(item?.export_run_id)) ?? null,
      activePath: input.activePath ?? null,
      competingDrafts: competing.length,
      handedOver: handedOver.has(text(item?.export_file_id) ?? ''),
    })
    return {
      underlayId,
      invoiceExportItemId: text(item?.id),
      customerInvoiceId: text(invoice?.id),
      customerId,
      customerNumber: text(customer?.customer_number),
      customerName: customerName(customer),
      billingMonth: input.billingMonth,
      periodStart: text(underlay.billing_period_start),
      periodEnd: text(underlay.billing_period_end),
      totalKwh: num(item?.total_kwh) ?? num(invoice?.total_kwh) ?? num(invoice?.consumption_kwh) ?? num(underlay.total_kwh),
      amountIncVat: num(invoice?.amount_inc_vat) ?? num(item?.amount_inc_vat),
      ...(invoice?.amount_to_pay != null ? { amountToPay: num(invoice.amount_to_pay) } : {}),
      priceArea: text(underlay.price_area) ?? text(contract?.price_area_used),
      contractType: text(contract?.contract_type),
      contractName: text(contract?.contract_name),
      status: state.status,
      hasApprovedCalculation: Boolean(invoice) && approvalStatus(item?.metadata) === 'approved',
      statusLabel: state.label,
      blocker: state.blocker,
      ...(hasSourceIssue && ['blocked', 'missing_meter_values', 'failed'].includes(state.status)
        ? { edielSourceNeedsReview: true } : {}),
      ...(state.reservationReview ? { reservationReview: true } : {}),
      ...(competing.length ? {
        competingDrafts: competing.map(row => ({
          invoiceExportItemId: String(row.id),
          provider: text(row.provider),
          environment: text(row.environment),
          createdAt: text(row.created_at),
        })),
      } : {}),
    }
  }).sort((a, b) => names.compare(a.customerName, b.customerName))
}

export async function getInvoiceReviewDetail(input: {
  companyId: string
  invoiceExportItemId: string
}) {
  const itemResult = await supabaseService
    .from('invoice_export_items')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('id', input.invoiceExportItemId)
    .single()
  if (itemResult.error) throw itemResult.error
  const item = itemResult.data as Row
  const underlayId = text(item.billing_underlay_id)
  const customerId = text(item.customer_id)
  const contractId = text(item.customer_contract_id)
  const pricingRunId = text(item.pricing_run_id)
  if (!underlayId || !customerId || !contractId || !pricingRunId) throw new Error('Fakturan saknar uppgifter som behövs för att granska underlag, kund, avtal och pris.')

  const [underlay, customer, contract, invoice, pricingRun, pricingLines] = await Promise.all([
    supabaseService.from('billing_underlays').select('*').eq('company_id', input.companyId).eq('id', underlayId).single(),
    supabaseService.from('customers').select('*').eq('company_id', input.companyId).eq('id', customerId).single(),
    supabaseService.from('customer_contracts').select('*').eq('company_id', input.companyId).eq('id', contractId).single(),
    supabaseService.from('customer_invoices').select('*').eq('company_id', input.companyId).eq('invoice_export_item_id', input.invoiceExportItemId).maybeSingle(),
    supabaseService.from('pricing_runs').select('*').eq('company_id', input.companyId).eq('id', pricingRunId).single(),
    readBillingRows('pricing_preview_lines', input.companyId, { pricing_run_id: pricingRunId }, 'sort_order').then(data => ({ data, error: null })),
  ])
  for (const result of [underlay, customer, contract, invoice, pricingRun, pricingLines]) if (result.error) throw result.error
  const underlayRow = underlay.data as Row
  const invoiceRow = (invoice.data as Row | null) ?? null
  const approval = objectValue(objectValue(item.metadata).approval)
  const notCompared = { reservation: null, reservationReadFailed: false }
  const reservationResult = isOpenInvoiceReservation(item, invoiceRow)
    ? await readReservationReview(input.companyId, item, invoiceRow).then(
      (reservation) => ({ reservation, reservationReadFailed: false }),
      () => ({ ...notCompared, reservationReadFailed: true }),
    )
    : notCompared
  const handedOver = (await readHandedOverFiles(input.companyId, [item])).size > 0
  const fileExport = readFileExportStatus(item, invoiceRow, handedOver)
  const exportStatus = fileExport ?? invoiceExportStatus(item.status)
  const lifecycleStage: InvoiceReviewLifecycleStage = !invoiceRow
    ? 'awaiting_invoice_projection'
    : fileExport?.id && !handedOver
      ? 'file_created'
      : !exportStatus.needsAction && (text(item.status) === 'sent' || text(invoiceRow.status) === 'sent')
        ? 'dispatched'
        : text(approval.status) === 'approved'
          ? 'approved'
          : 'invoice_projected'
  const snapshotId = text(underlayRow.contract_price_snapshot_id) ?? text(underlayRow.pricing_snapshot_id)
  let priceSnapshot: Row | null = null
  if (snapshotId) {
    const result = await supabaseService.from('contract_price_snapshots').select('*').eq('company_id', input.companyId).eq('id', snapshotId).maybeSingle()
    if (result.error) throw result.error
    priceSnapshot = (result.data as Row | null) ?? null
  }
  const priceCheck = await checkLockedAdditions({ companyId: input.companyId, underlay: underlayRow, lines: (pricingLines.data ?? []) as Row[] })
  return {
    item,
    underlay: underlayRow,
    customer: customer.data as Row,
    contract: contract.data as Row,
    invoice: invoiceRow,
    lifecycleStage,
    fileExport,
    exportStatus,
    ...reservationResult,
    pricingRun: pricingRun.data as Row,
    pricingLines: (pricingLines.data ?? []) as Row[],
    priceWarnings: priceCheck.warnings,
    priceSnapshot,
    approval,
  }
}

async function readReservationReview(companyId: string, item: Row, invoice: Row | null) {
  const activePath = invoiceReviewActivePath(await loadTenantInvoiceProviderSelection(companyId))
  if (!activePath) return null

  const runId = text(item.export_run_id)
  const runResult = runId ? await supabaseService.from('invoice_export_runs')
    .select('id,provider,environment,status').eq('company_id', companyId).eq('id', runId).maybeSingle() : null
  if (runResult?.error) throw runResult.error
  const run = runResult?.data ?? null
  if (!isEarlierInvoiceReservation(item, run, activePath)) return null

  return {
    activePath,
    itemPath: { provider: text(item.provider), environment: text(item.environment) },
    runPath: run ? { provider: text(run.provider), environment: text(run.environment) } : null,
    runId: text(run?.id),
    runStatus: text(run?.status),
    attemptCount: num(item.attempt_count),
    providerConfirmedAt: text(item.provider_confirmed_at),
    deliveryUncertain: item.provider_delivery_uncertain === true,
    hasPartnerReference: Boolean(text(item.provider_invoice_number) || text(item.provider_invoice_guid) ||
      text(item.provider_invoice_id) || text(invoice?.partner_invoice_reference)),
    hasInvoiceNumber: Boolean(text(invoice?.invoice_number)),
  }
}

/** Transfer is a separate axis from the human approval recorded in metadata. */
export function invoiceExportStatus(status: unknown): { label: string; needsAction: boolean } {
  if (status === 'sent') return { label: 'Överförd till fakturapartner', needsAction: false }
  // GDPR art. 18: held from invoice export until the restriction no longer covers it.
  if (status === 'restricted_review') return { label: 'Spärrad – för granskning', needsAction: true }
  if (['failed', 'rejected', 'configuration_error', 'needs_review', 'failed_retryable'].includes(String(status))) return { label: 'Överföringen kräver åtgärd', needsAction: true }
  if (['pending', 'queued', 'ready', 'approved', 'draft', 'prepared', 'exporting', 'processing'].includes(String(status))) return { label: 'Väntar på överföring', needsAction: false }
  return { label: 'Överföringsstatus behöver kontrolleras', needsAction: false }
}
