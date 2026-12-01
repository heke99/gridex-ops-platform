// OPS-1711-36: manual reprocessing shows the processing receipt and the queue-status sync separately.

export const INBOUND_JOB_SYNC_RESULTS = ['synced', 'no_active_job', 'worker_owns_job', 'job_row_incomplete', 'concurrent_change'] as const
export type InboundJobSyncResult = (typeof INBOUND_JOB_SYNC_RESULTS)[number]

const PROCESSING_STATUSES = new Set(['processed', 'manual_review', 'protocol_response_prepared', 'received'])

const QUEUE_TEXT: Record<InboundJobSyncResult, string> = {
  synced: 'Köstatusen uppdaterades.',
  no_active_job: 'Köstatusen uppdaterades inte: det finns inget aktivt jobb för meddelandet.',
  worker_owns_job: 'Köstatusen uppdaterades inte: en arbetare håller jobbet. Vyn uppdateras när arbetaren har avslutat eller vid nästa avstämning.',
  job_row_incomplete: 'Köstatusen uppdaterades inte: jobbraden saknar ändringstid och kan inte uppdateras säkert.',
  concurrent_change: 'Köstatusen uppdaterades inte: jobbet ändrades samtidigt. Ladda om sidan för aktuell status.',
}

export function isInboundJobSyncResult(value: unknown): value is InboundJobSyncResult {
  return typeof value === 'string' && (INBOUND_JOB_SYNC_RESULTS as readonly string[]).includes(value)
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? undefined : value
}

export function describeInboundReprocessFeedback(params: { reprocess?: string | string[]; job_sync?: string | string[] }):
  { processing: string; queue: string } | null {
  const reprocess = single(params.reprocess)
  const jobSync = single(params.job_sync)
  if (!reprocess || !PROCESSING_STATUSES.has(reprocess) || !isInboundJobSyncResult(jobSync)) return null
  return { processing: `Ombearbetningen gav status: ${reprocess}.`, queue: QUEUE_TEXT[jobSync] }
}
