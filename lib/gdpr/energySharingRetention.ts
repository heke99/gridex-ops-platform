// Gallring av energidelningsregistret (V2-ED-DDQ). Körs i samma dagliga jobb som
// portalgallringen (app/api/cron/gdpr/portal-retention) med samma kill switch,
// dry-run och automationsaktör. Ärenden som avvisats eller avslutats raderas
// 36 månader efter stängning, utom vid legal hold. Ett fel i ett bolag stoppar
// inte övriga bolag. Varje RPC får exakt ett p_company_id.
import type { Rpc } from '@/lib/gdpr/portalRetentionCron'

export type EnergySharingRetentionOutcome = {
  companyId: string
  ok: boolean
  mode?: string
  due?: number
  deleted?: number
  errorCode?: string
}

export async function runEnergySharingRetentionForCompanies(input: {
  companyIds: string[]
  actorUserId: string | null
  dryRun: boolean
  rpc: Rpc
}): Promise<EnergySharingRetentionOutcome[]> {
  const outcomes: EnergySharingRetentionOutcome[] = []
  for (const companyId of input.companyIds) {
    if (!input.dryRun && !input.actorUserId) {
      outcomes.push({ companyId, ok: false, errorCode: 'energy_sharing_retention_actor_not_configured' })
      continue
    }
    const result = await input.rpc<{ mode?: string; due?: number; deleted?: number }>('gridex_purge_energy_sharing_cases_v1', {
      p_company_id: companyId,
      p_actor_user_id: input.actorUserId,
      p_dry_run: input.dryRun,
    }).catch((error: unknown) => ({ data: null, error: { message: String((error as Error)?.message ?? error) } }))
    if (result.error) {
      const code = /energy_sharing_retention_[a-z_]+/.exec(result.error.message)?.[0] ?? 'energy_sharing_retention_company_failed'
      outcomes.push({ companyId, ok: false, errorCode: code })
      continue
    }
    outcomes.push({
      companyId,
      ok: true,
      mode: result.data?.mode ?? (input.dryRun ? 'dry_run' : 'execute'),
      due: result.data?.due ?? 0,
      deleted: result.data?.deleted ?? 0,
    })
  }
  return outcomes
}
