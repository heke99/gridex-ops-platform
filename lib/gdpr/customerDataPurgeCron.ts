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
import type { Rpc, PurgeStorage, FileDeletionResult } from '@/lib/gdpr/customerDataFileDeletionJob'
import { runCustomerDataFileDeletionJob } from '@/lib/gdpr/customerDataFileDeletionJob'

export const CUSTOMER_DATA_PURGE_CATEGORIES = [
  'customer_monthly_metrics',
  'normalized_metering_values',
  'customer_case_attachments',
] as const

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

export type CompanyPurgeOutcome = {
  companyId: string
  ok: boolean
  purge?: { mode: string; summary: unknown }
  files?: { total: number; byDecision: Record<string, number> }
  errorCode?: string
}

function errorCodeOf(error: unknown, fallback: string): string {
  const message = error && typeof error === 'object' ? String((error as { message?: unknown }).message ?? '') : ''
  const match = /customer_data_purge_[a-z0-9_]+/.exec(message)
  return (match?.[0] ?? fallback).slice(0, 80)
}

export async function runCustomerDataPurgeForCompanies(input: {
  companyIds: string[]
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
  storage: PurgeStorage
  log?: (event: string, fields: Record<string, unknown>) => void
  fileJobOptions?: { sleep?: (ms: number) => Promise<void>; baseDelayMs?: number }
}): Promise<CompanyPurgeOutcome[]> {
  const log = input.log ?? (() => {})
  const outcomes: CompanyPurgeOutcome[] = []
  for (const companyId of input.companyIds) {
    try {
      if (!input.dryRun && !input.actorUserId) throw new Error('customer_data_purge_actor_not_configured')
      const purge = await input.rpc<{ mode?: string; summary?: unknown }>('gridex_purge_customer_derived_data_v1', {
        p_company_id: companyId,
        p_actor_user_id: input.actorUserId,
        p_categories: [...CUSTOMER_DATA_PURGE_CATEGORIES],
        p_dry_run: input.dryRun,
      })
      if (purge.error) throw new Error(purge.error.message)
      // Filjobbet körs bara efter lyckad radgallring för samma bolag.
      const files: FileDeletionResult[] = await runCustomerDataFileDeletionJob({
        companyId,
        actorUserId: input.actorUserId ?? '',
        dryRun: input.dryRun,
        rpc: input.rpc,
        storage: input.storage,
        ...input.fileJobOptions,
      })
      const byDecision: Record<string, number> = {}
      for (const file of files) byDecision[file.decision] = (byDecision[file.decision] ?? 0) + 1
      const outcome: CompanyPurgeOutcome = {
        companyId,
        ok: !files.some(file => file.decision === 'failed'),
        purge: { mode: purge.data?.mode ?? (input.dryRun ? 'dry_run' : 'purge'), summary: purge.data?.summary ?? null },
        files: { total: files.length, byDecision },
      }
      outcomes.push(outcome)
      log('company_completed', { companyId, ok: outcome.ok, dryRun: input.dryRun, files: outcome.files })
    } catch (error) {
      const errorCode = errorCodeOf(error, 'customer_data_purge_company_failed')
      outcomes.push({ companyId, ok: false, errorCode })
      log('company_failed', { companyId, dryRun: input.dryRun, errorCode })
    }
  }
  return outcomes
}
