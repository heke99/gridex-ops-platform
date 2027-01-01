import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { isUuid } from '@/lib/validation/uuid'
import { productionFunctionMissing, productionOffsetEnabled } from '@/lib/production/invoiceOffset'
import { isSharedBillingFailure } from './monthlyReview'
import { withBillingLease } from "./monthLease"
import { withAutomationLock } from '@/lib/automation/locks'
import { MonthIncompleteError } from '@/lib/billing/monthIncomplete'
import { readInvoiceReviewPages } from '@/lib/billing/invoiceReviewPages'
import { invoiceGroupPreparationMessages, readInvoiceGroupPreparationCode, type InvoiceGroupPreparationCode } from '@/lib/billing/invoiceGroupPreparationFeedback'
import { requireInvoiceSourceCopiesAvailable } from '@/lib/ediel/retention/financeCopyRetention'
import { isFileProvider, type DispatchProvider } from '@/lib/billing/providers/registry'
import { invoiceDeliveryMode, resolveInvoiceDeliveryFor, type InvoiceDeliveryContract, type InvoiceDeliveryCustomer } from '@/lib/billing/effectiveInvoiceDelivery'
import { createHash, randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import {
  calculateUnderlayPricingWithCore,
  loadLockedUnderlayPricingWithCore,
  type UnderlayCorePricingResult,
} from '@/lib/pricing/underlayPricingAdapter'
import { LOCKED_INVOICE_FEE_MESSAGE, lockedLinesHaveInvoiceFee } from '@/lib/customer-contracts/invoiceFeeRule'
import { lockPricingPreview } from '@/lib/pricing/engine'
import { PricingLockRefusedError } from '@/lib/pricing/lockRefusal'
import { isReplacedUnderlay } from '@/lib/billing/underlayPeriodOverlap'
import { emitDomainEvent } from '@/lib/events/domainEvents'
import { FROZEN_PAYMENT_TERMS_SOURCE } from '@/lib/billing/invoiceApprovalSnapshot'
import { allowedPaymentTermsDays, billingSettingsMissingFields } from '@/lib/billing/billingSettingsModel'

type Row = Record<string, unknown>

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

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Row)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function hash(value: unknown) {
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

function monthParts(value: string) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value.trim())
  if (!match) throw new DraftReviewError('Ogiltig fakturamånad. Förväntat format YYYY-MM.')
  return { billingMonth: value.trim(), year: Number(match[1]), month: Number(match[2]) }
}

async function loadUnderlays(companyId: string, billingMonth: string, includeSeriesBasis: boolean,
  scope: { customerId: string | null; underlayId: string | null } = { customerId: null, underlayId: null }) {
  const { year, month } = monthParts(billingMonth)
  const columns = 'id,company_id,customer_id,site_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,underlay_year,underlay_month,status,readiness_status,total_kwh,currency,billing_period_start,billing_period_end,missing_values_count,source_meter_value_count,price_area,pricing_snapshot_id,contract_price_snapshot_id,price_plan_id,price_plan_version_id,billing_block_reason,billing_configuration_snapshot_sha256,portfolio_id,portfolio_monthly_settlement_id,portfolio_settlement_revision,portfolio_settlement_sha256,vat_rate,energy_direction,settlement_type'
  const rows = await readInvoiceReviewPages(afterId => {
    const source = supabaseService.from('billing_underlays')
    const select = includeSeriesBasis
      ? source.select(`${columns},price_timeline_basis_sha256:payload->contract_price_timeline->>basisSha256`)
      : source.select(columns)
    let scoped = select
      .eq('company_id', companyId)
      .eq('underlay_year', year)
      .eq('underlay_month', month)
    // OPS-1811-20: apply the chosen cohort in the database, never after a full-month read.
    if (scope.customerId) scoped = scoped.eq('customer_id', scope.customerId)
    if (scope.underlayId) scoped = scoped.eq('id', scope.underlayId)
    const query = scoped
      .order('id', { ascending: true })
      .limit(1_000)
    return afterId === null ? query : query.gt('id', afterId)
  }, 'invoice_review_prepare_underlay_cursor_not_advanced')
  return rows.filter(row => !isReplacedUnderlay(row))
}

async function loadExistingUnderlayIds(companyId: string, underlayIds: string[]) {
  const ids = new Set<string>()
  for (let offset = 0; offset < underlayIds.length; offset += 200) {
    const chunk = underlayIds.slice(offset, offset + 200)
    const rows = await readInvoiceReviewPages(afterId => {
      const query = supabaseService
        .from('invoice_export_items')
        .select('id,billing_underlay_id')
        .eq('company_id', companyId)
        .neq('status', 'cancelled')
        .in('billing_underlay_id', chunk)
        .order('id', { ascending: true })
        .limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_review_prepare_reservation_cursor_not_advanced')
    for (const row of rows) {
      const id = text(row.billing_underlay_id)
      if (id) ids.add(id)
    }
  }
  return ids
}

async function loadContracts(companyId: string, contractIds: string[]) {
  const map = new Map<string, Row>()
  for (let offset = 0; offset < contractIds.length; offset += 200) {
    const chunk = contractIds.slice(offset, offset + 200)
    const rows = await readInvoiceReviewPages(afterId => {
      const query = supabaseService
        .from('customer_contracts')
        .select('id,company_id,customer_id,contract_number,contract_name,contract_type,status,price_area_used,contract_price_snapshot_id,price_plan_id,price_plan_version_id,contract_product_version_id,snapshot_hash,customer_site_id,site_id,metering_point_id,billing_address_same_as_site,invoice_recipient,invoice_email,invoice_reference,billing_street,billing_postal_code,billing_city,billing_country,billing_level,consolidated_invoice,vat_rate,updated_at')
        .eq('company_id', companyId)
        .in('id', chunk)
        .order('id', { ascending: true })
        .limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_review_prepare_contract_cursor_not_advanced')
    for (const row of rows) {
      const id = text(row.id)
      if (id) map.set(id, row)
    }
  }
  return map
}

async function loadInvoiceCustomer(companyId: string, customerId: string) {
  const result = await supabaseService
    .from('customers')
    .select('customer_number,full_name,company_name,email,invoice_email,billing_street,billing_postal_code,billing_city,billing_country')
    .eq('company_id', companyId)
    .eq('id', customerId)
    .maybeSingle()
  if (result.error) throw result.error
  return (result.data ?? null) as (InvoiceDeliveryCustomer & { customer_number?: string | null }) | null
}

/** All supplied aliases must name the same exact entity; never choose a first site. */
function requireMatchingIdentity(row: Row, keys: string[], expected: string) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && text(row[key]) !== expected) {
      throw new DraftReviewError('Faktureringsunderlagets kund-/avtals-/anläggningsidentitet är motstridig.')
    }
  }
}

async function loadSharedDraftDelivery(input: {
  companyId: string
  customerId: string
  contractId: string
  underlay: Row
  contract: Row
}) {
  const { companyId, customerId, contractId, underlay, contract } = input
  if (text(contract.company_id) !== companyId || text(contract.customer_id) !== customerId ||
      text(underlay.company_id) !== companyId) {
    throw new DraftReviewError('Kundavtalet tillhör inte faktureringsunderlagets bolag och kund.')
  }
  requireMatchingIdentity(underlay, ['customer_contract_id', 'contract_id'], contractId)
  const customer = await loadInvoiceCustomer(companyId, customerId)
  const confirmedEmail = text(contract.invoice_email) ?? text(customer?.invoice_email)
  const hasSiteIdentity = [underlay.customer_site_id, underlay.site_id, underlay.metering_point_id,
    contract.customer_site_id, contract.site_id, contract.metering_point_id].some((value) => value !== undefined && value !== null)
  let siteAddress: { street: string | null; postalCode: string | null; city: string | null; country: string | null } | null = null
  const completeContractAddress = Boolean(text(contract.billing_street) && text(contract.billing_postal_code) && text(contract.billing_city))
  if (!completeContractAddress && contract.billing_address_same_as_site === true && (hasSiteIdentity || !confirmedEmail)) {
    const siteId = text(underlay.customer_site_id) ?? text(underlay.site_id)
    const meteringPointId = text(underlay.metering_point_id)
    if (!siteId || !meteringPointId) throw new DraftReviewError('Exakt anläggnings- och mätpunktsidentitet saknas.')
    requireMatchingIdentity(underlay, ['customer_site_id', 'site_id'], siteId)
    requireMatchingIdentity(contract, ['customer_site_id', 'site_id'], siteId)
    requireMatchingIdentity(contract, ['metering_point_id'], meteringPointId)
    const [siteResult, meterResult] = await Promise.all([
      supabaseService.from('customer_sites')
        .select('id,company_id,customer_id,street,postal_code,city,country')
        .eq('company_id', companyId).eq('customer_id', customerId).eq('id', siteId).maybeSingle(),
      supabaseService.from('metering_points')
        .select('id,company_id,customer_id,customer_site_id,site_id')
        .eq('company_id', companyId).eq('customer_id', customerId).eq('id', meteringPointId).maybeSingle(),
    ])
    if (siteResult.error) throw siteResult.error
    if (meterResult.error) throw meterResult.error
    const site = siteResult.data as Row | null
    const meter = meterResult.data as Row | null
    if (!site || !meter || text(site.id) !== siteId || text(meter.id) !== meteringPointId ||
        text(site.company_id) !== companyId || text(meter.company_id) !== companyId ||
        text(site.customer_id) !== customerId || text(meter.customer_id) !== customerId ||
        !(text(meter.customer_site_id) ?? text(meter.site_id))) {
      throw new DraftReviewError('Exakt anläggning eller mätpunkt saknas inom samma bolag och kund.')
    }
    requireMatchingIdentity(meter, ['customer_site_id', 'site_id'], siteId)
    siteAddress = { street: text(site.street), postalCode: text(site.postal_code), city: text(site.city), country: text(site.country) }
  }
  const delivery = resolveInvoiceDeliveryFor('document', {
    contract: contract as InvoiceDeliveryContract,
    customer,
    siteAddress,
  }, 'shared')
  if (!delivery.recipient) throw new DraftReviewError('Fakturamottagare saknas på avtalet och kunden.')
  if (!delivery.email && !delivery.postalAddress) {
    throw new DraftReviewError('Fakturan saknar bekräftad faktura-e-post eller komplett fakturaadress.')
  }
  return { customer, delivery }
}

async function loadPriceSnapshot(companyId: string, snapshotId: string | null) {
  if (!snapshotId) return null
  const result = await supabaseService
    .from('contract_price_snapshots')
    .select('id,contract_id,pricing_model,snapshot_hash,snapshot_schema_version,price_option_reference,area_price_reference,price_plan_version_id,price_plan_id,spot_weight_percent,portfolio_weight_percent,fixed_weight_percent,invoice_delivery_method,valid_from,valid_to')
    .eq('company_id', companyId)
    .eq('id', snapshotId)
    .maybeSingle()
  if (result.error) throw result.error
  return (result.data as Row | null) ?? null
}

/** Ett låst pris ändras inte. Har det en avgift för fakturan blir det ett ärende i stället för en faktura. */
function withoutInvoiceFee(pricing: UnderlayCorePricingResult): UnderlayCorePricingResult {
  if (pricing.energyDirection !== 'production' && lockedLinesHaveInvoiceFee(pricing.lines)) throw new LockedInvoiceFeeError(LOCKED_INVOICE_FEE_MESSAGE)
  return pricing
}

async function ensureLockedPricing(input: {
  companyId: string
  billingUnderlayId: string
  actorUserId: string | null
}): Promise<UnderlayCorePricingResult> {
  const existing = await loadLockedUnderlayPricingWithCore(input)
  if (existing?.locked) return withoutInvoiceFee(existing)
  const calculated = await calculateUnderlayPricingWithCore({
    companyId: input.companyId,
    billingUnderlayId: input.billingUnderlayId,
    persist: true,
  })
  if (calculated.status !== 'success' || !calculated.pricingRunId) {
    throw new DraftReviewError('Prisberäkningen blev inte klar.')
  }
  await lockPricingPreview({
    companyId: input.companyId,
    pricingRunId: calculated.pricingRunId,
    actorUserId: input.actorUserId,
  })
  const locked = await loadLockedUnderlayPricingWithCore(input)
  if (!locked?.locked) throw new DraftReviewError('Prisberäkningen kunde inte verifieras som låst.')
  return withoutInvoiceFee(locked)
}

/**
 * Samma väg som ensureLockedPricing för varje anläggning i samlingsfakturan, men alla priser låses tillsammans:
 * kan ett pris inte räknas eller låsas är inget nytt pris låst. Ett pris som redan är låst används som det är.
 */
async function ensureLockedGroupPricing(input: {
  companyId: string
  customerId: string
  billingMonth: string
  actorUserId: string
  members: Array<{ underlayId: string; contractId: string; termsFrozen: boolean }>
}): Promise<Map<string, UnderlayCorePricingResult>> {
  const { companyId } = input
  const prices = new Map<string, UnderlayCorePricingResult>()
  const load = async (underlayId: string) => {
    const pricing = await loadLockedUnderlayPricingWithCore({ companyId, billingUnderlayId: underlayId })
    if (pricing?.locked && pricing.pricingRunId) prices.set(underlayId, withoutInvoiceFee(pricing))
  }
  for (const { underlayId } of input.members) await load(underlayId)
  const unpriced = input.members.filter(({ underlayId }) => !prices.has(underlayId))
  if (unpriced.length === 0) return prices
  // Betalvillkoren fryses före den första prisberäkningen, som för en enskild faktura.
  if (input.members.some(member => !member.termsFrozen)) throw new GroupedDraftError('invoice_group_issuer_terms_missing')

  const runIds: string[] = []
  // En engångsavgift i ett tidigare underlag i gruppen är inte journalförd förrän priserna låses.
  const onceChargesByContract = new Map<string, Set<string>>()
  for (const { underlayId, contractId } of unpriced) {
    const onceCharges = onceChargesByContract.get(contractId) ?? new Set<string>()
    onceChargesByContract.set(contractId, onceCharges)
    const calculated = await calculateUnderlayPricingWithCore({ companyId, billingUnderlayId: underlayId, persist: true, onceCharges })
    if (calculated.status !== 'success' || !calculated.pricingRunId) throw new GroupedDraftError('invoice_group_price_not_locked')
    runIds.push(calculated.pricingRunId)
  }
  const { data, error } = await supabaseService.rpc('gridex_lock_invoice_group_pricing_v1' as never, {
    p_company_id: companyId, p_customer_id: input.customerId, p_billing_month: input.billingMonth,
    p_actor_user_id: input.actorUserId, p_pricing_run_ids: runIds,
  } as never)
  if (isSharedBillingFailure(error)) throw error
  if (error?.message === 'invoice_fee_locked') throw new LockedInvoiceFeeError(LOCKED_INVOICE_FEE_MESSAGE)
  if (error || (data as { lockedPricingRuns?: unknown } | null)?.lockedPricingRuns !== runIds.length) {
    throw new GroupedDraftError(readInvoiceGroupPreparationCode(error?.message ?? '') ?? 'invoice_group_price_not_locked')
  }
  for (const { underlayId } of unpriced) {
    await load(underlayId)
    if (!prices.has(underlayId)) throw new GroupedDraftError('invoice_group_price_not_locked')
  }
  return prices
}

function buildCalculationSnapshot(input: {
  underlay: Row
  contract: Row
  priceSnapshot: Row | null
  pricing: UnderlayCorePricingResult
  billingMonth: string
}) {
  const priceArea = text(input.underlay.price_area) ?? text(input.contract.price_area_used)
  if (!priceArea || !['SE1', 'SE2', 'SE3', 'SE4'].includes(priceArea)) {
    throw new DraftReviewError('Fakturan saknar entydigt elområde SE1–SE4.')
  }
  const contractId = text(input.contract.id)
  const snapshotContractId = text(input.priceSnapshot?.contract_id)
  if (snapshotContractId && contractId && snapshotContractId !== contractId) {
    throw new DraftReviewError('Prissnapshoten tillhör inte samma kundavtal.')
  }
  return {
    schema: 'gridex_invoice_calculation_v1',
    billing_month: input.billingMonth,
    billing_underlay_id: text(input.underlay.id),
    customer_contract_id: contractId,
    contract_number: text(input.contract.contract_number),
    contract_type: text(input.contract.contract_type),
    contract_name: text(input.contract.contract_name),
    contract_product_version_id: text(input.contract.contract_product_version_id),
    price_area: priceArea,
    contract_price_snapshot_id: text(input.priceSnapshot?.id) ?? text(input.underlay.contract_price_snapshot_id) ?? text(input.underlay.pricing_snapshot_id),
    contract_price_snapshot_hash: text(input.priceSnapshot?.snapshot_hash) ?? text(input.contract.snapshot_hash),
    pricing_snapshot_schema_version: text(input.priceSnapshot?.snapshot_schema_version),
    pricing_model: text(input.priceSnapshot?.pricing_model),
    price_option_reference: text(input.priceSnapshot?.price_option_reference),
    area_price_reference: text(input.priceSnapshot?.area_price_reference),
    price_plan_id: text(input.underlay.price_plan_id) ?? text(input.contract.price_plan_id),
    price_plan_version_id: text(input.underlay.price_plan_version_id) ?? text(input.contract.price_plan_version_id),
    billing_configuration_snapshot_sha256: text(input.underlay.billing_configuration_snapshot_sha256),
    portfolio_id: text(input.underlay.portfolio_id),
    portfolio_monthly_settlement_id: text(input.underlay.portfolio_monthly_settlement_id),
    portfolio_settlement_revision: num(input.underlay.portfolio_settlement_revision),
    portfolio_settlement_sha256: text(input.underlay.portfolio_settlement_sha256),
    period_start: text(input.underlay.billing_period_start),
    period_end: text(input.underlay.billing_period_end),
    total_kwh: num(input.underlay.total_kwh),
    pricing_run_id: input.pricing.pricingRunId,
    pricing_engine: input.pricing.engine,
    pricing_lines: input.pricing.lines,
    interval_evidence: input.pricing.intervalEvidence,
    subtotal_sek_ex_vat: input.pricing.subtotalSekExVat,
    vat_sek: input.pricing.vatSek,
    total_sek_inc_vat: input.pricing.totalSekIncVat,
    vat_rate: num(input.underlay.vat_rate) ?? num(input.contract.vat_rate) ?? 0.25,
  }
}

/** Where a case handler sets the company's payment terms and invoice profile. */
export const BILLING_SETTINGS_PATH = '/admin/billing/settings'

/** A single invoice cannot be prepared without the company's own frozen payment terms and invoice profile. */
export class InvoiceBillingSettingsNotFrozenError extends Error {
  readonly settingsPath = BILLING_SETTINGS_PATH
  constructor(readonly code: 'invoice_billing_settings_missing' | 'invoice_billing_configuration_not_frozen') {
    super(code === 'invoice_billing_settings_missing'
      ? `Bolagets betalvillkor eller fakturaprofil saknas, så fakturan kan inte beredas. Ange dem under Fakturering → Faktureringsinställningar (${BILLING_SETTINGS_PATH}) och bered fakturan igen.`
      : 'Bolagets betalvillkor kunde inte frysas för underlaget. Kontrollera fakturaberedskapen och bered fakturan igen.')
    this.name = 'InvoiceBillingSettingsNotFrozenError'
  }
}

function isRow(value: unknown): value is Row {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const CUSTOMER_DELIVERY_BLOCKS = new Set(['invoice_recipient_missing', 'invoice_distribution_missing'])

/** Spärren som fakturaberedskapen sparade på underlaget, i klartext. Null när ingen spärr är sparad. */
async function readinessBlockReason(companyId: string, underlayId: string): Promise<string | null> {
  const result = await (tenantDb(companyId).from('billing_underlays')
    .select('id,customer_id,invoice_readiness_issues') as TenantSelect)
    .eq('id', underlayId).maybeSingle()
  if (result.error) throw result.error
  const row = (result.data ?? null) as Row | null
  const issues = Array.isArray(row?.invoice_readiness_issues) ? (row.invoice_readiness_issues as unknown[]).filter(isRow) : []
  const blocked = issues.filter(issue => issue.severity === 'blocked')
  if (blocked.some(issue => CUSTOMER_DELIVERY_BLOCKS.has(String(issue.code)))) {
    const customerId = text(row?.customer_id)
    return `Kunden saknar fakturamottagare, e-post eller fakturaadress. Komplettera uppgifterna på kundkortet${
      customerId ? ` (/admin/customers/${customerId})` : ''} och bered fakturan igen.`
  }
  // Beredskapens egna spärrar slutar med underlagets id. Andra texter kan komma från databasen och visas inte.
  const suffix = ` (underlag ${underlayId})`
  const message = blocked.map(issue => text(issue.message)).find(value => value?.endsWith(suffix))
  return message ? `Fakturan kan inte beredas: ${message.slice(0, -suffix.length)}` : null
}

/**
 * The payment terms and invoice profile frozen on exactly this tenant's underlay by the canonical readiness
 * owner (billing_configuration_v1, immutable once written). An unfrozen underlay is frozen once through the
 * shared month freeze; a frozen one is never re-frozen, so a later settings change cannot reach it.
 * Missing or unusable settings are refused; there is no default term.
 */
type TenantSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
async function loadFrozenBillingConfiguration(companyId: string, underlayId: string, freezeMonth: () => Promise<unknown>) {
  const read = async () => {
    const result = await (tenantDb(companyId).from('billing_underlays')
      .select('id,company_id,billing_configuration_snapshot,billing_configuration_snapshot_sha256') as TenantSelect)
      .eq('id', underlayId).maybeSingle()
    if (result.error) throw result.error
    const row = (result.data ?? null) as Row | null
    return row && row.company_id === companyId && row.id === underlayId ? row : null
  }
  let row = await read()
  if (!text(row?.billing_configuration_snapshot_sha256)) {
    await freezeMonth()
    row = await read()
  }
  const sha = text(row?.billing_configuration_snapshot_sha256)
  const configuration = row?.billing_configuration_snapshot
  const terms = isRow(configuration) && isRow(configuration.payment_terms) ? configuration.payment_terms : null
  const dueDays = terms?.dueDays
  if (!sha || !/^[0-9a-f]{64}$/.test(sha) || !isRow(configuration) || configuration.schema !== 'billing_configuration_v1' ||
      configuration.company_id !== companyId || terms?.defaulted !== false ||
      !allowedPaymentTermsDays(dueDays) ||
      !isRow(configuration.invoice_profile)) {
    const company = await supabaseService.from('companies').select('id,billing_settings').eq('id', companyId).maybeSingle()
    if (company.error) throw company.error
    const missing = company.data?.id === companyId ? billingSettingsMissingFields(company.data.billing_settings) : ['payment_terms']
    if (!missing.length) {
      // Beredskapen har just avgjort varför underlaget inte frystes. Visa den orsaken, inte betalvillkoren.
      const reason = await readinessBlockReason(companyId, underlayId)
      if (reason) throw new InvoiceReadinessBlockedError(reason)
    }
    throw new InvoiceBillingSettingsNotFrozenError(missing.length
      ? 'invoice_billing_settings_missing' : 'invoice_billing_configuration_not_frozen')
  }
  return { sha, dueDays, invoiceProfile: configuration.invoice_profile as Row }
}

class UnconfirmedInvoiceWrite extends Error {}

function requireInvoiceReceipt(data: unknown, key: 'invoiceId' | 'invoice_id') {
  if (!isRow(data) || !isUuid(data[key]) || typeof data.existing !== 'boolean') {
    throw new UnconfirmedInvoiceWrite('Fakturautkastets skrivkvitto kunde inte bekräftas.')
  }
}

async function createDraft(input: {
  automated: boolean
  companyId: string
  billingMonth: string
  environment: 'test' | 'production'
  provider: DispatchProvider
  actorUserId: string | null
  underlay: Row
  contract: Row
  freezeMonth: () => Promise<unknown>
}) {
  const underlayId = text(input.underlay.id)
  const customerId = text(input.underlay.customer_id)
  const contractId = text(input.underlay.customer_contract_id) ?? text(input.underlay.contract_id)
  if (!underlayId || !customerId || !contractId || contractId !== text(input.contract.id)) {
    throw new DraftReviewError('Faktureringsunderlagets kund-/avtalsidentitet är ofullständig.')
  }
  const mode = invoiceDeliveryMode()
  // Validate identities and shared delivery before pricing locks or the atomic draft write.
  const shared = mode === 'shared' ? await loadSharedDraftDelivery({
    companyId: input.companyId, customerId, contractId, underlay: input.underlay, contract: input.contract,
  }) : null
  await requireInvoiceSourceCopiesAvailable({ companyId: input.companyId, underlayId })
  const snapshotId = text(input.underlay.contract_price_snapshot_id) ?? text(input.underlay.pricing_snapshot_id) ?? text(input.contract.contract_price_snapshot_id)
  const priceSnapshot = await loadPriceSnapshot(input.companyId, snapshotId)
  if (!priceSnapshot) throw new DraftReviewError('Exakt kontraktsprissnapshot saknas.')
  const invoiceCustomer = shared ? shared.customer : await loadInvoiceCustomer(input.companyId, customerId)
  const customerNumber = text(invoiceCustomer?.customer_number)
  // Same effective recipient/delivery as billing readiness and export.
  const delivery = shared?.delivery ?? resolveInvoiceDeliveryFor('document', { contract: input.contract as InvoiceDeliveryContract, customer: invoiceCustomer }, mode)
  const deliveryMethod = isFileProvider(input.provider) ? text(priceSnapshot.invoice_delivery_method) : null
  if (deliveryMethod && deliveryMethod !== 'paper' && deliveryMethod !== 'email') {
    throw new DraftReviewError('Filexporten stöder inte fakturans valda leveranssätt.')
  }
  if (deliveryMethod === 'paper' && !delivery.postalAddress) {
    throw new DraftReviewError('Pappersfaktura har valts men en komplett fakturaadress saknas.')
  }
  if (deliveryMethod === 'email' && !delivery.email) {
    throw new DraftReviewError('Faktura via e-post har valts men en bekräftad faktura-e-post saknas.')
  }
  // Owner decision 2026-12-02: the company's own terms and profile are frozen before any pricing side effect.
  const frozenConfiguration = await loadFrozenBillingConfiguration(input.companyId, underlayId, input.freezeMonth)
  const pricing = await ensureLockedPricing({
    companyId: input.companyId,
    billingUnderlayId: underlayId,
    actorUserId: input.actorUserId,
  })
  if (!pricing.pricingRunId) throw new DraftReviewError('Låst pricing_run saknas.')
  const frozenUnderlay = { ...input.underlay, billing_configuration_snapshot_sha256: frozenConfiguration.sha }
  // The terms live in the hashed, immutable calculation snapshot; approval, file and dispatch read only them.
  const calculationSnapshot = {
    ...buildCalculationSnapshot({ underlay: frozenUnderlay, contract: input.contract, priceSnapshot, pricing, billingMonth: input.billingMonth }),
    ...(deliveryMethod ? { invoice_delivery_method: deliveryMethod } : {}),
    payment_terms: { due_days: frozenConfiguration.dueDays, source: FROZEN_PAYMENT_TERMS_SOURCE },
    invoice_profile: frozenConfiguration.invoiceProfile,
  }
  const calculationHash = hash(calculationSnapshot)
  const runId = randomUUID()
  const itemId = randomUUID()
  const now = new Date().toISOString()
  const canonicalKey = `invoice-review:${input.provider}:${input.companyId}:${underlayId}:${pricing.pricingRunId}`
  const runKey = `invoice-review-run:${canonicalKey}`
  const approval = { status: 'pending_review', prepared_at: now, prepared_by: input.actorUserId, calculation_snapshot_sha256: calculationHash }
  const invoiceAddress = {
    recipient: delivery.recipient,
    email: delivery.email,
    reference: delivery.reference,
    street: delivery.postalAddress?.street ?? null,
    postal_code: delivery.postalAddress?.postalCode ?? null,
    city: delivery.postalAddress?.city ?? null,
    country: delivery.postalAddress?.country ?? text(input.contract.billing_country) ?? 'SE',
  }
  const legacyItem = {
    id: itemId,
    company_id: input.companyId,
    billing_underlay_id: underlayId,
    contract_id: contractId,
    customer_id: customerId,
    site_id: text(input.underlay.customer_site_id) ?? text(input.underlay.site_id),
    metering_point_id: text(input.underlay.metering_point_id),
    status: 'ready',
    readiness_status: 'ready',
    blocker_reasons: [],
    pricing_line_items: pricing.lines,
    invoice_recipient: invoiceAddress.recipient,
    invoice_email: invoiceAddress.email,
    invoice_reference: invoiceAddress.reference,
    billing_level: text(input.contract.billing_level) ?? 'customer',
    consolidated_invoice: input.contract.consolidated_invoice === true,
    invoice_address_snapshot: invoiceAddress,
    site_address_snapshot: {},
    consolidated_invoice_group_key: input.contract.consolidated_invoice === true ? `customer:${customerId}` : `underlay:${underlayId}`,
    adapter_key: 'gridex_billing_partner_v1',
    payload_version: 'billing_export_item_v4c',
    adapter_payload_snapshot: {},
    external_reference: `BILLING-${input.billingMonth}-${underlayId.slice(0, 8).toUpperCase()}`,
    export_status: 'not_queued',
    idempotency_key: `legacy:${canonicalKey}`,
    payload_snapshot: {
      underlay: input.underlay,
      contract: input.contract,
      pricing: { ...pricing, pricingRunId: pricing.pricingRunId },
      calculation: calculationSnapshot,
      calculation_snapshot_sha256: calculationHash,
      approval,
    },
    created_at: now,
    updated_at: now,
  }
  const legacyRun = {
    id: runId,
    company_id: input.companyId,
    period_month: input.billingMonth,
    target_system: input.provider,
    export_format: 'json',
    status: 'ready',
    rows_total: 1,
    rows_ready: 1,
    rows_blocked: 0,
    rows_exported: 0,
    blocker_summary: [],
    created_by: input.actorUserId,
    created_at: now,
    updated_at: now,
    adapter_key: 'gridex_billing_partner_v1',
    payload_version: 'billing_export_v4c',
    retry_policy: { maxAttempts: 3, strategy: 'manual_retry' },
    idempotency_key: runKey,
    metadata: { source: 'invoice_review_v1', approval_required: true, calculation_snapshot_sha256: calculationHash },
  }
  const canonicalItem = {
    id: itemId,
    company_id: input.companyId,
    billing_underlay_id: underlayId,
    pricing_run_id: pricing.pricingRunId,
    customer_contract_id: contractId,
    customer_id: customerId,
    metering_point_id: text(input.underlay.metering_point_id),
    period_start: text(input.underlay.billing_period_start),
    period_end: text(input.underlay.billing_period_end),
    total_kwh: num(input.underlay.total_kwh) ?? 0,
    currency: text(input.underlay.currency) ?? 'SEK',
    provider: input.provider,
    environment: input.environment,
    financing_mode: 'invoice_service',
    amount_ex_vat: pricing.subtotalSekExVat,
    vat_amount: pricing.vatSek,
    amount_inc_vat: pricing.totalSekIncVat,
    idempotency_key: canonicalKey,
    metadata: { billing_month: input.billingMonth, customer_number: customerNumber, approval, calculation_snapshot_sha256: calculationHash, contract_type: text(input.contract.contract_type), price_area: calculationSnapshot.price_area },
  }
  const canonicalInvoice = {
    invoice_export_item_id: itemId,
    customer_id: customerId,
    customer_contract_id: contractId,
    period_start: text(input.underlay.billing_period_start),
    period_end: text(input.underlay.billing_period_end),
    total_kwh: num(input.underlay.total_kwh) ?? 0,
    currency: text(input.underlay.currency) ?? 'SEK',
    amount_ex_vat: pricing.subtotalSekExVat,
    vat_amount: pricing.vatSek,
    amount_inc_vat: pricing.totalSekIncVat,
    metadata: { source: 'invoice_review_v1', approval, calculation_snapshot_sha256: calculationHash, customer_number: customerNumber },
  }
  // Export graph and calculation snapshot are written in one transaction; a failure leaves no reservation.
  const draftRpc = input.provider === 'capway_aptic'
    ? 'gridex_create_capway_invoice_review_draft_v1'
    : 'gridex_create_invoice_review_draft_v1'
  const created = await supabaseService.rpc(draftRpc, {
    p_company_id: input.companyId,
    p_run: {
      id: runId,
      company_id: input.companyId,
      provider: input.provider,
      environment: input.environment,
      billing_month: input.billingMonth,
      financing_mode: 'invoice_service',
      readiness_snapshot: { underlay_id: underlayId, status: 'ready', approval_required: true },
      metadata: { source: 'invoice_review_v1', approval_required: true, calculation_snapshot_sha256: calculationHash },
      requested_by: input.actorUserId,
      idempotency_key: runKey,
      legacy_run: legacyRun,
      legacy_items: [legacyItem],
    },
    p_items: [canonicalItem],
    p_invoices: [canonicalInvoice],
    p_enrichment: {
      invoice_export_item_id: itemId,
      price_plan_version_id: text(input.underlay.price_plan_version_id) ?? text(input.contract.price_plan_version_id),
      price_area_code: calculationSnapshot.price_area,
      consumption_kwh: num(input.underlay.total_kwh),
      vat_rate: calculationSnapshot.vat_rate,
      calculation_snapshot: calculationSnapshot,
      calculation_snapshot_sha256: calculationHash,
      metadata: canonicalInvoice.metadata,
    },
  })
  if (created.error?.code === '23514' && created.error.message === 'price_timeline_invoice_review_required') {
    return 'price-timeline-review' as const
  }
  if (created.error?.code === '23514' && created.error.message === 'billing_underlay_contract_case_hold') {
    throw new DraftReviewError('Ett aktivt kundärende blockerar fakturering för det valda avtalet.')
  }
  if (created.error) throw created.error
  if (input.automated) requireInvoiceReceipt(created.data, 'invoice_id')
  // Utkastet kan finnas utan sin händelse efter ett avbrott. Nyckeln gör att den bara sparas en gång.
  await emitDomainEvent({
    companyId: input.companyId,
    eventType: 'invoice.created',
    aggregateType: 'invoice_export_item',
    aggregateId: itemId,
    subjectCustomerId: customerId,
    actorUserId: input.actorUserId,
    source: 'invoice_review_v1',
    payload: { billing_month: input.billingMonth, billing_underlay_id: underlayId, pricing_run_id: pricing.pricingRunId, approval_status: 'pending_review' },
    idempotencyKey: `invoice-review-created:${canonicalKey}`,
  }).catch(() => null)
  if (created.data?.existing === true) return 'existing' as const
  return 'created' as const
}

// Endast fasta förklaringar, aldrig feltext från prisunderlag eller databasanrop.
class DraftReviewError extends Error {}
class LockedInvoiceFeeError extends DraftReviewError {}
class InvoiceReadinessBlockedError extends DraftReviewError {}

function preparationMessage(error: unknown, fallback: string): string {
  if (error instanceof DraftReviewError || error instanceof PricingLockRefusedError || error instanceof InvoiceBillingSettingsNotFrozenError || error instanceof GroupedDraftError) {
    return error.message
  }
  return fallback
}

class GroupedDraftError extends Error {
  constructor(readonly code: InvoiceGroupPreparationCode) {
    super(invoiceGroupPreparationMessages[code])
  }
}

/**
 * Freezes each billable underlay's billing configuration (payment terms, invoice profile, provider) through the
 * canonical readiness owner, then reads back the frozen hashes for exactly these tenant underlays. The owner only
 * writes rows without a snapshot (immutable afterwards), so a retry keeps the first frozen values.
 */
async function freezeMonthBillingConfiguration(companyId: string, billingMonth: string, freezeBeforePricingFor?: ReadonlySet<string>) {
  const { evaluateBillingMonthInvoiceReadiness } = await import('@/lib/billing/invoiceReadiness')
  await evaluateBillingMonthInvoiceReadiness({ companyId, billingMonth, freezeBeforePricingFor })
}

async function freezeBillingConfigurations(companyId: string, underlayIds: string[], freezeMonth: () => Promise<unknown>) {
  await freezeMonth()
  const frozen = new Map<string, string>()
  for (let offset = 0; offset < underlayIds.length; offset += 200) {
    const chunk = underlayIds.slice(offset, offset + 200)
    const rows = await readInvoiceReviewPages(afterId => {
      const query = (tenantDb(companyId).from('billing_underlays')
        .select('id,billing_configuration_snapshot_sha256') as TenantSelect)
        .in('id', chunk)
        .order('id', { ascending: true })
        .limit(200)
      return afterId === null ? query : query.gt('id', afterId)
    }, 'invoice_review_prepare_configuration_cursor_not_advanced')
    for (const row of rows) {
      const id = text(row.id)
      const sha = text(row.billing_configuration_snapshot_sha256)
      if (id && sha) frozen.set(id, sha)
    }
  }
  return frozen
}

async function createGroupedDraft(input: {
  automated: boolean
  companyId: string
  customerId: string
  billingMonth: string
  provider: DispatchProvider
  environment: 'test' | 'production'
  actorUserId: string | null
  underlays: Row[]
  contracts: Map<string, Row>
  freezeConfigurations: () => Promise<Map<string, string>>
}) {
  if (!input.actorUserId) throw new DraftReviewError('Välj en behörig fakturaberedare för samlingsfakturan.')
  if (input.underlays.length < 2) throw new GroupedDraftError('invoice_group_distinct_sites_required')
  const profile = await supabaseService.from('customers')
    .select('billing_profile_revision').eq('company_id', input.companyId).eq('id', input.customerId).single()
  // A scoped single() with no unique profile or site is a customer issue.
  if (profile.error?.code !== 'PGRST116' && isSharedBillingFailure(profile.error)) throw profile.error
  if (profile.error || !profile.data) throw new DraftReviewError('Kundens aktuella fakturauppgifter kunde inte bekräftas.')

  const members = []
  for (const underlay of input.underlays) {
    const underlayId = text(underlay.id)
    const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
    const contract = contractId ? input.contracts.get(contractId) : null
    const siteId = text(underlay.customer_site_id) ?? text(underlay.site_id)
    if (!underlayId || !contractId || !contract || !siteId ||
      underlay.status !== 'validated' || underlay.readiness_status !== 'ready') {
      throw new GroupedDraftError('invoice_group_source_not_ready')
    }
    const site = await supabaseService.from('customer_sites').select('updated_at')
      .eq('company_id', input.companyId).eq('customer_id', input.customerId).eq('id', siteId).single()
    if (site.error?.code !== 'PGRST116' && isSharedBillingFailure(site.error)) throw site.error
    if (site.error || !site.data) throw new GroupedDraftError('invoice_group_site_mismatch')
    const { delivery } = await loadSharedDraftDelivery({
      companyId: input.companyId, customerId: input.customerId, contractId, underlay, contract,
    })
    const priceSnapshot = await loadPriceSnapshot(input.companyId,
      text(underlay.contract_price_snapshot_id) ?? text(underlay.pricing_snapshot_id) ?? text(contract.contract_price_snapshot_id))
    if (!priceSnapshot) throw new DraftReviewError('En vald anläggning saknar bekräftade pris- och leveransvillkor.')
    const channel = text(priceSnapshot.invoice_delivery_method)
    members.push({ underlay, contract, contractId, priceSnapshot, source: {
      underlayId,
      contractUpdatedAt: text(contract.updated_at),
      customerBillingProfileRevision: profile.data.billing_profile_revision,
      siteUpdatedAt: site.data.updated_at,
      delivery: { recipient: delivery.recipient, reference: delivery.reference,
        ...(channel === 'email' ? { email: delivery.email } : { postalAddress: delivery.postalAddress }) },
    } })
  }

  // Payment terms and invoice profile are frozen once, before preparation; a frozen member is never re-frozen.
  // A member the owner could not freeze keeps no hash and the native function refuses it
  // (invoice_group_issuer_terms_missing) in its own order of checks.
  const frozen = input.underlays.some(underlay => !text(underlay.billing_configuration_snapshot_sha256))
    ? await input.freezeConfigurations()
    : null
  const configurationShaOf = (underlay: Row) =>
    text(underlay.billing_configuration_snapshot_sha256) ?? frozen?.get(String(underlay.id)) ?? null
  const prices = await ensureLockedGroupPricing({
    ...input, actorUserId: input.actorUserId,
    members: members.map(({ underlay, contractId, source: { underlayId } }) => ({
      underlayId, contractId, termsFrozen: configurationShaOf(underlay) !== null,
    })),
  })
  const sources = members.map(({ underlay, contract, priceSnapshot, source }) => {
    const pricing = prices.get(source.underlayId)!
    const configurationSha = configurationShaOf(underlay)
    const frozenUnderlay = { ...underlay, billing_configuration_snapshot_sha256: configurationSha }
    return { ...source, pricingRunId: pricing.pricingRunId, calculation: buildCalculationSnapshot({ underlay: frozenUnderlay, contract, priceSnapshot, pricing, billingMonth: input.billingMonth }) }
  })

  // A generated ABI follows the native migration. Supabase already supports
  // additive RPC names in this source's handwritten runtime boundary.
  const saved = await supabaseService.rpc('gridex_prepare_consolidated_invoice_v1', {
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_billing_month: input.billingMonth,
    p_provider: input.provider,
    p_environment: input.environment,
    p_actor_user_id: input.actorUserId,
    p_sources: sources,
  })
  if (isSharedBillingFailure(saved.error)) throw saved.error
  if (saved.error) throw new GroupedDraftError(readInvoiceGroupPreparationCode(saved.error.message) ?? 'invoice_group_prepare_failed')
  if (input.automated) requireInvoiceReceipt(saved.data, 'invoice_id')
  const receipt = saved.data as { invoice_id?: string; existing?: boolean } | null
  if (!receipt?.invoice_id || typeof receipt.existing !== 'boolean') {
    throw new DraftReviewError('Samlingsfakturans kvitto kunde inte bekräftas. Läs om beredningen.')
  }
  return receipt.existing
}

type PreparationInput = {
  companyId: string
  billingMonth: string
  environment?: 'test' | 'production'
  /** The tenant's selected invoice provider; the run is prepared for exactly this provider. */
  provider?: DispatchProvider
  actorUserId?: string | null
  customerId?: string | null
  billingUnderlayId?: string | null
  priceTimelineReviewContractIds?: readonly string[]
  freshPriceableUnderlayIds?: readonly string[]
  failedCustomerIds?: readonly string[]
}

/** Kundens produktion läggs på utkastet under samma lås. Ett fel här stoppar beredningen, så att ingen faktura går ut utan avdraget. */
async function planProductionOffsets(input: PreparationInput, lockToken: string) {
  if (!productionOffsetEnabled()) return null
  const { data, error } = await supabaseService.rpc('ediel_plan_production_offsets_v1' as never, {
    p_company_id: input.companyId, p_billing_month: input.billingMonth, p_actor_user_id: input.actorUserId ?? null,
    p_lock_token: lockToken, p_customer_id: text(input.customerId),
  } as never)
  if (error && productionFunctionMissing(error, 'ediel_plan_production_offsets_v1')) return null
  if (error) throw error
  const rows = data as unknown as Array<{ customerId?: string; status?: string }> | null
  if (!Array.isArray(rows) || rows.some(row => !text(row?.customerId) || !text(row?.status))) throw new Error('production_offset_receipt_invalid')
  const count = (status: string) => rows.filter(row => row.status === status).length
  return { planned: count('planned'), failed: count('failed'), waiting: count('waiting'), withoutInvoice: count('without_invoice') }
}

export async function prepareInvoiceDraftsForReview(input: PreparationInput, run?: { id: string; lockToken: string }) {
  await requireCompanyOperationalForWrites(input.companyId)
  const { billingMonth } = monthParts(input.billingMonth)
  const companyId = input.companyId
  const prepare = async ({ lockToken }: { lockToken: string }) => {
    const { data, error } = await supabaseService.rpc('gridex_billing_month_ready_v1' as never, {
      p_company_id: companyId, p_period_month: billingMonth, p_lock_token: lockToken, p_run_id: run?.id ?? null,
    } as never)
    if (error) throw error
    if (data !== true) throw new MonthIncompleteError()
    const result = await prepareLockedMonth({ ...input, billingMonth }, Boolean(run))
    const production = await planProductionOffsets({ ...input, billingMonth }, lockToken)
    return production ? { ...result, blocked: result.blocked + production.failed, production } : result
  }
  // The monthly owner already holds this lease. Every other caller takes
  // the same lease before reading the last run and keeps it through writes.
  if (run) return withBillingLease({ companyId, periodMonth: billingMonth, runId: run.id, lockToken: run.lockToken },
    () => prepare(run))
  try {
    return await withAutomationLock({
      companyId, lockKey: `billing-monthly-prepare:${companyId}:${billingMonth}`,
      ttlSeconds: 21_600, metadata: { domain: 'invoice_review_prepare', billingMonth }, run: prepare,
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'automation_already_running') throw new MonthIncompleteError()
    throw error
  }
}

async function prepareLockedMonth(input: PreparationInput, automated: boolean) {
  async function review(row: Row, step: string) {
    if (!automated) return
    const { leaveBillingReview } = await import('./monthlyReview')
    const customerId = text(row.customer_id)
    await leaveBillingReview(input.companyId, customerId
      ? { customerId, meteringPointId: text(row.metering_point_id) }
      : { table: 'billing_underlays', id: String(row.id) },
    `Kontrollera fakturautkast för ${input.billingMonth}. ${step}`, input.actorUserId)
  }

  const customerScope = input.customerId === undefined || input.customerId === null ? null : text(input.customerId)
  const underlayScope = input.billingUnderlayId === undefined || input.billingUnderlayId === null
    ? null
    : text(input.billingUnderlayId)
  if (input.customerId !== undefined && input.customerId !== null && !customerScope) {
    throw new DraftReviewError('Fakturaförberedelse fick ett tomt customerId-scope.')
  }
  if (input.billingUnderlayId !== undefined && input.billingUnderlayId !== null && !underlayScope) {
    throw new DraftReviewError('Fakturaförberedelse fick ett tomt billingUnderlayId-scope.')
  }

  const includeSeriesBasis = Boolean(input.freshPriceableUnderlayIds?.length && input.priceTimelineReviewContractIds?.length)
  const allUnderlays = await loadUnderlays(input.companyId, input.billingMonth, includeSeriesBasis,
    { customerId: customerScope, underlayId: underlayScope })
  // A failed refresh must not prepare last run's rows, even in a grouped invoice.
  const failedCustomers = new Set(automated ? input.failedCustomerIds : [])
  const underlays = allUnderlays.filter((row) =>
    !failedCustomers.has(String(row.customer_id)) &&
    (!customerScope || text(row.customer_id) === customerScope) &&
    (!underlayScope || text(row.id) === underlayScope),
  )
  if (underlayScope && underlays.length !== 1) {
    throw new DraftReviewError('Exakt faktureringsunderlag kunde inte hittas inom valt bolag, kund och månad.')
  }

  const underlayIds = underlays.map((row) => text(row.id)).filter((value): value is string => Boolean(value))
  const reservedUnderlays = await loadExistingUnderlayIds(input.companyId, underlayIds)
  const timelineReviewContracts = new Set(input.priceTimelineReviewContractIds)
  const timelineReviewsWithoutUnderlays = new Set(timelineReviewContracts)
  const invoiceReviewHolds = new Set<string>()
  for (const row of underlays) {
    const contractId = text(row.customer_contract_id) ?? text(row.contract_id)
    if (row.billing_block_reason === 'price_timeline_invoice_review_required' ||
      (contractId && timelineReviewContracts.has(contractId))) {
      invoiceReviewHolds.add(String(row.id))
      if (contractId) timelineReviewsWithoutUnderlays.delete(contractId)
    }
  }
  const contractIds = Array.from(new Set(underlays.map((row) => text(row.customer_contract_id) ?? text(row.contract_id))
    .filter((value): value is string => Boolean(value))))
  const contracts = await loadContracts(input.companyId, contractIds)
  const groupedByCustomer = new Map<string, Row[]>()
  const groupUnderlayIds = new Set<string>()
  for (const underlay of underlays) {
    const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
    const customerId = text(underlay.customer_id)
    const underlayId = text(underlay.id)
    if (!contractId || !customerId || !underlayId || contracts.get(contractId)?.consolidated_invoice !== true ||
      (text(underlay.energy_direction) ?? 'consumption') !== 'consumption' ||
      (text(underlay.settlement_type) ?? 'invoice') !== 'invoice') continue
    const grouped = groupedByCustomer.get(customerId) ?? []
    grouped.push(underlay)
    groupedByCustomer.set(customerId, grouped)
    groupUnderlayIds.add(underlayId)
  }

  for (const group of groupedByCustomer.values()) {
    // Explicit grouping must keep every selected member together.
    if (group.some(underlay => invoiceReviewHolds.has(String(underlay.id)))) {
      for (const underlay of group) invoiceReviewHolds.add(String(underlay.id))
    }
  }
  const ready = underlays.filter(row => row.status === 'validated' && row.readiness_status === 'ready' &&
    !invoiceReviewHolds.has(String(row.id)) && !reservedUnderlays.has(String(row.id)))

  let created = 0
  let alreadyPrepared = reservedUnderlays.size
  let failed = 0
  const errors: Array<{ billingUnderlayId: string; error: string }> = []
  const groupErrorCodes = new Set<InvoiceGroupPreparationCode>()
  // One freeze per run, shared by every selected group and single invoice of this tenant and month.
  let monthFreeze: Promise<void> | null = null
  // Beredningen räknar priset efter frysningen, både för enskilda fakturor och samlingsfakturor.
  const pricedAfterFreeze = new Set(ready.map(row => String(row.id)))
  const freezeMonth = () => (monthFreeze ??= freezeMonthBillingConfiguration(input.companyId, input.billingMonth, pricedAfterFreeze))
  let frozenConfigurations: Promise<Map<string, string>> | null = null
  const freezeConfigurations = () => (frozenConfigurations ??=
    freezeBillingConfigurations(input.companyId, [...groupUnderlayIds], freezeMonth))
  for (const [customerId, group] of groupedByCustomer) {
    // A held member is part of the selected scope. Do not prepare only the other sites.
    if (group.some(underlay => invoiceReviewHolds.has(String(underlay.id)))) continue
    try {
      const existing = await createGroupedDraft({
        automated,
        companyId: input.companyId, customerId, billingMonth: input.billingMonth,
        provider: input.provider ?? 'capway_aptic', environment: input.environment ?? 'test',
        actorUserId: input.actorUserId ?? null, underlays: group, contracts, freezeConfigurations,
      })
      if (existing) alreadyPrepared += group.filter(underlay => !reservedUnderlays.has(String(underlay.id))).length
      else created += 1
    } catch (error) {
      if (automated && (error instanceof UnconfirmedInvoiceWrite || isSharedBillingFailure(error))) throw error
      failed += 1
      await review(group[0], error instanceof LockedInvoiceFeeError ? error.message : 'Samlingsfakturan kunde inte beredas.')
      groupErrorCodes.add(error instanceof GroupedDraftError ? error.code : 'invoice_group_prepare_failed')
      errors.push({ billingUnderlayId: String(group[0].id), error: preparationMessage(error, 'Samlingsfakturan kunde inte beredas.') })
    }
  }
  let preparedSeriesSources = 0
  if (input.provider === 'file_export' && input.environment === 'test' && input.actorUserId && !underlayScope) {
    const fresh = new Set(input.freshPriceableUnderlayIds)
    const separateSeries = new Map<string, { rows: Row[]; held: boolean }>()
    for (const underlay of underlays) {
      const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
      const siteId = text(underlay.customer_site_id) ?? text(underlay.site_id)
      const pointId = text(underlay.metering_point_id)
      const customerId = text(underlay.customer_id)
      if (!contractId || !pointId || !customerId ||
          underlay.energy_direction !== 'consumption' || underlay.settlement_type !== 'invoice') continue
      const held = timelineReviewContracts.has(contractId)
      if (!held && !siteId) continue
      const key = JSON.stringify(held ? [customerId, contractId, pointId] : [customerId, contractId, siteId, pointId])
      const series = separateSeries.get(key) ?? { rows: [], held }
      series.rows.push(underlay)
      separateSeries.set(key, series)
    }
    for (const { rows, held } of separateSeries.values()) {
      const candidates = rows.filter(row => {
        const id = text(row.id)
        return id && row.billing_block_reason === 'price_timeline_invoice_review_required' &&
          row.status === 'validated' && row.readiness_status === 'ready' &&
          !groupUnderlayIds.has(id) && !reservedUnderlays.has(id)
      })
      if (candidates.length < 2) continue
      if (held) {
        // A fresh, complete series can be offered for TEST preparation. The
        // native owner still checks the current basis, prices and scope.
        const siteId = text(rows[0].customer_site_id) ?? text(rows[0].site_id)
        const basis = text(rows[0].price_timeline_basis_sha256)
        if (!siteId || !basis || !/^[a-f0-9]{64}$/.test(basis) || rows.length !== candidates.length ||
            !rows.every(row => fresh.has(String(row.id)) && row.price_timeline_basis_sha256 === basis &&
              (text(row.customer_site_id) ?? text(row.site_id)) === siteId)) continue
      }
      const members = candidates.map(row => String(row.id))
      let receipt: { invoiceId?: unknown; existing?: unknown } | null
      try {
        const { data, error } = await supabaseService.rpc('gridex_prepare_test_price_series_by_underlays_v1', {
          p_company_id: input.companyId, p_actor_user_id: input.actorUserId,
          p_billing_month: input.billingMonth, p_underlay_ids: members,
        })
        if (error) throw error
        receipt = data as typeof receipt
      } catch (error) {
        if (automated && isSharedBillingFailure(error)) throw error
        await review(candidates[0], 'Prisperioderna kunde inte beredas.')
        errors.push({ billingUnderlayId: members[0], error: 'Testfakturans prisperioder behöver granskas före beredning.' })
        continue
      }
      if (automated) requireInvoiceReceipt(receipt, 'invoiceId')
      if (!text(receipt?.invoiceId) || typeof receipt?.existing !== 'boolean') {
        errors.push({ billingUnderlayId: members[0], error: 'Testfakturans prisperioder behöver granskas före beredning.' })
        continue
      }
      const { captureTestPriceSeriesBillingConfiguration } = await import('@/lib/billing/invoiceReadiness')
      const configurationCaptured = await captureTestPriceSeriesBillingConfiguration({
        companyId: input.companyId, billingMonth: input.billingMonth, underlayIds: members,
      }).catch(error => {
        if (automated && isSharedBillingFailure(error)) throw error
        return null
      })
      if (configurationCaptured) {
        for (const id of members) invoiceReviewHolds.delete(id)
      } else {
        await review(candidates[0], 'Kontrollera prisperiodernas betalvillkor.')
        errors.push({ billingUnderlayId: members[0], error: configurationCaptured === null
          ? 'Testfakturans betalvillkor kunde inte sparas just nu.'
          : 'Testfakturans bekräftade betalvillkor behöver granskas.' })
      }
      if (receipt.existing) alreadyPrepared += members.length
      else {
        created += 1
        preparedSeriesSources += members.length
      }
    }
  }
  const jobs = ready.filter(underlay => !groupUnderlayIds.has(String(underlay.id))).map((underlay) => async () => {
    const underlayId = text(underlay.id) ?? 'unknown'
    try {
      const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
      const contract = contractId ? contracts.get(contractId) : null
      if (!contract) throw new DraftReviewError('Exakt kundavtal saknas eller ligger utanför tenant.')
      const outcome = await createDraft({
        automated,
        companyId: input.companyId,
        billingMonth: input.billingMonth,
        environment: input.environment ?? 'test',
        provider: input.provider ?? 'capway_aptic',
        actorUserId: input.actorUserId ?? null,
        underlay,
        contract,
        freezeMonth,
      })
      if (outcome === 'existing') alreadyPrepared += 1
      else if (outcome === 'price-timeline-review') invoiceReviewHolds.add(underlayId)
      else created += 1
    } catch (error) {
      if (automated && (error instanceof UnconfirmedInvoiceWrite || isSharedBillingFailure(error))) throw error
      failed += 1
      await review(underlay, error instanceof LockedInvoiceFeeError || error instanceof InvoiceReadinessBlockedError ? error.message : 'Fakturautkastet kunde inte skapas.')
      errors.push({ billingUnderlayId: underlayId, error: preparationMessage(error, 'Fakturautkastet kunde inte skapas.') })
    }
  })
  // A lost write acknowledgement ends the automatic run before the next
  // customer starts. No pending write may outlive the monthly lease.
  if (automated) {
    for (const job of jobs) await job()
  } else {
    for (let offset = 0; offset < jobs.length; offset += 10) {
      // Each draft can read the site and meter in parallel.
      await mapWithConcurrency(jobs.slice(offset, offset + 10), 3, (run) => run())
    }
  }
  const blocked = underlays.filter(row => row.status !== 'validated' || row.readiness_status !== 'ready' ||
    invoiceReviewHolds.has(String(row.id))).length
  return {
    billingMonth: input.billingMonth,
    scope: {
      customerId: customerScope,
      billingUnderlayId: underlayScope,
    },
    underlays: underlays.length,
    alreadyPrepared,
    candidates: ready.length + preparedSeriesSources,
    created,
    blocked,
    ...(timelineReviewsWithoutUnderlays.size ? { timelineReviewsWithoutUnderlays: timelineReviewsWithoutUnderlays.size } : {}),
    failed,
    errors,
    ...(groupErrorCodes.size ? { groupErrorCodes: [...groupErrorCodes] } : {}),
  }
}
