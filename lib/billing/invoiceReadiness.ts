import { priceNumber } from '@/lib/pricing/priceNumber'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { underlayIntervalPeriod } from '@/lib/billing/underlayIntervals'
import { isReplacedUnderlay } from '@/lib/billing/underlayPeriodOverlap'
import { parseBillingMonth, stockholmMonthBounds } from '@/lib/time/stockholm'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { isCanonicalUtiltsDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal'
import { evaluateMeteringResolutionRequirement } from '@/lib/metering/contractMeteringResolution'
import {
  companyAllowsEstimatedMeteringValues,
  evaluateMeteringCompletenessForMonth,
} from '@/lib/metering/validation'
import {
  evaluateBillingReadinessCore,
  type BillingReadinessContract,
  type BillingReadinessCustomer,
} from '@/lib/billing/billingReadiness'
import { loadAgreedPaymentDays, paymentTermsDeviation } from '@/lib/billing/agreedPaymentTerms'
import { resolveBillingTermsAndProfile } from '@/lib/billing/billingSettingsModel'

export type InvoiceReadinessStatus = 'ready' | 'blocked'
export type BillingPeriodLockStatus = 'open' | 'locked' | 'exported' | 'closed' | 'reopened'

export type InvoiceReadinessIssue = {
  code: string
  message: string
  severity: 'blocked' | 'warning'
}

type BillingPeriodLockRow = {
  id?: string
  company_id?: string | null
  billing_year?: number | null
  billing_month?: number | string | null
  status?: string | null
  locked_at?: string | null
  lock_reason?: string | null
  reason?: string | null
  metadata?: Record<string, unknown> | null
}

type JsonRecord = Record<string, unknown>

function object(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {}
}

function readPath(source: JsonRecord, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => object(value)[key], source)
}

function firstText(sources: JsonRecord[], paths: string[]): string | null {
  for (const source of sources) {
    for (const path of paths) {
      const value = readPath(source, path)
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  }
  return null
}

const SWEDISH_PRICE_AREAS = new Set(['SE1', 'SE2', 'SE3', 'SE4'])

function normalizePriceArea(value: unknown): string | null {
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return SWEDISH_PRICE_AREAS.has(normalized) ? normalized : null
}

export function resolveCanonicalBillingPriceArea(input: {
  underlayPriceArea?: unknown
  contract?: JsonRecord | null
  snapshot?: JsonRecord | null
  meter?: JsonRecord | null
  site?: JsonRecord | null
}): { priceArea: string | null; source: string | null; conflicts: string[] } {
  const contract = input.contract ?? {}
  const explicitSnapshot = input.snapshot ?? {}
  const explicitSnapshotJson = object(explicitSnapshot.snapshot_json)
  const legacyContractSnapshot = object(contract.price_snapshot)
  const legacyContractSnapshotJson = object(legacyContractSnapshot.snapshot_json)
  const contractMetadata = object(contract.metadata)
  const snapshotArea = normalizePriceArea(
    explicitSnapshotJson.price_area ??
    explicitSnapshot.price_area ??
    legacyContractSnapshotJson.price_area ??
    legacyContractSnapshot.price_area,
  )
  const contractArea = normalizePriceArea(
    contract.price_area_used ?? contractMetadata.selected_price_area,
  )
  const lockedContractArea = snapshotArea ?? contractArea
  const underlayArea = normalizePriceArea(input.underlayPriceArea)
  const meterArea = normalizePriceArea(input.meter?.price_area_code ?? input.meter?.bidding_zone_code)
  const siteArea = normalizePriceArea(input.site?.price_area_code)
  const priceArea = lockedContractArea ?? underlayArea
  const source = snapshotArea
    ? 'contract_price_snapshot'
    : contractArea
      ? 'customer_contract.price_area_used'
      : underlayArea
        ? 'billing_underlay'
        : null
  const conflicts: string[] = []
  if (snapshotArea && contractArea && contractArea !== snapshotArea) {
    conflicts.push(`customer_contract:${contractArea}`)
  }
  if (lockedContractArea && underlayArea && underlayArea !== lockedContractArea) {
    conflicts.push(`billing_underlay:${underlayArea}`)
  }
  if (priceArea && meterArea && meterArea !== priceArea) conflicts.push(`metering_point:${meterArea}`)
  if (priceArea && siteArea && siteArea !== priceArea) conflicts.push(`customer_site:${siteArea}`)
  return { priceArea, source, conflicts: [...new Set(conflicts)] }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as JsonRecord)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

function sha256(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex')
}

function isMissingRelationError(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(
    maybe &&
      (maybe.code === '42P01' ||
        maybe.code === '42703' ||
        maybe.code === '42883' ||
        maybe.code === 'PGRST202' ||
        maybe.code === 'PGRST204' ||
        maybe.code === 'PGRST205' ||
        /does not exist|schema cache|relation .* does not exist|column .* does not exist/i.test(maybe.message ?? ''))
  )
}

function normalizeBillingMonth(value: string): string {
  return parseBillingMonth(value.trim()).value
}

function monthParts(billingMonth: string): { billingMonth: string; year: number; month: number } {
  const normalized = normalizeBillingMonth(billingMonth)
  const [year, month] = normalized.split('-').map(Number)
  return { billingMonth: normalized, year, month }
}

/** `end` is the first day of the next month, as on the underlays. */
function billingMonthBounds(value: string): { start: string; end: string } {
  const { billingMonth, year, month } = monthParts(value)
  const end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  return { start: `${billingMonth}-01`, end }
}

function isBlockingPeriodStatus(status: unknown): boolean {
  return ['locked', 'exported', 'closed'].includes(String(status ?? '').trim().toLowerCase())
}

async function getLegacyPricePeriodLock(input: { companyId: string; billingMonth: string; scope?: string | null }) {
  const lockScopes = input.scope ? [input.scope] : ['invoice_export', 'billing_period']
  const { data, error } = await supabaseService
    .from('price_period_locks')
    .select('id,billing_month,lock_scope,status,locked_at,reason')
    .eq('company_id', input.companyId)
    .eq('billing_month', input.billingMonth)
    .in('lock_scope', lockScopes)
    .eq('status', 'locked')
    .limit(1)

  if (error) {
    if (isMissingRelationError(error)) return null
    throw error
  }

  const row = (data ?? [])[0] as Record<string, unknown> | undefined
  return row ?? null
}

export async function getBillingPeriodLock(input: {
  companyId: string
  billingMonth: string
}): Promise<BillingPeriodLockRow | null> {
  const { billingMonth, year, month } = monthParts(input.billingMonth)

  const { data, error } = await supabaseService
    .from('billing_period_locks')
    .select('*')
    .eq('company_id', input.companyId)
    .eq('billing_year', year)
    .eq('billing_month', month)
    .limit(1)
    .maybeSingle()

  if (error) {
    if (!isMissingRelationError(error)) throw error
    const legacy = await getLegacyPricePeriodLock({ companyId: input.companyId, billingMonth })
    return legacy ? { ...legacy, billing_month: billingMonth, status: 'locked' } as BillingPeriodLockRow : null
  }

  return (data as BillingPeriodLockRow | null) ?? null
}

export async function assertBillingPeriodOpen(input: { companyId: string; billingMonth: string; scope?: string }) {
  const { billingMonth } = monthParts(input.billingMonth)
  const lock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth })
  if (lock && isBlockingPeriodStatus(lock.status)) {
    throw new Error(`Fakturaperioden ${billingMonth} är ${lock.status}. Skapa kredit/omräkning eller lås upp perioden innan du ändrar underlag.`)
  }

  // Compatibility with older price_period_locks used by early pricing batches.
  const legacy = await getLegacyPricePeriodLock({ companyId: input.companyId, billingMonth, scope: input.scope })
  if (legacy) {
    throw new Error(`Fakturaperioden ${billingMonth} är låst för ${legacy.lock_scope ?? 'fakturering'}. Skapa kredit/omräkning i stället för att ändra perioden.`)
  }
}

export async function lockBillingPeriod(input: {
  companyId: string
  billingMonth: string
  status?: Exclude<BillingPeriodLockStatus, 'open' | 'reopened'>
  actorUserId?: string | null
  reason?: string | null
  metadata?: Record<string, unknown>
}) {
  const { billingMonth } = monthParts(input.billingMonth)
  // Billing lock and price lock are written together; neither can drift from the other.
  const { data, error } = await supabaseService.rpc('gridex_set_billing_period_lock_v1', {
    p_company_id: input.companyId,
    p_billing_month: billingMonth,
    p_locked: true,
    p_status: input.status ?? 'locked',
    p_actor_user_id: input.actorUserId ?? null,
    p_reason: input.reason ?? null,
    p_metadata: input.metadata ?? {},
  })
  if (error) throw error
  return (data as { lock?: unknown } | null)?.lock ?? null
}

export async function unlockBillingPeriod(input: {
  companyId: string
  billingMonth: string
  actorUserId?: string | null
  reason?: string | null
}) {
  const { billingMonth } = monthParts(input.billingMonth)
  // Reopening also unlocks the price lock and the month's pricing runs, atomically.
  const { data, error } = await supabaseService.rpc('gridex_set_billing_period_lock_v1', {
    p_company_id: input.companyId,
    p_billing_month: billingMonth,
    p_locked: false,
    p_status: null,
    p_actor_user_id: input.actorUserId ?? null,
    p_reason: input.reason ?? null,
    p_metadata: {},
  })
  if (error) throw error
  return (data as { lock?: unknown } | null)?.lock ?? null
}

export async function lockBillingPeriodForInvoiceExport(input: {
  companyId: string
  billingMonth: string
  actorUserId?: string | null
  exportRunId?: string | null
  reason?: string | null
}) {
  return lockBillingPeriod({
    companyId: input.companyId,
    billingMonth: input.billingMonth,
    status: 'exported',
    actorUserId: input.actorUserId,
    reason: input.reason ?? 'Fakturaperiod låst efter export till fakturapartner.',
    metadata: {
      export_run_id: input.exportRunId ?? null,
      locked_by_flow: 'invoice_export',
    },
  })
}

type InvoiceReadinessScope = { companyId: string; billingMonth: string }

type MonthInvoiceReadiness = {
  billingMonth: string
  status: InvoiceReadinessStatus
  underlayCount: number
  readyUnderlayCount: number
  readyUnderlayIds: string[]
  pricedUnderlayCount: number
  totalKwh: string
  meteringCompleteness: Awaited<ReturnType<typeof evaluateMeteringCompletenessForMonth>> | null
  issues: InvoiceReadinessIssue[]
}

export function evaluateBillingMonthInvoiceReadiness(input: InvoiceReadinessScope) {
  return evaluateInvoiceReadiness(input)
}

/** Only called after the native TEST-series owner accepted the complete cohort. */
export function captureTestPriceSeriesBillingConfiguration(input: InvoiceReadinessScope & { underlayIds: readonly string[] }) {
  const ids = [...new Set(input.underlayIds)]
  if (ids.length !== input.underlayIds.length || ids.length < 2 || ids.length > 32) return Promise.resolve(false)
  return evaluateInvoiceReadiness(input, ids)
}

function hasFrozenTestSeriesConfiguration(row: JsonRecord, companyId: string) {
  const configuration = object(row.billing_configuration_snapshot)
  return configuration.schema === 'billing_configuration_v1' &&
    configuration.company_id === companyId &&
    configuration.customer_id === row.customer_id && configuration.contract_id === row.contract_id &&
    readPath(configuration, 'provider.provider') === 'file_export' &&
    readPath(configuration, 'provider.environment') === 'test' &&
    readPath(configuration, 'payment_terms.defaulted') === false &&
    /^[0-9]{1,9}$/.test(String(readPath(configuration, 'payment_terms.dueDays'))) &&
    typeof row.billing_configuration_snapshot_sha256 === 'string' &&
    row.billing_configuration_snapshot_sha256 === sha256(configuration) &&
    typeof row.billing_configuration_snapshotted_at === 'string'
}

/** Writes the underlay's first billing configuration snapshot (immutable afterwards). */
export async function freezeUnderlayBillingConfiguration(input: {
  companyId: string
  underlayId: string
  snapshot: Record<string, unknown>
  hash: string
}): Promise<'frozen' | 'changed'> {
  const snapshottedAt = new Date().toISOString()
  const snapshotUpdate = await supabaseService
    .from('billing_underlays')
    .update({
      billing_configuration_snapshot: input.snapshot,
      billing_configuration_snapshot_sha256: input.hash,
      billing_configuration_snapshotted_at: snapshottedAt,
      updated_at: snapshottedAt,
    })
    .eq('company_id', input.companyId)
    .eq('id', input.underlayId)
    .is('billing_configuration_snapshot_sha256', null)
    .select('id')
  if (snapshotUpdate.error) throw snapshotUpdate.error
  if ((snapshotUpdate.data ?? []).length === 1) return 'frozen'
  // Lost the conditional UPDATE: another preparation committed a snapshot first (BILLNEG01.01). The identical
  // configuration is the same immutable freeze, so this run continues on it; any other stored configuration
  // is the existing "changed after snapshot" refusal. Nothing is overwritten either way.
  const stored = await (tenantDb(input.companyId)
    .from('billing_underlays')
    .select('id,billing_configuration_snapshot_sha256') as ReturnType<ReturnType<typeof supabaseService.from>['select']>)
    .eq('id', input.underlayId)
  if (stored.error) throw stored.error
  const rows = (stored.data ?? []) as Array<{ billing_configuration_snapshot_sha256?: unknown }>
  const storedHash = rows.length === 1 ? rows[0].billing_configuration_snapshot_sha256 : null
  if (typeof storedHash !== 'string' || !storedHash) {
    throw new Error(`Faktureringskonfigurationen för underlag ${input.underlayId} kunde inte låsas atomiskt.`)
  }
  return storedHash === input.hash ? 'frozen' : 'changed'
}

function evaluateInvoiceReadiness(input: InvoiceReadinessScope): Promise<MonthInvoiceReadiness>
function evaluateInvoiceReadiness(input: InvoiceReadinessScope, captureIds: string[]): Promise<boolean>
async function evaluateInvoiceReadiness(input: InvoiceReadinessScope, captureIds?: string[]) {
  const { billingMonth, year, month } = monthParts(input.billingMonth)
  const issues: InvoiceReadinessIssue[] = []
  // The monthly report is an aggregate. Never persist another customer's
  // correction, metering point or readiness decision on an individual row.
  const rowIssues = new Map<string, InvoiceReadinessIssue[]>()
  function recordIssue(ids: string[], issue: InvoiceReadinessIssue) {
    issues.push(issue)
    for (const id of ids) {
      const own = rowIssues.get(id)
      if (own) own.push(issue)
      else rowIssues.set(id, [issue])
    }
  }
  const blockedUnderlayIds = new Set<string>()
  const terminatedSupplyByUnderlay = new Map<string, { contractId: string; supplyPeriodId: string }>()
  const endingSupplyByUnderlay = new Map<string, { contractId: string; supplyPeriodId: string }>()
  const plannedMoveOutByUnderlay = new Map<string, { contractId: string; supplyPeriodId: string }>()

  const periodLock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth })
  const periodIssue: InvoiceReadinessIssue | null = periodLock && isBlockingPeriodStatus(periodLock.status)
    ? { code: 'period_locked', message: `Fakturaperioden är ${periodLock.status}.`, severity: 'blocked' }
    : null
  if (periodIssue) issues.push(periodIssue)

  await assertPlatformSchemaReady()
  const underlays: Record<string, unknown>[] = []
  const pageSize = 1_000
  for (let from = 0; ; from += pageSize) {
    const query = supabaseService.from('billing_underlays')
      .select('id,status,readiness_status,total_kwh,energy_direction,customer_id,contract_id,supply_period_id,pricing_snapshot_id,contract_price_snapshot_id,price_area,calculated_total_sek_inc_vat,metering_point_id,missing_values_count,billing_period_start,billing_period_end,billing_configuration_snapshot,billing_configuration_snapshot_sha256,billing_configuration_snapshotted_at,invoice_readiness_status,invoice_export_locked_at,billing_block_reason,payload')
      .eq('company_id', input.companyId)
      .eq('underlay_year', year)
      .eq('underlay_month', month)
    if (captureIds) query.in('id', captureIds)
    const underlayResult = await query.order('id', { ascending: true }).range(from, from + pageSize - 1)
    if (underlayResult.error) throw underlayResult.error
    const page = (underlayResult.data ?? []) as Record<string, unknown>[]
    underlays.push(...page.filter((row) => !isReplacedUnderlay(row)))
    if (page.length < pageSize) break
  }

  if (captureIds) {
    const returnedIds = new Set(underlays.map(row => String(row.id)))
    if (underlays.length !== captureIds.length || !captureIds.every(id => returnedIds.has(id))) return false
    if (underlays.every(row => hasFrozenTestSeriesConfiguration(row, input.companyId))) {
      return new Set(underlays.map(row => readPath(object(row.billing_configuration_snapshot), 'payment_terms.dueDays'))).size === 1
    }
    if (issues.some(issue => issue.severity === 'blocked') || underlays.some(row =>
      row.status !== 'validated' || row.readiness_status !== 'ready' ||
      row.billing_block_reason !== 'price_timeline_invoice_review_required' ||
      row.invoice_export_locked_at || ['invoiced', 'exported'].includes(String(row.invoice_readiness_status)))) return false
  }

  for (let offset = 0; offset < underlays.length; offset += pageSize) {
    const page = underlays.slice(offset, offset + pageSize)
    const { data, error } = await supabaseService.rpc('gridex_read_billing_underlay_source_basis_v1', { p_company_id: input.companyId, p_underlay_ids: page.map(row => String(row.id)) })
    if (error) throw error
    if (!Array.isArray(data) || data.length !== page.length) throw new Error('invoice_underlay_source_basis_missing')
    const bases = new Map((data as JsonRecord[]).map(basis => [String(basis.id), basis]))
    for (const row of page) {
      const basis = bases.get(String(row.id))
      if (!basis || (basis.totalKwh !== null && !isCanonicalUtiltsDecimal(basis.totalKwh))) throw new Error('invoice_underlay_source_basis_invalid')
      row.total_kwh = basis.totalKwh
      // The source owner emits terminatedPricingContract only when it revalidated this exact stored underlay
      // against its ordinary ended supply (ordinary_ended_pricing_v1: the underlay's own contract and
      // supply_period_id, Z05-closed market end). That qualifies exactly this contract and period as a final debit.
      const endedContract = object(basis.terminatedPricingContract)
      if (basis.qualified === true && basis.correctionRequired === false
        && typeof endedContract.id === 'string' && endedContract.id === row.contract_id
        && typeof row.supply_period_id === 'string' && row.supply_period_id) {
        terminatedSupplyByUnderlay.set(String(row.id), {
          contractId: endedContract.id, supplyPeriodId: row.supply_period_id,
        })
      }
      if (basis.qualified === true && basis.correctionRequired !== true
        && typeof basis.endingContractId === 'string' && typeof basis.endingSupplyPeriodId === 'string') {
        endingSupplyByUnderlay.set(String(row.id), {
          contractId: basis.endingContractId, supplyPeriodId: basis.endingSupplyPeriodId,
        })
      }
      if (basis.qualified === true && basis.correctionRequired === false
        && typeof basis.plannedMoveOutContractId === 'string' && basis.plannedMoveOutContractId === row.contract_id
        && typeof basis.plannedMoveOutSupplyPeriodId === 'string' && basis.plannedMoveOutSupplyPeriodId === row.supply_period_id) {
        plannedMoveOutByUnderlay.set(String(row.id), {
          contractId: basis.plannedMoveOutContractId, supplyPeriodId: basis.plannedMoveOutSupplyPeriodId,
        })
      }
      if (basis.qualified !== true || basis.correctionRequired === true) {
        blockedUnderlayIds.add(String(row.id))
        recordIssue([String(row.id)], { code: basis.correctionRequired === true ? 'billing_source_correction_required' : 'billing_source_basis_unavailable', message: `Underlag ${String(row.id)} saknar aktuellt låst källunderlag eller kräver rättelseprövning.`, severity: 'blocked' })
      }
    }
  }

  if (underlays.length === 0) {
    issues.push({ code: 'no_underlays', message: 'Inga faktureringsunderlag finns för perioden.', severity: 'blocked' })
  }

  if (periodIssue) {
    for (const row of underlays) blockedUnderlayIds.add(String(row.id))
  }

  const blockedUnderlays = underlays.filter((row) => row.status !== 'validated' || row.readiness_status !== 'ready')
  for (const row of blockedUnderlays) blockedUnderlayIds.add(String(row.id))
  if (blockedUnderlays.length > 0) {
    recordIssue(blockedUnderlays.map(row => String(row.id)), { code: 'blocked_underlays', message: `${blockedUnderlays.length} faktureringsunderlag kräver granskning.`, severity: 'blocked' })
  }

  const missingPricing = underlays.filter((row) => row.calculated_total_sek_inc_vat === null || row.calculated_total_sek_inc_vat === undefined)
  for (const row of missingPricing) blockedUnderlayIds.add(String(row.id))
  if (missingPricing.length > 0) {
    recordIssue(missingPricing.map(row => String(row.id)), { code: 'missing_pricing', message: `${missingPricing.length} underlag saknar prisberäkning.`, severity: 'blocked' })
  }

  const missingSnapshot = underlays.filter((row) => !row.contract_id || (!row.pricing_snapshot_id && !row.contract_price_snapshot_id))
  for (const row of missingSnapshot) blockedUnderlayIds.add(String(row.id))
  if (missingSnapshot.length > 0) {
    recordIssue(missingSnapshot.map(row => String(row.id)), { code: 'missing_contract_or_snapshot', message: `${missingSnapshot.length} underlag saknar avtal eller prissnapshot.`, severity: 'blocked' })
  }

  const incompleteCoverage = underlays.filter((row) => Number(row.missing_values_count ?? 0) > 0)
  for (const row of incompleteCoverage) blockedUnderlayIds.add(String(row.id))
  if (incompleteCoverage.length > 0) {
    recordIssue(incompleteCoverage.map(row => String(row.id)), { code: 'incomplete_metering_coverage', message: `${incompleteCoverage.length} underlag har mätvärdesluckor.`, severity: 'blocked' })
  }

  // Full canonical gate. Every underlay is evaluated against contract, tenant,
  // customer, site, metering point, exact supply-period overlap, price snapshot,
  // price area, meter coverage, invoice account and external blockers.
  const contractIds = [...new Set(underlays.map((row) => (typeof row.contract_id === 'string' ? row.contract_id : '')).filter(Boolean))]
  const meteringPointIds = [...new Set(underlays.map((row) => (typeof row.metering_point_id === 'string' ? row.metering_point_id : '')).filter(Boolean))]
  const bounds = billingMonthBounds(billingMonth)

  const companyResult = await supabaseService
    .from('companies')
    .select('id,name,legal_name,org_number,billing_settings,is_active,status,invoice_export_target_system,billing_provider_environment,invoice_export_enabled')
    .eq('id', input.companyId)
    .maybeSingle()
  if (companyResult.error) throw companyResult.error
  const company = companyResult.data as {
    name?: string | null
    legal_name?: string | null
    org_number?: string | null
    billing_settings?: JsonRecord | null
    is_active?: boolean | null
    status?: string | null
    invoice_export_target_system?: string | null
    billing_provider_environment?: string | null
    invoice_export_enabled?: boolean | null
  } | null

  if (captureIds && (company?.is_active !== true || company.status !== 'active' ||
    company.invoice_export_enabled !== true || company.invoice_export_target_system !== 'file_export' ||
    company.billing_provider_environment !== 'test')) return false
  const billingSettings = object(company?.billing_settings)
  // One source for provider and environment: the company's choice under Fakturapartner, which every sender uses.
  // Without a choice nothing matches; the environment is never derived from the company's market environment.
  const desiredProvider = company?.invoice_export_target_system ?? null
  const desiredEnvironment = company?.billing_provider_environment ?? null
  const providerResult = await supabaseService
    .from('billing_provider_connections')
    .select('id,provider,environment,status,settings,updated_at')
    .eq('company_id', input.companyId)
    .in('status', ['ready', 'active'])
    .order('updated_at', { ascending: false })
  if (providerResult.error) throw providerResult.error
  const matchingProviderRows = ((providerResult.data ?? []) as JsonRecord[]).filter((row) => {
    return desiredProvider !== null && row.provider === desiredProvider && desiredEnvironment !== null && row.environment === desiredEnvironment
  })
  const activeProviderRows = matchingProviderRows.filter((row) => row.status === 'active')
  const paymentProvider = activeProviderRows[0] ?? matchingProviderRows[0] ?? null
  const providerSettings = object(paymentProvider?.settings)
  // Read once per run from this company's row; the same resolution backs the OPS settings page.
  const { paymentTerms, billingProfileBase } = resolveBillingTermsAndProfile(
    [billingSettings, providerSettings],
    typeof paymentProvider?.status === 'string' ? paymentProvider.status : null,
  )
  const providerBlockers = !desiredProvider || !desiredEnvironment
    ? [{
        code: 'invoice_provider_environment_missing',
        message: 'Fakturaleverantör och miljö (test eller produktion) är inte vald för bolaget. Välj dem under Fakturering → Integrationer.',
      }]
    : matchingProviderRows.length > 1
    ? [{
        code: 'billing_provider_ambiguous',
        message: 'Flera fakturapartneranslutningar matchar tenantens provider och miljö.',
      }]
    : []

  const contractsById = new Map<string, BillingReadinessContract & { id: string; customer_id?: string | null; customer_site_id?: string | null; site_id?: string | null; price_area_used?: string | null; metadata?: Record<string, unknown> | null }>()
  if (contractIds.length > 0) {
    const contractResult = await supabaseService
      .from('customer_contracts')
      .select('id,company_id,customer_id,contract_type,status,customer_site_id,site_id,contract_price_snapshot_id,price_area_used,price_snapshot,metadata,invoice_recipient,invoice_email,invoice_reference,billing_street,billing_postal_code,billing_city,billing_address_same_as_site,vat_rate,export_blocked,export_block_reason,billing_blocker_reasons')
      .eq('company_id', input.companyId)
      .in('id', contractIds)
    if (contractResult.error) throw contractResult.error
    for (const row of (contractResult.data ?? []) as Array<BillingReadinessContract & { id: string; customer_id?: string | null; customer_site_id?: string | null; site_id?: string | null; price_area_used?: string | null; metadata?: Record<string, unknown> | null }>) {
      contractsById.set(String(row.id), row)
    }
  }

  const snapshotIds = [...new Set([
    ...underlays.map((row) => String(row.contract_price_snapshot_id ?? row.pricing_snapshot_id ?? '')).filter(Boolean),
    ...[...contractsById.values()].map((row) => String(row.contract_price_snapshot_id ?? '')).filter(Boolean),
  ])]
  const snapshotsById = new Map<string, JsonRecord>()
  if (snapshotIds.length > 0) {
    const snapshotResult = await supabaseService
      .from('contract_price_snapshots')
      .select('id,company_id,contract_id,snapshot_json,snapshot_schema_version,quote_reference,quote_hash,price_option_reference,area_price_reference')
      .eq('company_id', input.companyId)
      .in('id', snapshotIds)
    if (snapshotResult.error) throw snapshotResult.error
    for (const row of (snapshotResult.data ?? []) as JsonRecord[]) snapshotsById.set(String(row.id), row)
  }

  const customerIds = [...new Set([...contractsById.values()].map((row) => String(row.customer_id ?? '')).filter(Boolean))]
  const customersById = new Map<string, BillingReadinessCustomer>()
  if (customerIds.length > 0) {
    const customerResult = await supabaseService
      .from('customers')
      .select('id,company_id,customer_number,full_name,company_name,email,invoice_email,billing_street,billing_postal_code,billing_city')
      .eq('company_id', input.companyId)
      .in('id', customerIds)
    if (customerResult.error) throw customerResult.error
    for (const row of (customerResult.data ?? []) as BillingReadinessCustomer[]) customersById.set(String(row.id), row)
  }

  const siteIds = [...new Set([...contractsById.values()].map((row) => String(row.customer_site_id ?? row.site_id ?? '')).filter(Boolean))]
  const sitesById = new Map<string, Record<string, unknown>>()
  if (siteIds.length > 0) {
    const siteResult = await supabaseService
      .from('customer_sites')
      .select('id,company_id,customer_id,price_area_code,street,postal_code,city')
      .eq('company_id', input.companyId)
      .in('id', siteIds)
    if (siteResult.error) throw siteResult.error
    for (const row of (siteResult.data ?? []) as Record<string, unknown>[]) sitesById.set(String(row.id), row)
  }

  const metersById = new Map<string, Record<string, unknown>>()
  if (meteringPointIds.length > 0) {
    const meterResult = await supabaseService
      .from('metering_points')
      .select('id,company_id,customer_id,reading_frequency,site_id,customer_site_id,meter_point_id,metering_point_id,price_area_code,bidding_zone_code')
      .eq('company_id', input.companyId)
      .in('id', meteringPointIds)
    if (meterResult.error) throw meterResult.error
    for (const row of (meterResult.data ?? []) as Record<string, unknown>[]) metersById.set(String(row.id), row)
  }

  const supplyPeriodsByMeter = new Map<string, Record<string, unknown>[]>()
  if (meteringPointIds.length > 0) {
    // A rebill or reconciliation is stored in the month it is made but bills an earlier one: read the deliveries of the periods billed.
    const periodDays = (key: string) => underlays.map(row => row[key]).filter((day): day is string => typeof day === 'string' && day.length >= 10).map(day => day.slice(0, 10))
    const suppliedFrom = [bounds.start, ...periodDays('billing_period_start')].sort()[0]
    const suppliedUntil = [bounds.end, ...periodDays('billing_period_end')].sort().at(-1)!
    const supplyResult = await supabaseService
      .from('customer_supply_periods')
      .select('id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,start_date,end_date,actual_start_date,actual_end_date')
      .eq('company_id', input.companyId)
      .in('metering_point_id', meteringPointIds)
      .lte('start_date', suppliedUntil)
      .or(`end_date.is.null,end_date.gte.${suppliedFrom}`)
    if (supplyResult.error) throw supplyResult.error
    for (const row of (supplyResult.data ?? []) as Record<string, unknown>[]) {
      const key = String(row.metering_point_id ?? '')
      if (!key) continue
      supplyPeriodsByMeter.set(key, [...(supplyPeriodsByMeter.get(key) ?? []), row])
    }
  }

  if (captureIds && (paymentTerms.dueDays === null || !/^[0-9]{1,9}$/.test(String(paymentTerms.dueDays)))) return false
  const agreedPaymentDays = contractIds.length ? await loadAgreedPaymentDays(input.companyId, contractIds) : new Map<string, number>()
  const resolutionByUnderlay = new Map<string, ReturnType<typeof evaluateMeteringResolutionRequirement>>()
  const pendingFreezes: Array<{ underlayId: string; hash: string; snapshot: JsonRecord }> = []
  const candidateConfigurations: Array<{ hash: string; snapshot: JsonRecord }> = []
  for (const underlay of underlays) {
    const underlayId = String(underlay.id ?? 'okänt')
    const contractId = typeof underlay.contract_id === 'string' ? underlay.contract_id : ''
    const meterId = typeof underlay.metering_point_id === 'string' ? underlay.metering_point_id : ''
    const contract = contractsById.get(contractId) ?? null
    const customerId = String(underlay.customer_id ?? '')
    const customer = customerId ? customersById.get(customerId) ?? null : null
    const siteId = String(contract?.customer_site_id ?? contract?.site_id ?? '')
    const site = siteId ? sitesById.get(siteId) ?? null : null
    const currentMeter = meterId ? metersById.get(meterId) ?? null : null
    // The point may have a new customer since: for this invoice it is the period customer's own.
    const formerOwn = Boolean(currentMeter && customerId && String(currentMeter.customer_id ?? '') !== customerId
      && (supplyPeriodsByMeter.get(meterId) ?? []).some((period) => period.company_id === input.companyId && period.customer_id === customerId))
    const meter = currentMeter && formerOwn
      ? { ...currentMeter, customer_id: customerId, customer_site_id: siteId || null, site_id: siteId || null }
      : currentMeter
    const meterPointIdentity = String(meter?.meter_point_id ?? meter?.metering_point_id ?? '') || null
    const snapshotId = String(
      underlay.contract_price_snapshot_id ??
      underlay.pricing_snapshot_id ??
      contract?.contract_price_snapshot_id ??
      '',
    )
    const snapshot = snapshotId ? snapshotsById.get(snapshotId) ?? null : null
    if (meterId && contract && customerId && contract.customer_id === customerId) {
      const locked = snapshot?.contract_id === contract.id ? object(snapshot.snapshot_json) : {}
      const lockedInterval = firstText([locked], ['interval_resolution', 'pricing.interval_resolution'])
      resolutionByUnderlay.set(underlayId, evaluateMeteringResolutionRequirement({
        meteringPointId: meterId,
        readingFrequency: typeof meter?.reading_frequency === 'string' ? meter.reading_frequency : null,
        contract: {
          id: contract.id,
          contract_type: firstText([locked, contract], ['contract_type']),
          price_snapshot: lockedInterval || locked.contract_type ? locked : contract.price_snapshot,
        },
      }))
    }
    const canonicalArea = resolveCanonicalBillingPriceArea({
      underlayPriceArea: underlay.price_area,
      contract: contract as JsonRecord | null,
      snapshot,
      meter,
      site,
    })
    const priceArea = canonicalArea.priceArea
    // AVT-017: stopped before the terms are frozen, so a corrected setting reaches the invoice.
    const termsDeviation = paymentTermsDeviation(agreedPaymentDays.get(contractId), paymentTerms.dueDays)
    const termsBlockers = termsDeviation
      ? [{ code: 'payment_terms_differ_from_contract', message: termsDeviation }]
      : []
    const snapshotBlockers = [
      ...(snapshotId && !snapshot
        ? [{ code: 'contract_price_snapshot_missing', message: `Avtalets prissnapshot ${snapshotId} kunde inte läsas.` }]
        : []),
      ...(snapshot && String(snapshot.contract_id ?? '') !== contractId
        ? [{ code: 'contract_price_snapshot_contract_mismatch', message: 'Faktureringsunderlagets prissnapshot tillhör inte kundavtalet.' }]
        : []),
    ]
    const areaBlockers = canonicalArea.conflicts.length > 0
      ? [{
          code: 'price_area_snapshot_mismatch',
          message: `Faktureringsunderlagets operativa områdesdata motsäger avtalets låsta prisområde ${priceArea ?? 'okänt'} (${canonicalArea.conflicts.join(', ')}).`,
        }]
      : []
    const readiness = evaluateBillingReadinessCore({
      companyId: input.companyId,
      customerId,
      customer,
      contract,
      issuer: { legalName: company?.legal_name ?? company?.name ?? null, orgNumber: company?.org_number ?? null },
      site: site ? { id: String(site.id), company_id: String(site.company_id ?? ''), customer_id: String(site.customer_id ?? '') } : null,
      meteringPoint: meter ? {
        id: String(meter.id),
        company_id: String(meter.company_id ?? ''),
        customer_id: String(meter.customer_id ?? ''),
        site_id: String(meter.customer_site_id ?? meter.site_id ?? ''),
        meter_point_id: meterPointIdentity,
      } : null,
      supplyPeriods: (supplyPeriodsByMeter.get(meterId) ?? []) as Array<{
        id?: string | null
        company_id?: string | null
        customer_id?: string | null
        contract_id?: string | null
        customer_contract_id?: string | null
        metering_point_id?: string | null
        status?: string | null
        start_date?: string | null
        end_date?: string | null
        actual_start_date?: string | null
        actual_end_date?: string | null
      }>,
      qualifiedTerminatedSupply: terminatedSupplyByUnderlay.get(underlayId),
      qualifiedEndingSupply: endingSupplyByUnderlay.get(underlayId),
      qualifiedPlannedMoveOutSupply: plannedMoveOutByUnderlay.get(underlayId),
      billingPeriod: {
        start: typeof underlay.billing_period_start === 'string' ? underlay.billing_period_start : bounds.start,
        end: typeof underlay.billing_period_end === 'string' ? underlay.billing_period_end : bounds.end,
      },
      priceArea,
      meterValues: {
        present: underlay.total_kwh !== null && underlay.total_kwh !== undefined,
        missingCount: Number(underlay.missing_values_count ?? 0),
        estimatedOnly: false,
        estimationAllowed: false,
      },
      paymentTerms,
      paymentProvider: paymentProvider ? {
        connectionId: typeof paymentProvider.id === 'string' ? paymentProvider.id : null,
        provider: typeof paymentProvider.provider === 'string' ? paymentProvider.provider : null,
        environment: typeof paymentProvider.environment === 'string' ? paymentProvider.environment : null,
        status: typeof paymentProvider.status === 'string' ? paymentProvider.status : null,
      } : null,
      billingProfile: {
        ...billingProfileBase,
        siteAddress: site ? {
          street: typeof site.street === 'string' ? site.street : null,
          postalCode: typeof site.postal_code === 'string' ? site.postal_code : null,
          city: typeof site.city === 'string' ? site.city : null,
        } : null,
      },
      externalBlockers: [...providerBlockers, ...termsBlockers, ...snapshotBlockers, ...areaBlockers],
    })
    for (const blocker of readiness.blockers) {
      blockedUnderlayIds.add(underlayId)
      recordIssue([underlayId], { code: blocker.code, message: `${blocker.message} (underlag ${underlayId})`, severity: 'blocked' })
    }
    for (const warning of readiness.warnings) {
      recordIssue([underlayId], { code: warning.code, message: `${warning.message} (underlag ${underlayId})`, severity: 'warning' })
    }

    const billingConfigurationSnapshot = {
      schema: 'billing_configuration_v1',
      company_id: input.companyId,
      customer_id: customerId || null,
      contract_id: contractId || null,
      payment_terms: paymentTerms,
      invoice_profile: billingProfileBase,
      provider: paymentProvider ? {
        connection_id: paymentProvider.id ?? null,
        provider: paymentProvider.provider ?? null,
        environment: paymentProvider.environment ?? null,
        status: paymentProvider.status ?? null,
      } : null,
      invoice_recipient: readiness.evidence.invoice_recipient ?? null,
      invoice_email: readiness.evidence.invoice_email ?? null,
      has_postal_invoice_address: readiness.evidence.has_postal_invoice_address ?? false,
      vat_rate: readiness.evidence.vat_rate ?? null,
      price_area: priceArea,
      price_area_source: canonicalArea.source,
      price_area_conflicts: canonicalArea.conflicts,
    }
    const configurationHash = sha256(billingConfigurationSnapshot)
    const storedHash = typeof underlay.billing_configuration_snapshot_sha256 === 'string'
      ? underlay.billing_configuration_snapshot_sha256
      : null
    if (captureIds) {
      if (readiness.billable && !blockedUnderlayIds.has(underlayId) &&
        (storedHash === null || hasFrozenTestSeriesConfiguration(underlay, input.companyId) && storedHash === configurationHash)) {
        candidateConfigurations.push({ hash: configurationHash, snapshot: billingConfigurationSnapshot })
      }
    } else if (storedHash && storedHash !== configurationHash) {
      blockedUnderlayIds.add(underlayId)
      recordIssue([underlayId], {
        code: 'billing_configuration_changed_after_snapshot',
        message: `Faktureringskonfigurationen har ändrats efter att underlag ${underlayId} låstes. Skapa en ny revision.`,
        severity: 'blocked',
      })
    } else if (!storedHash && readiness.billable && !blockedUnderlayIds.has(underlayId)) {
      pendingFreezes.push({ underlayId, snapshot: billingConfigurationSnapshot, hash: configurationHash })
    }
  }

  if (captureIds) {
    const first = candidateConfigurations[0]
    if (!first || candidateConfigurations.length !== captureIds.length ||
        candidateConfigurations.some(item => item.hash !== first.hash)) return false
    const unfrozen = underlays.filter(row => !row.billing_configuration_snapshot_sha256).map(row => String(row.id))
    if (!unfrozen.length) return true
    const now = new Date().toISOString()
    const update = await supabaseService.from('billing_underlays').update({
      billing_configuration_snapshot: first.snapshot,
      billing_configuration_snapshot_sha256: first.hash,
      billing_configuration_snapshotted_at: now,
      updated_at: now,
    }).eq('company_id', input.companyId).in('id', unfrozen)
      .eq('status', 'validated').eq('readiness_status', 'ready')
      .eq('billing_block_reason', 'price_timeline_invoice_review_required')
      .is('invoice_export_locked_at', null).is('billing_configuration_snapshot_sha256', null).select('id')
    if (update.error) throw update.error
    return (update.data ?? []).length === unfrozen.length
  }

  // Metering completeness gate: final invoicing requires complete,
  // non-overlapping and (unless the tenant explicitly allows it) non-estimated
  // metering coverage for every billed metering point in the period.
  let meteringCompleteness: Awaited<ReturnType<typeof evaluateMeteringCompletenessForMonth>> | null = null
  // Preliminary (estimated) periods and their reconciliations are billed on
  // purpose without complete final values; only regular periods are gated.
  const isEstimateFlow = (row: Record<string, unknown>) => {
    const payload = row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {}
    return Boolean(payload.estimate) || Boolean(payload.reconciliation_of)
  }
  // The final debit may belong to a terminated contract. Never substitute
  // a successor customer's current contract at the same metering point.
  const monthWindow = stockholmMonthBounds(billingMonth)
  const meteringPoints = underlays
    .filter((row) => !isEstimateFlow(row))
    .map((row) => {
      const meteringPointId = String(row.metering_point_id ?? '')
      const requirement = resolutionByUnderlay.get(String(row.id))
      return {
        meteringPointId,
        requiredResolution: requirement?.contractResolution ?? null,
        meterCannotDeliver: requirement?.meterCannotDeliver ?? false,
        expectedKwh: priceNumber(row.total_kwh),
        billingScope: {
          underlayId: String(row.id),
          customerId: String(row.customer_id ?? ''),
          supplyPeriodId: String(row.supply_period_id ?? ''),
          direction: String(row.energy_direction ?? ''),
        },
        expectedPeriod: underlayIntervalPeriod(row, monthWindow),
      }
    })
    .filter((entry) => entry.meteringPointId)
  if (meteringPoints.length > 0) {
    meteringCompleteness = await evaluateMeteringCompletenessForMonth({
      companyId: input.companyId,
      billingMonth,
      meteringPoints,
      allowEstimatedValues: await companyAllowsEstimatedMeteringValues(input.companyId),
    })
    for (const issue of meteringCompleteness.issues) {
      const affected: string[] = []
      for (const underlay of underlays) {
        if (isEstimateFlow(underlay) || (issue.underlayId && issue.underlayId !== underlay.id)) continue
        if (issue.meteringPointId && issue.meteringPointId !== underlay.metering_point_id) continue
        const id = String(underlay.id)
        affected.push(id)
        if (issue.severity === 'blocked') blockedUnderlayIds.add(id)
      }
      recordIssue(affected, {
        code: issue.code,
        message: issue.meteringPointId ? `${issue.message} (mätpunkt ${issue.meteringPointId})` : issue.message,
        severity: issue.severity,
      })
    }
  }

  // The first freeze is immutable. Wait for the final meter coverage decision.
  for (const candidate of pendingFreezes) {
    const { underlayId } = candidate
    if (blockedUnderlayIds.has(underlayId)) continue
    const frozen = await freezeUnderlayBillingConfiguration({ companyId: input.companyId, ...candidate })
    if (frozen === 'changed') {
      blockedUnderlayIds.add(underlayId)
      recordIssue([underlayId], {
        code: 'billing_configuration_changed_after_snapshot',
        message: `Faktureringskonfigurationen har ändrats efter att underlag ${underlayId} låstes. Skapa en ny revision.`,
        severity: 'blocked',
      })
    }
  }

  const totalKwh = sumUtiltsDecimals(underlays.flatMap(row => isCanonicalUtiltsDecimal(row.total_kwh) ? [row.total_kwh] : []))

  const readyUnderlayIds = underlays
    .filter((row) => row.status === 'validated' && row.readiness_status === 'ready' && !blockedUnderlayIds.has(String(row.id)))
    .map((row) => String(row.id))
  const status: InvoiceReadinessStatus = blockedUnderlayIds.size > 0 || underlays.length === 0 ? 'blocked' : 'ready'

  if (underlays.length > 0) {
    const ready = new Set(readyUnderlayIds)
    const groups = new Map<string, { ids: string[]; reasons: InvoiceReadinessIssue[] }>()
    for (const row of underlays) {
      const id = String(row.id)
      if (ready.has(id)) continue
      const own = rowIssues.get(id) ?? []
      const reasons = periodIssue ? [periodIssue, ...own] : own
      const key = JSON.stringify(reasons)
      const group = groups.get(key)
      if (group) group.ids.push(id)
      else groups.set(key, { ids: [id], reasons })
    }
    const updatedAt = new Date().toISOString()
    for (const { ids: blockedIds, reasons } of groups.values()) {
      const update = await supabaseService
        .from('billing_underlays')
        .update({
          invoice_readiness_status: 'blocked',
          invoice_readiness_issues: reasons,
          updated_at: updatedAt,
        })
        .eq('company_id', input.companyId)
        .in('id', blockedIds)
        .select('id')
      if (update.error) throw update.error
      if ((update.data ?? []).length !== blockedIds.length) throw new Error('Blockerade fakturaunderlags readiness kunde inte uppdateras fullständigt.')
    }

    if (readyUnderlayIds.length > 0) {
      const readyUpdate = await supabaseService
        .from('billing_underlays')
        .update({ invoice_readiness_status: 'ready_for_invoice', invoice_readiness_issues: [], updated_at: new Date().toISOString() })
        .eq('company_id', input.companyId)
        .in('id', readyUnderlayIds)
        .select('id')
      if (readyUpdate.error) throw readyUpdate.error
      if ((readyUpdate.data ?? []).length !== readyUnderlayIds.length) throw new Error('Exportklara fakturaunderlags readiness kunde inte uppdateras fullständigt.')
    }
  }

  return {
    billingMonth,
    status,
    underlayCount: underlays.length,
    readyUnderlayCount: readyUnderlayIds.length,
    readyUnderlayIds,
    pricedUnderlayCount: underlays.length - missingPricing.length,
    totalKwh,
    meteringCompleteness,
    issues,
  }
}
