import { z } from 'zod'
import type { CompanyPortalRetentionOutcome, Rpc } from './portalRetentionCron'
import type { EnergySharingRetentionOutcome } from './energySharingRetention'
import type { DataAttributionRetentionOutcome } from './dataAttributionRetention'

const count = z.number().int().nonnegative()
const header = { companyId: z.string(), mode: z.literal('dry_run') }
const receipt = z.discriminatedUnion('ok', [
  z.object({
    ...header, runId: z.string(), ok: z.literal(false),
    errorCode: z.enum(['retention_preview_denied', 'retention_preview_failed']),
  }),
  z.object({
    ...header, runId: z.string(), ok: z.literal(true),
    summary: z.array(z.object({ source_table: z.string(), outcome: z.string(), records: count })),
    stages: z.record(z.string(), count), energyDue: count,
    records: z.object({ ...header, dueAnomalies: count, dueWatch: count, legalHold: count,
      deletedAnomalies: z.literal(0), deletedWatch: z.literal(0) }),
    permissionData: z.object({ ...header, deletionActivated: z.literal(false), due: count, kept: count,
      keptByReason: z.record(z.string(), count) }),
    customerLegal: z.object({ ...header, dueRecords: count, dueOnboardingAudit: count, duePaymentDemands: count,
      dueDisconnectionReviews: count, deletedRecords: z.literal(0), deletedOnboardingAudit: z.literal(0),
      deletedPaymentDemands: z.literal(0), deletedDisconnectionReviews: z.literal(0) }),
  }),
])

// Bara förhandsgranskning. Ett kvitto per bolag i körningen, utan personuppgifter.
export async function previewRetentionBatch(input: {
  companyIds: string[]; runId: string; actorUserId: string | null; rpc: Rpc
}) {
  const { companyIds, actorUserId, runId, rpc } = input
  if (new Set(companyIds).size !== companyIds.length) throw Error('retention_preview_duplicate')
  const portal: (CompanyPortalRetentionOutcome & { runId: string; mode: 'dry_run' })[] = []
  const energySharing: EnergySharingRetentionOutcome[] = []
  const dataAttribution: DataAttributionRetentionOutcome[] = []

  for (let start = 0; start < companyIds.length; start += 25) {
    const ids = companyIds.slice(start, start + 25)
    let rows: unknown[] = []
    if (actorUserId) {
      try {
        const { data, error } = await rpc('gridex_portal_retention_preview_batch_v1', {
          p_run_id: runId, p_company_ids: ids, p_actor_user_id: actorUserId,
        })
        if (!error && Array.isArray(data) && data.length === ids.length) rows = data
      } catch {
        // Ett uteblivet svar får aldrig tolkas som noll träffar.
      }
    }
    ids.forEach((companyId, i) => {
      const row = receipt.safeParse(rows[i]).data
      const base = { companyId, runId, mode: 'dry_run' as const }
      if (!row?.ok || row.companyId !== companyId || row.runId !== runId ||
          [row.records, row.permissionData, row.customerLegal].some(item => item.companyId !== companyId)) {
        const errorCode = !actorUserId ? 'retention_preview_actor_missing' :
          row && !row.ok && row.companyId === companyId && row.runId === runId ? row.errorCode : 'retention_preview_invalid_receipt'
        const failed = { ...base, ok: false, errorCode }
        portal.push(failed)
        energySharing.push(failed)
        dataAttribution.push(failed)
        return
      }
      portal.push({ ...base, ok: true, purge: { mode: row.mode, summary: row.summary },
        notices: { due: row.stages.notice_due ?? 0, recorded: 0, failed: 0 },
        closure: { mode: row.mode, accountsClosed: 0, identitiesDisabled: 0, stages: row.stages } })
      energySharing.push({ companyId, ok: true, mode: row.mode, due: row.energyDue, deleted: 0 })
      dataAttribution.push({ companyId, ok: true, records: row.records,
        permissionData: row.permissionData, customerLegal: row.customerLegal })
    })
  }
  return { portal, energySharing, dataAttribution }
}
