// Daglig schemalagd gallring (aktiverad av ägaren 2026-12-04).
//
// Per bolag: först gridex_purge_customer_derived_data_v1 (skarpt läge om inte
// dry-run), sedan filjobbet för gallringskön. Ett fel i ett bolag stoppar inte
// övriga bolag. Allt arbete är bolagsavgränsat: varje RPC får exakt ett
// p_company_id och databasen kräver att aktören är aktiv medlem i just det bolaget.
//
// Styrning (miljövariabler):
//  - CUSTOMER_DATA_PURGE_ENABLED=1 krävs för att jobbet ska köra alls (kill switch;
//    allt annat värde → inga RPC-anrop, svar 'disabled').
//  - CUSTOMER_DATA_PURGE_DRY_RUN=1 eller ?dry_run=1 → endast omprövning, inga ändringar.
//  - CUSTOMER_DATA_PURGE_ACTOR_USER_ID: automationsaktörens användar-id. Krävs i
//    skarpt läge; databasen avvisar bolag där aktören inte är aktiv medlem.
// Idempotens: databasfunktionen tar ett advisory-lås per bolag och väljer bara
// kandidater som fortfarande är gallringsbara; filjobbet använder claim/lease och
// rapporterar 'deleted' först efter verifiering. En global automationslås hindrar
// överlappande körningar.
// Batchgräns (20261208300000): i skarpt läge raderar varje anrop högst p_limit rader
// per kategori. Jobbet anropar igen medan databasen svarar more_remaining, högst
// maxBatchesPerCompany gånger per bolag och inom en gemensam tidsbudget. Det som
// återstår tas nästa körning. Loggarna innehåller endast summerade antal.
// Fullständighet (20261214800000): kön döljer rader som nått försökstaket och rader
// som en annan arbetare har lease på, så "inga fel i körningen" bevisar inte att
// filerna är borta. Efter filjobbet räknar databasen bolagets kvarvarande filrader
// (pending/failed/deleting). Bolaget är 'complete' endast när antalet är 0; rader
// som nått taket eller står i 'deleting' utan lease → 'failed' (kräver operatör);
// lease hos annan arbetare eller ej hunna rader → 'work_remaining'. Samma räkning
// görs i dry-run (ren läsning), där köade filer alltså ger 'work_remaining'.
import type { Rpc, PurgeStorage, FileDeletionResult } from '@/lib/gdpr/customerDataFileDeletionJob'
import { CUSTOMER_DATA_FILE_MAX_ATTEMPTS, runCustomerDataFileDeletionJob } from '@/lib/gdpr/customerDataFileDeletionJob'

export const CUSTOMER_DATA_PURGE_CATEGORIES = [
  'customer_monthly_metrics',
  'normalized_metering_values',
  'customer_case_attachments',
] as const

// SV.09, R5.14: raderingen av mätvärden är inte påslagen. De räknas i torrkörning men ingår
// aldrig i ett skarpt anrop. Databasen spärrar dem också (metering_deletion_not_activated).
const NOT_ACTIVATED: ReadonlySet<string> = new Set(['normalized_metering_values'])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type PurgeCronConfig =
  | { enabled: false }
  | { enabled: true; dryRun: boolean; actorUserId: string | null }

export function readCustomerDataPurgeCronConfig(
  env: Record<string, string | undefined>,
  dryRunParam: string | null,
): PurgeCronConfig {
  if (String(env.CUSTOMER_DATA_PURGE_ENABLED ?? '').trim() !== '1') return { enabled: false }
  const param = String(dryRunParam ?? '').trim().toLowerCase()
  const dryRun = String(env.CUSTOMER_DATA_PURGE_DRY_RUN ?? '').trim() === '1' || param === '1' || param === 'true'
  const actor = String(env.CUSTOMER_DATA_PURGE_ACTOR_USER_ID ?? '').trim()
  return { enabled: true, dryRun, actorUserId: UUID.test(actor) ? actor : null }
}

export const CUSTOMER_DATA_PURGE_BATCH_DEFAULTS = {
  batchLimit: 5000,
  maxBatchesPerCompany: 20,
  timeBudgetMs: 240_000,
} as const

export type PurgeBatchOptions = {
  batchLimit?: number
  maxBatchesPerCompany?: number
  timeBudgetMs?: number
  now?: () => number
}

type PurgeSummaryEntry = { category?: string; purged?: number; queued?: number; more_remaining?: boolean }
type PurgeResponse = { mode?: string; summary?: unknown; more_remaining?: boolean }

export type CompanyPurgeOutcome = {
  companyId: string
  ok: boolean
  status: 'complete' | 'work_remaining' | 'check_unavailable' | 'failed'
  purge?: { mode: string; summary: unknown; batches: number; complete: boolean; stoppedBy?: 'max_batches' | 'time_budget' }
  files?: {
    total: number
    byDecision: Record<string, number>
    recheckUnavailable: number
    claimedByOtherWorker: number
    stoppedBy?: 'time_budget'
    outstanding: OutstandingFiles | null
  }
  errorCode?: string
}

// Kvarvarande filrader för ett bolag (endast antal).
export type OutstandingFiles = { total: number; exhausted: number; leased: number; stalled: number }

async function readOutstandingFiles(rpc: Rpc, companyId: string): Promise<OutstandingFiles> {
  const r = await rpc<Record<string, unknown>>('gridex_customer_data_purge_file_outstanding_v1', {
    p_company_id: companyId, p_max_attempts: CUSTOMER_DATA_FILE_MAX_ATTEMPTS,
  })
  const counts = [r.data?.outstanding, r.data?.exhausted, r.data?.leased, r.data?.stalled]
  if (r.error || !counts.every(n => Number.isInteger(n) && (n as number) >= 0)) {
    throw new Error('customer_data_purge_outstanding_unavailable')
  }
  const [total, exhausted, leased, stalled] = counts as number[]
  return { total, exhausted, leased, stalled }
}

function errorCodeOf(error: unknown, fallback: string): string {
  const message = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : ''
  const match = /customer_data_purge_[a-z0-9_]+/.exec(message)
  return (match?.[0] ?? fallback).slice(0, 80)
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  return Number.isInteger(value) ? Math.min(Math.max(value as number, min), max) : fallback
}

// Summerar per kategori över batcher (endast antal; inga post-id).
function mergeSummary(total: PurgeSummaryEntry[], batch: unknown): PurgeSummaryEntry[] {
  if (!Array.isArray(batch)) return total
  const out = total.map(entry => ({ ...entry }))
  for (const raw of batch as PurgeSummaryEntry[]) {
    if (!raw || typeof raw !== 'object' || typeof raw.category !== 'string') continue
    const entry = out.find(e => e.category === raw.category)
    if (!entry) {
      out.push({ ...raw })
      continue
    }
    if (typeof raw.purged === 'number') entry.purged = (entry.purged ?? 0) + raw.purged
    if (typeof raw.queued === 'number') entry.queued = (entry.queued ?? 0) + raw.queued
    if (typeof raw.more_remaining === 'boolean') entry.more_remaining = raw.more_remaining
  }
  return out
}

export async function runCustomerDataPurgeForCompanies(input: {
  companyIds: string[]
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
  storage: PurgeStorage
  log?: (event: string, fields: Record<string, unknown>) => void
  fileJobOptions?: { sleep?: (ms: number) => Promise<void>; baseDelayMs?: number }
  batch?: PurgeBatchOptions
}): Promise<CompanyPurgeOutcome[]> {
  const log = input.log ?? (() => {})
  const now = input.batch?.now ?? Date.now
  const batchLimit = boundedInteger(input.batch?.batchLimit, CUSTOMER_DATA_PURGE_BATCH_DEFAULTS.batchLimit, 1, 50_000)
  const maxBatches = boundedInteger(input.batch?.maxBatchesPerCompany, CUSTOMER_DATA_PURGE_BATCH_DEFAULTS.maxBatchesPerCompany, 1, 1_000)
  const deadline = now() + boundedInteger(input.batch?.timeBudgetMs, CUSTOMER_DATA_PURGE_BATCH_DEFAULTS.timeBudgetMs, 0, 3_600_000)
  const outcomes: CompanyPurgeOutcome[] = []
  for (const companyId of input.companyIds) {
    try {
      if (!input.dryRun && !input.actorUserId) throw new Error('customer_data_purge_actor_not_configured')
      if (now() >= deadline) throw new Error('customer_data_purge_time_budget_exhausted')
      // Dry-run är ren läsning utan gräns: ett anrop. Skarpt läge: batcher om högst batchLimit per kategori.
      let mode: string | undefined
      let summary: PurgeSummaryEntry[] = []
      let dryRunSummary: unknown = null
      let batches = 0
      let more = false
      let stoppedBy: 'max_batches' | 'time_budget' | undefined
      for (;;) {
        const purge = await input.rpc<PurgeResponse>('gridex_purge_customer_derived_data_v1', {
          p_company_id: companyId,
          p_actor_user_id: input.actorUserId,
          p_categories: CUSTOMER_DATA_PURGE_CATEGORIES.filter(category => input.dryRun || !NOT_ACTIVATED.has(category)),
          p_dry_run: input.dryRun,
          ...(input.dryRun ? {} : { p_limit: batchLimit }),
        })
        if (purge.error) throw new Error(purge.error.message)
        batches += 1
        mode = purge.data?.mode ?? mode
        if (input.dryRun) {
          dryRunSummary = purge.data?.summary ?? null
          break
        }
        summary = mergeSummary(summary, purge.data?.summary)
        more = purge.data?.more_remaining === true
        if (!more) break
        if (batches >= maxBatches) { stoppedBy = 'max_batches'; break }
        if (now() >= deadline) { stoppedBy = 'time_budget'; break }
      }
      if (stoppedBy) log('purge_batch_limit_reached', { companyId, batches, stoppedBy, summary })
      // Filjobbet körs bara efter lyckad radgallring för samma bolag.
      let filesDeferred = false
      const files: FileDeletionResult[] = await runCustomerDataFileDeletionJob({
        companyId,
        actorUserId: input.actorUserId ?? '',
        dryRun: input.dryRun,
        rpc: input.rpc,
        storage: input.storage,
        ...input.fileJobOptions,
        canStartWork: () => {
          if (now() < deadline) return true
          filesDeferred = true
          return false
        },
      })
      const byDecision: Record<string, number> = {}
      let recheckUnavailable = 0
      let claimedByOtherWorker = 0
      for (const file of files) {
        byDecision[file.decision] = (byDecision[file.decision] ?? 0) + 1
        if (file.decision === 'blocked' && file.reasonCodes.some(code => code === 'recheck_unavailable' || code === 'queue_item_not_found')) recheckUnavailable += 1
        if (file.decision === 'blocked' && file.reasonCodes.includes('claimed_by_other_worker')) claimedByOtherWorker += 1
      }
      // Läses efter filjobbet: det som återstår i databasen, inklusive rader kön döljer.
      if (now() >= deadline) filesDeferred = true
      const outstanding = filesDeferred ? null : await readOutstandingFiles(input.rpc, companyId)
      const status = byDecision.failed || (outstanding && (outstanding.exhausted > 0 || outstanding.stalled > 0)) ? 'failed'
        : recheckUnavailable > 0 ? 'check_unavailable'
          : !outstanding || more || claimedByOtherWorker > 0 || outstanding.total > 0 ? 'work_remaining' : 'complete'
      const outcome: CompanyPurgeOutcome = {
        companyId,
        ok: status === 'complete',
        status,
        purge: {
          mode: mode ?? (input.dryRun ? 'dry_run' : 'purge'),
          summary: input.dryRun ? dryRunSummary : summary,
          batches,
          complete: !more,
          ...(stoppedBy ? { stoppedBy } : {}),
        },
        files: { total: files.length, byDecision, recheckUnavailable, claimedByOtherWorker, outstanding,
          ...(filesDeferred ? { stoppedBy: 'time_budget' as const } : {}),
        },
      }
      outcomes.push(outcome)
      log('company_completed', {
        companyId, ok: outcome.ok, status, dryRun: input.dryRun, files: outcome.files,
        purgeBatches: batches, purgeComplete: !more, ...(input.dryRun ? {} : { purgeSummary: summary }),
      })
    } catch (error) {
      const errorCode = errorCodeOf(error, 'customer_data_purge_company_failed')
      const status = errorCode === 'customer_data_purge_time_budget_exhausted' ? 'work_remaining' : 'failed'
      outcomes.push({ companyId, ok: false, status, errorCode })
      log('company_failed', { companyId, status, dryRun: input.dryRun, errorCode })
    }
  }
  return outcomes
}
