// Gallring för steg 9 (dataattribution), ägarbeslut 2026-12-10. Körs i samma
// dagliga jobb som portalgallringen (app/api/cron/gdpr/portal-retention) med samma
// kill switch, dry-run och automationsaktör:
// * avvikelserapporten: 24 månader efter resolved_at;
// * bevakningen av saknade serier: mottagna rader 13 månader efter received_at;
// * mätvärden under ett DGI-tillstånd: när tillståndets raderingstidsstämpel
//   passerats (standard: upphörande + 30 dagar).
// Legal hold spärrar i databasen. Ett fel i ett bolag stoppar inte övriga bolag.
// Varje RPC får exakt ett p_company_id.
import type { Rpc } from '@/lib/gdpr/portalRetentionCron'

export type DataAttributionRetentionOutcome = {
  companyId: string
  ok: boolean
  records?: Record<string, unknown>
  permissionData?: Record<string, unknown>
  customerLegal?: Record<string, unknown>
  invoiceEvidence?: Record<string, unknown>
  errorCode?: string
}

const RPCS = [
  ['records', 'gridex_purge_data_attribution_records_v1', 'data_attribution_retention'],
  ['permissionData', 'gridex_purge_permission_data_v1', 'permission_data_retention'],
  // Steg 13 (ägarbeslut 2026-12-10): kund- och lagkrav enligt lagkrav, och
  // onboardingens revisionsrader 7 år efter att bolaget arkiverats.
  ['customerLegal', 'gridex_purge_customer_legal_records_v1', 'customer_legal_retention'],
  // Sparade fakturakopior och godkända uppskattningar: bokföringslagens tid, därefter gallras de (20261231892100).
  ['invoiceEvidence', 'gridex_purge_invoice_evidence_v1', 'invoice_evidence_retention'],
] as const

export async function runDataAttributionRetentionForCompanies(input: {
  companyIds: string[]
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
}): Promise<DataAttributionRetentionOutcome[]> {
  const outcomes: DataAttributionRetentionOutcome[] = []
  for (const companyId of input.companyIds) {
    if (!input.dryRun && !input.actorUserId) {
      outcomes.push({ companyId, ok: false, errorCode: 'data_attribution_retention_actor_not_configured' })
      continue
    }
    const outcome: DataAttributionRetentionOutcome = { companyId, ok: true }
    for (const [key, fn, prefix] of RPCS) {
      const result = await input.rpc<Record<string, unknown>>(fn, {
        p_company_id: companyId,
        p_actor_user_id: input.actorUserId,
        p_dry_run: input.dryRun,
      }).catch((error: unknown) => ({ data: null, error: { message: String((error as Error)?.message ?? error) } as { message: string; code?: string } }))
      if (result.error) {
        outcome.ok = false
        outcome.errorCode = new RegExp(`${prefix}_[a-z_]+`).exec(result.error.message)?.[0] ?? `${prefix}_company_failed`
        break
      }
      outcome[key] = result.data ?? {}
    }
    outcomes.push(outcome)
  }
  return outcomes
}

export type UnattributedAnomalyRetentionOutcome = { ok: boolean; result?: Record<string, unknown>; errorCode?: string }

/** Avvikelser utan bolag (bara plattformen ser dem) gallras en gång per körning. */
export async function runUnattributedAnomalyRetention(input: {
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
}): Promise<UnattributedAnomalyRetentionOutcome> {
  if (!input.dryRun && !input.actorUserId) return { ok: false, errorCode: 'data_attribution_retention_actor_not_configured' }
  const result = await input.rpc<Record<string, unknown>>('gridex_purge_unattributed_anomalies_v1', {
    p_actor_user_id: input.actorUserId,
    p_dry_run: input.dryRun,
  }).catch((error: unknown) => ({ data: null, error: { message: String((error as Error)?.message ?? error) } as { message: string; code?: string } }))
  if (result.error) {
    return { ok: false, errorCode: /data_attribution_retention_[a-z_]+/.exec(result.error.message)?.[0] ?? 'data_attribution_retention_platform_failed' }
  }
  return { ok: true, result: result.data ?? {} }
}
