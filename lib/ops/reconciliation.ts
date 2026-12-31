import { readAllRows, readByIds } from '@/lib/db/completeRead'
import { supabaseService } from '@/lib/supabase/service'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'

// Production consistency checks (spec §42). Read-only reconciliation used by
// /admin/system-health. Every check is tenant-scoped when companyId is given
// and tolerant of missing schema so it can run on partially migrated databases.

export type ReconciliationSeverity = 'critical' | 'warning' | 'info'

export type ReconciliationCheckResult = {
  key: string
  label: string
  description: string
  severity: ReconciliationSeverity
  count: number
  sampleIds: string[]
  error?: string | null
}

const SAMPLE_LIMIT = 5
// Varje avtal och post ska kontrolleras. Nås gränsen blir kontrollen ett fel, aldrig ett delresultat.
const READ_ALL = { pageSize: 1000, maxRows: 500_000 }

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value.replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function missingSchema(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(maybe && (['42P01', '42703', 'PGRST204', 'PGRST205'].includes(maybe.code ?? '') || /does not exist|schema cache/i.test(maybe.message ?? '')))
}

const ACTIVE_CONTRACT_STATUSES = ['active', 'signed']
const OPEN_SWITCH_STATUSES = ['draft', 'ready', 'queued', 'sending', 'sent', 'pending', 'in_progress', 'awaiting_response']

type CheckContext = { companyId: string | null }

async function checkContractsWithoutCustomerOrSite(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'contracts_missing_links',
    label: 'Aktiva avtal utan kund eller anläggning',
    description: 'Aktiva/signerade avtal måste vara kopplade till både kund och anläggning för att kunna faktureras och bytas.',
    severity: 'critical' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('customer_contracts')
        .select('id,customer_id,customer_site_id,site_id')
        .in('status', ACTIVE_CONTRACT_STATUSES)
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const rows = data
    const broken = rows.filter((row) => !stringValue(row.customer_id) || (!stringValue(row.customer_site_id) && !stringValue(row.site_id)))
    return [{
      ...base,
      count: broken.length,
      sampleIds: broken.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
    }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

async function checkActiveContractsMissingPriceAreaOrSnapshot(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const priceAreaBase = {
    key: 'active_contracts_missing_price_area',
    label: 'Aktiva avtal utan elområde',
    description: 'Anläggningen för ett aktivt avtal saknar SE1–SE4 elområde. Spot-/portföljprissättning kommer att blockeras.',
    severity: 'critical' as const,
  }
  const snapshotBase = {
    key: 'active_contracts_missing_price_snapshot',
    label: 'Aktiva avtal utan prissnapshot',
    description: 'Aktiva avtal utan contract_price_snapshots faller tillbaka på avtalsfält vid prisberäkning. Kontrollera att prisvillkoren är snapshotade.',
    severity: 'warning' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('customer_contracts')
        .select('id,customer_site_id,site_id')
        .in('status', ACTIVE_CONTRACT_STATUSES)
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const contracts = data

    const siteIds = Array.from(new Set(contracts
      .map((row) => stringValue(row.customer_site_id) ?? stringValue(row.site_id))
      .filter((value): value is string => Boolean(value))))

    const priceAreaBySite = new Map<string, string | null>()
    const sites = await readByIds<{ id: string; price_area_code: unknown }>(siteIds, (ids, from, to) => supabaseService
      .from('customer_sites').select('id,price_area_code').in('id', ids).order('id').range(from, to))
    for (const site of sites) priceAreaBySite.set(String(site.id), stringValue(site.price_area_code))

    const missingPriceArea = contracts.filter((row) => {
      const siteId = stringValue(row.customer_site_id) ?? stringValue(row.site_id)
      if (!siteId) return false
      return !priceAreaBySite.get(siteId)
    })

    const contractIds = contracts.map((row) => String(row.id))
    const contractsWithSnapshot = new Set<string>()
    // Ett avtal kan ha många prisversioner. Alla läses så att inget avtal pekas ut felaktigt.
    const snapshots = await readByIds<{ id: string; contract_id: unknown }>(contractIds, (ids, from, to) => supabaseService
      .from('contract_price_snapshots').select('id,contract_id').in('contract_id', ids).order('id').range(from, to), READ_ALL)
    for (const snapshot of snapshots) {
      const contractId = stringValue(snapshot.contract_id)
      if (contractId) contractsWithSnapshot.add(contractId)
    }
    const missingSnapshot = contracts.filter((row) => !contractsWithSnapshot.has(String(row.id)))

    return [
      {
        ...priceAreaBase,
        count: missingPriceArea.length,
        sampleIds: missingPriceArea.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
      },
      {
        ...snapshotBase,
        count: missingSnapshot.length,
        sampleIds: missingSnapshot.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
      },
    ]
  } catch (error) {
    const message = missingSchema(error) ? 'schema_missing' : error instanceof Error ? error.message : 'unknown'
    return [
      { ...priceAreaBase, count: 0, sampleIds: [], error: message },
      { ...snapshotBase, count: 0, sampleIds: [], error: message },
    ]
  }
}

async function checkOpenSwitchesMissingPrerequisites(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'open_switches_missing_prerequisites',
    label: 'Öppna leverantörsbyten utan mätpunkt eller nätägare',
    description: 'Ett pågående leverantörsbyte saknar mätpunkt eller nätägare på anläggningen. Bytet kan inte skickas via EDIEL.',
    severity: 'critical' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('supplier_switch_requests')
        .select('id,customer_site_id,site_id')
        .in('status', OPEN_SWITCH_STATUSES)
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const switches = data

    const siteIds = Array.from(new Set(switches
      .map((row) => stringValue(row.customer_site_id) ?? stringValue(row.site_id))
      .filter((value): value is string => Boolean(value))))

    const gridOwnerBySite = new Map<string, string | null>()
    const sitesWithMeteringPoint = new Set<string>()
    const [sites, meteringPoints] = await Promise.all([
      readByIds<{ id: string; grid_owner_id: unknown }>(siteIds, (ids, from, to) => supabaseService
        .from('customer_sites').select('id,grid_owner_id').in('id', ids).order('id').range(from, to)),
      readByIds<{ id: string; site_id: unknown }>(siteIds, (ids, from, to) => supabaseService
        .from('metering_points').select('id,site_id').in('site_id', ids).order('id').range(from, to)),
    ])
    for (const site of sites) gridOwnerBySite.set(String(site.id), stringValue(site.grid_owner_id))
    for (const point of meteringPoints) {
      const siteId = stringValue(point.site_id)
      if (siteId) sitesWithMeteringPoint.add(siteId)
    }

    const broken = switches.filter((row) => {
      const siteId = stringValue(row.customer_site_id) ?? stringValue(row.site_id)
      if (!siteId) return true
      return !gridOwnerBySite.get(siteId) || !sitesWithMeteringPoint.has(siteId)
    })

    return [{
      ...base,
      count: broken.length,
      sampleIds: broken.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
    }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

async function checkInvoiceRunTotals(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'invoice_run_totals_mismatch',
    label: 'Exportkörningar med avvikande postantal',
    description: 'Jämför totalt antal poster och antal poster med status skickad eller krediterad med exportkörningens registrerade antal.',
    severity: 'critical' as const,
  }
  try {
    let runQuery = supabaseService
      .from('invoice_export_runs')
      .select('id,company_id,total_items,sent_items')
      .order('created_at', { ascending: false })
      .limit(50)
    if (context.companyId) runQuery = runQuery.eq('company_id', context.companyId)
    const { data: runs, error: runError } = await runQuery
    if (runError) throw runError
    if (!runs) throw new Error('invoice_export_run_scope_unavailable')

    const state: { failure?: { cause: unknown }; incomplete?: boolean } = {}
    // Four runs with two counts each keep the read bounded at eight requests in flight.
    const byRun = await mapWithConcurrency(runs, 4, async (run) => {
      if (state.failure) return null
      try {
        const runId = stringValue(run.id)
        const companyId = stringValue(run.company_id)
        if (!runId || !companyId || (context.companyId && companyId !== context.companyId.toLowerCase())) {
          throw new Error('invoice_export_run_scope_unavailable')
        }
        const countItems = () => supabaseService
          .from('invoice_export_items')
          .select('id', { count: 'exact', head: true })
          .eq('company_id', companyId)
          .eq('export_run_id', runId)
        // Both reads belong to this run. Wait for both before using the slot
        // again, even if one rejects. An unanswered run is never counted.
        const [allItems, sentItems] = await Promise.allSettled([
          Promise.resolve().then(countItems),
          Promise.resolve().then(() => countItems().in('status', ['sent', 'credited'])),
        ])
        if (allItems.status === 'rejected' || sentItems.status === 'rejected') {
          state.incomplete = true
          return null
        }
        const total = allItems.value
        const sent = sentItems.value
        if (total.error) throw total.error
        if (sent.error) throw sent.error
        if (total.count === null || sent.count === null ||
          !Number.isSafeInteger(total.count) || !Number.isSafeInteger(sent.count) || sent.count < 0 || sent.count > total.count) {
          throw new Error('invoice_export_run_counts_unavailable')
        }
        return total.count !== numberValue(run.total_items) || sent.count !== numberValue(run.sent_items) ? runId : null
      } catch (cause) {
        // Let active lookups finish and stop starting new reads once a count fails.
        state.failure ??= { cause }
        return null
      }
    })
    if (state.failure) throw state.failure.cause
    const mismatched = byRun.filter(runId => runId !== null)

    return [{
      ...base,
      count: mismatched.length,
      ...(state.incomplete ? { error: 'invoice_export_run_counts_unavailable' } : {}),
      sampleIds: mismatched.slice(0, SAMPLE_LIMIT),
    }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

async function checkSentItemsWithoutProviderGuid(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'sent_items_missing_provider_guid',
    label: 'Skickade fakturor utan leverantörs-id',
    description: 'Fakturaexportposter med status sent saknar provider_invoice_guid. Leverantörens kvittens kan inte matchas.',
    severity: 'critical' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('invoice_export_items')
        .select('id')
        .eq('status', 'sent')
        .is('provider_invoice_guid', null)
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const rows = data
    return [{
      ...base,
      count: rows.length,
      sampleIds: rows.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
    }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

async function checkDuplicateBillingPerContractPeriod(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'duplicate_billing_per_contract_period',
    label: 'Överlappande fakturaunderlag',
    description: 'Fakturaunderlag för samma mätpunkt och energiriktning överlappar i tid. Kontrollera att samma el inte faktureras två gånger.',
    severity: 'critical' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('billing_underlays')
        .select('id,company_id,metering_point_id,energy_direction,billing_period_start,billing_period_end,underlay_year,underlay_month,billing_block_reason')
        // -> skiljer SQL NULL (saknad nyckel) från ett uttryckligt JSON-null före serialisering.
        .or('source_system.is.null,source_system.neq.consumption_estimate_reconciliation,payload->reconciliation_of.is.null')
        .in('status', ['pending', 'received', 'validated', 'exported'])
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const groups = new Map<string, Array<{ id: string; start: string; end: string }>>()
    for (const row of data) {
      if (!row.metering_point_id || row.billing_block_reason === 'mixed_e66_multisource_pricing_unqualified') continue
      // Samma halvöppna datumintervall som billing_underlays_live_period_excl.
      let start = stringValue(row.billing_period_start)
      let end = stringValue(row.billing_period_end)
      if (!start || !end) {
        const year = numberValue(row.underlay_year), month = numberValue(row.underlay_month)
        if (!year || month < 1 || month > 12) continue
        start = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10)
        end = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
      }
      if (end <= start) continue
      const key = `${row.company_id}:${row.metering_point_id}:${row.energy_direction}`
      const periods = groups.get(key) ?? []
      periods.push({ id: String(row.id), start, end })
      groups.set(key, periods)
    }
    const duplicates: string[] = []
    for (const periods of groups.values()) {
      periods.sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
      for (let i = 1; i < periods.length; i++) {
        if (periods[i].start < periods[i - 1].end) {
          duplicates.push(periods[i - 1].id)
          break
        }
      }
    }
    return [{ ...base, count: duplicates.length, sampleIds: duplicates.slice(0, SAMPLE_LIMIT) }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

async function checkRetryQueueHealth(context: CheckContext): Promise<ReconciliationCheckResult[]> {
  const base = {
    key: 'invoice_export_retry_backlog',
    label: 'Fakturaexporter som väntar på återförsök',
    description: 'Poster i failed_retryable med förfallen next_retry_at. Kontrollera att retry-cronen körs.',
    severity: 'warning' as const,
  }
  try {
    const data = await readAllRows<Record<string, unknown>>((from, to) => {
      const query = supabaseService
        .from('invoice_export_items')
        .select('id')
        .eq('status', 'failed_retryable')
        .lte('next_retry_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
        .order('id')
        .range(from, to)
      return context.companyId ? query.eq('company_id', context.companyId) : query
    }, READ_ALL)
    const rows = data
    return [{
      ...base,
      count: rows.length,
      sampleIds: rows.slice(0, SAMPLE_LIMIT).map((row) => String(row.id)),
    }]
  } catch (error) {
    if (missingSchema(error)) return [{ ...base, count: 0, sampleIds: [], error: 'schema_missing' }]
    return [{ ...base, count: 0, sampleIds: [], error: error instanceof Error ? error.message : 'unknown' }]
  }
}

export async function runProductionConsistencyChecks(input: {
  companyId: string | null
}): Promise<{ checks: ReconciliationCheckResult[]; criticalCount: number; warningCount: number }> {
  const context: CheckContext = { companyId: input.companyId }
  const results = (await Promise.all([
    checkContractsWithoutCustomerOrSite(context),
    checkActiveContractsMissingPriceAreaOrSnapshot(context),
    checkOpenSwitchesMissingPrerequisites(context),
    checkInvoiceRunTotals(context),
    checkSentItemsWithoutProviderGuid(context),
    checkDuplicateBillingPerContractPeriod(context),
    checkRetryQueueHealth(context),
  ])).flat()

  return {
    checks: results,
    criticalCount: results.filter((row) => row.severity === 'critical' && row.count > 0).length,
    warningCount: results.filter((row) => row.severity === 'warning' && row.count > 0).length,
  }
}
