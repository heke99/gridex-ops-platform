import { isDeepStrictEqual } from 'node:util'
import { requireEdielInboundLegalContext } from '@/lib/ediel/tenant/sourceLegalContext'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { REPORT_START_ACTION, REPORT_START_ISSUE, REPORT_START_TITLE, reportStartScopes } from './reportStartReview'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { SourceObjectScope } from '@/lib/ediel/sources/sourceOwnerWire'

export type PermissionObjectDisposition = {
  object: SourceObjectScope
  status: 'applied' | 'rejected' | 'held'
  permissionId?: string
  reason?: string | null
}

export type PermissionMarketTransitionResult = {
  applied: boolean
  permissionId: string | null
  status: string | null
  reason: string | null
  idempotent: boolean
  /** Present only for an actual prospective native partition receipt. */
  manifest?: PermissionObjectDisposition[]
  /** Every physical scope was processed; a source-qualified N denial also counts. */
  fullyApplied?: boolean
  /** At least one physical scope had no effect because it was rejected or held. */
  reviewRequired?: boolean
  permissionResults?: { applied: boolean; permissionId: string; status?: string; reason?: string }[]
  sourceMessageId?: string
  sourceCode?: 'Z14' | 'Z15'
  canonicalAssessmentId?: string
  sourcePayloadHash?: string
}

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const nullableText = (value: unknown) => value === null || typeof value === 'string'

function nativePartition(result: Record<string, unknown>, sourceMessageId: string, sourceCode: string): Partial<PermissionMarketTransitionResult> {
  if (result.manifest === undefined) return {} // Genuine historical fixed whole-source result.
  if (result.version !== 1 || result.sourceMessageId !== sourceMessageId || result.sourceCode !== sourceCode || !['Z14','Z15'].includes(sourceCode) || !uuid(result.canonicalAssessmentId)
    || typeof result.sourcePayloadHash !== 'string' || !/^[a-f0-9]{64}$/.test(result.sourcePayloadHash)
    || !Array.isArray(result.manifest) || !result.manifest.length || !Array.isArray(result.permissionResults)) throw Error('permission_native_partition_invalid')
  const indices = new Set<number>()
  for (const entry of result.manifest) {
    if (!record(entry) || !['applied', 'rejected', 'held'].includes(String(entry.status)) || !record(entry.object)
      || entry.permissionId !== undefined && !uuid(entry.permissionId)
      || entry.reason !== undefined && !nullableText(entry.reason)) throw Error('permission_native_partition_invalid')
    const scope = entry.object
    if (!Number.isSafeInteger(scope.messageIndex) || Number(scope.messageIndex) < 0 || !nullableText(scope.messageReference)
      || !nullableText(scope.objectId) || !nullableText(scope.identityAgency) || !Array.isArray(scope.registers) || !scope.registers.length) throw Error('permission_native_partition_invalid')
    for (const register of scope.registers) {
      if (!record(register) || !Number.isSafeInteger(register.segmentIndex) || Number(register.segmentIndex) < 0
        || !Number.isSafeInteger(register.lineIndex) || Number(register.lineIndex) < 0
        || !Number.isSafeInteger(register.registerPosition) || Number(register.registerPosition) < 0
        || !nullableText(register.lineNumber) || !nullableText(register.registerIndex)
        || indices.has(Number(register.segmentIndex))) throw Error('permission_native_partition_invalid')
      indices.add(Number(register.segmentIndex))
    }
    if (entry.status === 'applied' && !uuid(entry.permissionId)) throw Error('permission_native_partition_invalid')
  }
  if (result.applied !== result.manifest.some(entry => entry.status === 'applied') || result.permissionResults.some(entry => !record(entry)
    || typeof entry.applied !== 'boolean' || !uuid(entry.permissionId) || entry.status !== undefined && !nullableText(entry.status)
    || entry.reason !== undefined && !nullableText(entry.reason))) throw Error('permission_native_partition_invalid')
  const permissionIds = new Set<string>()
  for (const entry of result.permissionResults) {
    if (permissionIds.has(entry.permissionId) || entry.applied !== result.manifest.some(scope => scope.permissionId === entry.permissionId && scope.status === 'applied')) throw Error('permission_native_partition_invalid')
    permissionIds.add(entry.permissionId)
  }
  if (result.manifest.some(entry => entry.status === 'applied' && !permissionIds.has(entry.permissionId))) throw Error('permission_native_partition_invalid')
  return { manifest: result.manifest as PermissionObjectDisposition[], permissionResults: result.permissionResults,
    fullyApplied: result.manifest.every(entry => entry.status === 'applied'),
    reviewRequired: result.manifest.some(entry => entry.status !== 'applied'),
    sourceMessageId, sourceCode: sourceCode as 'Z14' | 'Z15', canonicalAssessmentId: result.canonicalAssessmentId, sourcePayloadHash: result.sourcePayloadHash }
}

// The RPC, including its replay path, verifies company, execution authority,
// original message and hash. Only a scoped disposition from that RPC can
// project an internal task. The durable partition remains authoritative.
async function projectReportStartReview(companyId: string, partition: Partial<PermissionMarketTransitionResult>) {
  const held = reportStartScopes(partition)
  if (!held.length) return
  const { sourceMessageId, sourcePayloadHash, canonicalAssessmentId } = partition
  if (!sourceMessageId || !canonicalAssessmentId || !sourcePayloadHash || held.some(item => !uuid(item.permissionId))) {
    throw Error('ediel_report_start_review_scope_invalid')
  }
  const legal = await requireEdielInboundLegalContext(companyId, sourceMessageId)
  if (legal.companyId !== companyId || legal.direction !== 'inbound' || legal.basisKind !== 'observed_source_persistence'
    || legal.actorRole !== 'energy_service_company' || !['production', 'test'].includes(legal.environment)) {
    throw Error('ediel_report_start_review_scope_invalid')
  }
  await requireCompanyOperationalForWrites(companyId)
  const payload = {
    version: 1, rule: 'T.05', owner: 'Tillståndsansvarig', environment: legal.environment,
    canonicalAssessmentId, sourcePayloadHash, held,
    // Receipt by the legal addressee cannot be inferred from local import,
    // processing time or task creation. Never restart KQ7 on replay.
    deadlineRule: 'KQ7', k02: null, dueAt: null,
  }
  const created = tenantDb(companyId).from('ediel_manual_review_items').upsert({
    ediel_message_id: sourceMessageId, issue_type: REPORT_START_ISSUE,
    title: REPORT_START_TITLE, description: REPORT_START_ACTION, status: 'open', payload,
  }, { onConflict: 'ediel_message_id,issue_type', ignoreDuplicates: true })
  const { error } = await (created as ReturnType<ReturnType<typeof supabaseService.from>['upsert']>)
  if (error) throw Error('ediel_report_start_review_persistence_failed')
  // An existing resolved item stays resolved. Check that a uniqueness conflict
  // actually belongs to this exact company, receipt and physical scope set.
  const saved = await tenantSelect(companyId, 'ediel_manual_review_items', 'payload')
    .eq('ediel_message_id', sourceMessageId)
    .eq('issue_type', REPORT_START_ISSUE).maybeSingle()
  if (saved.error || !saved.data || typeof saved.data !== 'object'
    || !('payload' in saved.data) || !isDeepStrictEqual(saved.data.payload, payload)) {
    throw Error('ediel_report_start_review_persistence_failed')
  }
}

/** All consumers, including operator-selected messages, use the same durable
 * source executor. No caller-provided status, date, actor or object is evidence. */
export async function applyPermissionMarketSource(params: {
  actorUserId: string
  message: Pick<EdielMessageRow, 'id' | 'company_id' | 'direction' | 'message_family' | 'message_code'>
  expectedPermissionId?: string | null
}): Promise<PermissionMarketTransitionResult> {
  if (!params.message.company_id || params.message.direction !== 'inbound'
    || params.message.message_family !== 'PRODAT'
    || !['Z14', 'Z15'].includes(String(params.message.message_code ?? '').toUpperCase().slice(0, 3))) {
    return { applied: false, permissionId: null, status: null, reason: 'not_inbound_permission_source', idempotent: false }
  }
  const { data, error } = await supabaseService.rpc('ediel_apply_permission_source_v1', {
    p_company_id: params.message.company_id,
    p_source_message_id: params.message.id,
    p_actor_user_id: params.actorUserId,
    p_expected_permission_id: params.expectedPermissionId ?? null,
  })
  if (error) throw error
  const result = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {}
  const partition = nativePartition(result, params.message.id, String(params.message.message_code ?? '').toUpperCase().slice(0, 3))
  try {
    await projectReportStartReview(params.message.company_id, partition)
  } catch (error) {
    // Committed siblings retain their own ACK path. An operator can replay
    // the same receipt to repair only the missing review projection.
    if (!result.applied && !partition.manifest?.some(entry => entry.status === 'rejected')) throw error
    try {
      const { createEdielMessageEvent } = await import('@/lib/ediel/db')
      await createEdielMessageEvent({
        actorUserId: params.actorUserId, edielMessageId: params.message.id,
        eventType: 'manual_note', eventStatus: 'warning',
        message: 'Granskningsuppgiften för F302 kunde inte verifieras. Kontrollera spärrade anläggningar och läs om det sparade resultatet.',
        payload: { rule: 'T.05', reviewProjection: 'unverified' },
      })
    } catch {
      console.warn('ediel_report_start_review_warning_unavailable')
    }
  }
  return { applied: result.applied === true, permissionId: typeof result.permissionId === 'string' ? result.permissionId : null,
    status: typeof result.status === 'string' ? result.status : null, reason: typeof result.reason === 'string' ? result.reason : null,
    idempotent: result.idempotent === true, ...partition }
}

/** Advance only an already source-approved end timestamp. Never fabricates a
 * market response or originates a request. Durable locks serialize with C. */
export async function advancePermissionMarketDeadlines(params: { actorUserId: string; companyId?: string | null; limit?: number }): Promise<{ updated: number }> {
  const { data, error } = await supabaseService.rpc('ediel_advance_permission_deadlines_v1', {
    p_actor_user_id: params.actorUserId, p_company_id: params.companyId ?? null,
    p_limit: Math.min(Math.max(Math.floor(params.limit ?? 100), 1), 200),
  })
  if (error) throw error
  return { updated: typeof data?.updated === 'number' ? data.updated : 0 }
}
