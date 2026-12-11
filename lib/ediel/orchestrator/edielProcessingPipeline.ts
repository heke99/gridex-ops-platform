import { parseCanonicalMessageRow } from '@/lib/ediel/core/canonicalMessage'
import { createEdielMessageEvent } from '@/lib/ediel/db'
import { resolveEdielBusinessMatch, type EdielBusinessMatchResult } from '@/lib/ediel/matching/index'
import { createAckTimersForMessage, type EdielAckTimerPlan } from '@/lib/ediel/sla/createAckTimers'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'

export type EdielPipelineStepStatus = 'completed' | 'blocked' | 'manual_review' | 'skipped' | 'failed'

export type EdielPipelineStep = {
  key: string
  status: EdielPipelineStepStatus
  reason?: string | null
  details?: Record<string, unknown>
}

export type EdielProcessingPipelineResult = {
  runId: string | null
  sourceMessageId: string
  companyId: string | null
  canonical: ReturnType<typeof parseCanonicalMessageRow>
  businessMatch: EdielBusinessMatchResult | null
  sla: EdielAckTimerPlan | null
  steps: EdielPipelineStep[]
  manualReviewReason: string | null
}

function contextKind(message: EdielMessageRow): 'production' | 'AGT' | 'TGT' | 'unknown' | null {
  const parsed = message.parsed_payload ?? {}
  const report = message.validation_report ?? {}
  const text = JSON.stringify({ parsed, report }).toUpperCase()
  if (message.environment === 'production' && message.test_flag !== 1) return 'production'
  if (text.includes('AGT')) return 'AGT'
  if (text.includes('TGT')) return 'TGT'
  if (message.environment === 'test' || message.test_flag === 1) return 'unknown'
  return null
}

async function createProcessingRun(params: { actorUserId: string; message: EdielMessageRow }): Promise<string | null> {
  const { data, error } = await supabaseService
    .from('ediel_processing_runs')
    .insert({
      company_id: params.message.company_id ?? null,
      source_message_id: params.message.id,
      status: 'running',
      context: contextKind(params.message) ?? 'unknown',
      payload: {
        messageFamily: params.message.message_family,
        messageCode: params.message.message_code,
        environment: params.message.environment,
        testFlag: params.message.test_flag,
      },
      started_at: new Date().toISOString(),
      created_by: params.actorUserId,
      updated_by: params.actorUserId,
    })
    .select('id')
    .single()

  if (error) throw error
  return typeof data?.id === 'string' ? data.id : null
}

async function updateProcessingRun(params: {
  runId: string
  status: 'completed' | 'manual_review' | 'blocked' | 'failed'
  payload: Record<string, unknown>
  actorUserId: string
  onlyWhileRunning?: boolean
}) {
  const now = new Date().toISOString()
  const update = supabaseService
    .from('ediel_processing_runs')
    .update({
      status: params.status,
      payload: params.payload,
      completed_at: now,
      updated_by: params.actorUserId,
      updated_at: now,
    })
    .eq('id', params.runId)
  const { error } = params.onlyWhileRunning ? await update.eq('status', 'running') : await update
  if (error) throw error
}

async function completeProcessingRun(params: {
  runId: string | null
  status: 'completed' | 'manual_review' | 'blocked' | 'failed'
  payload: Record<string, unknown>
  actorUserId: string
}) {
  if (!params.runId) return
  await updateProcessingRun({ ...params, runId: params.runId })
}

function describeProcessingRunError(error: unknown): { code: string | null; message: string } {
  const record = error && typeof error === 'object' ? error as { code?: unknown; message?: unknown } : null
  const code = typeof record?.code === 'string' && record.code ? record.code : null
  const message = error instanceof Error ? error.message : typeof record?.message === 'string' ? record.message : String(error)
  return { code, message: message.slice(0, 500) }
}

/**
 * Closes a run whose pipeline threw (simulation finding track4/10). Best
 * effort: it only moves a still-running row to 'failed' and never replaces the
 * original error, which the caller rethrows.
 */
async function failProcessingRun(params: {
  runId: string | null
  actorUserId: string
  sourceMessageId: string
  failedStep: string
  steps: EdielPipelineStep[]
  error: unknown
}) {
  if (!params.runId) return
  try {
    await updateProcessingRun({
      runId: params.runId,
      status: 'failed',
      actorUserId: params.actorUserId,
      onlyWhileRunning: true,
      payload: {
        sourceMessageId: params.sourceMessageId,
        failedStep: params.failedStep,
        error: describeProcessingRunError(params.error),
        steps: params.steps,
      },
    })
  } catch {
    /* the original pipeline error stays authoritative */
  }
}

export async function analyzeEdielProcessingPipeline(params: {
  actorUserId: string
  message: EdielMessageRow
  createSlaTimers?: boolean
}): Promise<EdielProcessingPipelineResult> {
  const steps: EdielPipelineStep[] = []
  const runId = await createProcessingRun({ actorUserId: params.actorUserId, message: params.message })
  let currentStep = 'parse_canonical'
  try {
    const canonical = parseCanonicalMessageRow(params.message)
    steps.push({ key: 'parse_canonical', status: 'completed', details: { family: canonical.family, messageCode: canonical.messageCode } })

    let sla: EdielAckTimerPlan | null = null
    if (params.createSlaTimers !== false) {
      currentStep = 'sla_timers'
      sla = await createAckTimersForMessage({ actorUserId: params.actorUserId, message: params.message })
      steps.push({ key: 'sla_timers', status: sla ? 'completed' : 'skipped', details: sla ?? undefined })
    }

    const tenantResolved = Boolean(params.message.company_id)
    steps.push({
      key: 'tenant_resolution',
      status: tenantResolved ? 'completed' : 'blocked',
      reason: tenantResolved ? null : 'unknown_tenant',
      details: { companyId: params.message.company_id ?? null, tenantResolutionStatus: params.message.tenant_resolution_status ?? null },
    })

    let businessMatch: EdielBusinessMatchResult | null = null
    if (tenantResolved) {
      currentStep = 'business_match'
      businessMatch = await resolveEdielBusinessMatch({ message: params.message })
      steps.push({
        key: 'business_match',
        status: businessMatch.confidence === 'high' ? 'completed' : 'manual_review',
        reason: businessMatch.manualReviewReason,
        details: {
          confidence: businessMatch.confidence,
          customerId: businessMatch.customerId,
          siteId: businessMatch.siteId,
          meteringPointId: businessMatch.meteringPointId,
          processId: businessMatch.processId,
          permissionId: businessMatch.permissionId,
          candidateCount: businessMatch.candidates.length,
        },
      })
    }

    // Steg 8: no shadow decision and no decision trace. The ACK decision has one
    // owner, the S2 runtime (runtimeDecision); this pipeline only records the
    // run, the SLA timers and the business match, and never re-runs a rule engine.
    const manualReviewReason =
      !tenantResolved ? 'unknown_tenant' :
      businessMatch?.manualReviewReason ?? null

    const finalStatus = manualReviewReason ? 'manual_review' : 'completed'
    currentStep = 'complete_run'
    await completeProcessingRun({
      runId,
      status: finalStatus,
      actorUserId: params.actorUserId,
      payload: {
        sourceMessageId: params.message.id,
        manualReviewReason,
        steps,
        businessMatch,
      },
    })

    currentStep = 'validated_event'
    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: params.message.id,
      eventType: 'validated',
      eventStatus: manualReviewReason ? 'warning' : 'success',
      message: manualReviewReason
        ? 'Backend automation pipeline recorded the run and requires manual review of the business match.'
        : 'Backend automation pipeline recorded the run, SLA timers and business match.',
      payload: {
        runId,
        manualReviewReason,
        businessMatch,
        steps,
      },
    })

    return {
      runId,
      sourceMessageId: params.message.id,
      companyId: params.message.company_id ?? null,
      canonical,
      businessMatch,
      sla,
      steps,
      manualReviewReason,
    }
  } catch (error) {
    await failProcessingRun({
      runId,
      actorUserId: params.actorUserId,
      sourceMessageId: params.message.id,
      failedStep: currentStep,
      steps,
      error,
    })
    throw error
  }
}
