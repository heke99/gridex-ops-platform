'use server'

// GDPR erasure case actions (docs/gdpr/erasure-flow.md). Four eyes: one handler
// proposes, another approves, the proposer executes; the database enforces it.
// Every action checks
// customers.erasure.execute, resolves the selected company through the guard
// and lets the database command re-check the actor, tenant and state. No
// background jobs and no external messages: storage objects are removed in
// the same request and each outcome is recorded on the case.
import { redirect } from 'next/navigation'

import { requireAdminActionAccess } from '@/lib/admin/guards'
import {
  CUSTOMER_ERASURE_PERMISSION,
  ErasureCommandError,
  callErasureCommand,
  removeAndConfirmErasureStorage,
  type ErasureStorageObject,
} from '@/lib/gdpr/erasure'
import { CUSTOMER_RESTRICTION_PERMISSION } from '@/lib/gdpr/restriction'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateTimeInputToUtc } from '@/lib/time/stockholm'
import { assertUserCanOperateCompany } from '@/lib/tenant/scope'
import { isUuid } from '@/lib/validation/uuid'

const LEDGER_MAX_BYTES = 2 * 1024 * 1024

type ErasureScope = { actorUserId: string; companyId: string }

async function resolveErasureScope(): Promise<ErasureScope> {
  const access = await requireAdminActionAccess({ allOf: [CUSTOMER_ERASURE_PERMISSION] })
  // The selected company is the only tenant; a form never chooses it.
  if (!access.companyId) throw new ErasureCommandError('customer_erasure_company_required')
  const companyId = await assertUserCanOperateCompany(access.userId, access.companyId)
  return { actorUserId: access.userId, companyId }
}

function text(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

function caseIdFrom(formData: FormData): string {
  const caseId = text(formData, 'case_id')
  if (!isUuid(caseId)) throw new ErasureCommandError('customer_erasure_case_not_found')
  return caseId
}

function withParams(path: string, params: Record<string, string | number>): string {
  const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))
  return `${path}?${query.toString()}`
}

function errorCode(error: unknown): string {
  if (error instanceof ErasureCommandError) return error.code
  if (error instanceof Error && error.message === 'Forbidden') return 'customer_erasure_permission_required'
  return 'unknown'
}

/** Runs the step and redirects with its outcome; redirect stays outside the try. */
async function runStep(failurePath: string, step: () => Promise<string>): Promise<never> {
  let target: string
  try {
    target = await step()
  } catch (error) {
    target = withParams(failurePath, { error: errorCode(error) })
  }
  redirect(target)
}

export async function registerErasureCaseAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr', async () => {
    const scope = await resolveErasureScope()
    const customerRef = text(formData, 'customer_ref')
    if (!customerRef || customerRef.length > 100) throw new ErasureCommandError('customer_not_found_for_tenant')
    const { data: customer, error } = await tenantSelect(scope.companyId, 'customers', 'id')
      .eq(isUuid(customerRef) ? 'id' : 'customer_number', customerRef)
      .maybeSingle()
    if (error) throw error
    const customerId = (customer as { id?: string } | null)?.id
    if (!customerId) throw new ErasureCommandError('customer_not_found_for_tenant')
    const created = await callErasureCommand<{ caseId: string }>('gridex_register_customer_erasure_case_v1', {
      p_company_id: scope.companyId,
      p_customer_id: customerId,
      p_actor_user_id: scope.actorUserId,
      p_request: {
        requestChannel: text(formData, 'request_channel'),
        gridexRole: text(formData, 'gridex_role'),
        receivedAt: text(formData, 'received_at'),
        requestReference: text(formData, 'request_reference') || null,
      },
    })
    return withParams(`/admin/gdpr/${created.caseId}`, { ok: 'registered' })
  })
}

export async function reassessErasureCaseAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_reassess_customer_erasure_case_v1', {
      p_company_id: scope.companyId, p_case_id: caseIdFrom(formData), p_actor_user_id: scope.actorUserId,
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'reassessed' })
  })
}

export async function recordErasureInstructionAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_record_customer_erasure_instruction_v1', {
      p_company_id: scope.companyId,
      p_case_id: caseIdFrom(formData),
      p_actor_user_id: scope.actorUserId,
      p_instruction: {
        reference: text(formData, 'instruction_reference'),
        receivedAt: text(formData, 'instruction_received_at'),
        instructedAction: text(formData, 'instructed_action'),
      },
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'instruction_recorded' })
  })
}

export async function decideErasureAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    // Only rejection is a single-handler decision; erasure goes through propose/approve.
    await callErasureCommand('gridex_decide_customer_erasure_v1', {
      p_company_id: scope.companyId,
      p_case_id: caseIdFrom(formData),
      p_actor_user_id: scope.actorUserId,
      p_decision: { outcome: 'reject', rationale: text(formData, 'rationale') },
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'rejected' })
  })
}

/** First handler: proposes the exact scope; the database hashes it. */
export async function proposeErasureAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_propose_customer_erasure_v1', {
      p_company_id: scope.companyId,
      p_case_id: caseIdFrom(formData),
      p_actor_user_id: scope.actorUserId,
      p_proposal: { rationale: text(formData, 'rationale') },
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'proposed' })
  })
}

/** Second person: approves the exact plan hash shown on the page. Self-approval is refused by the database. */
export async function approveErasureAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_approve_customer_erasure_v1', {
      p_company_id: scope.companyId,
      p_case_id: caseIdFrom(formData),
      p_actor_user_id: scope.actorUserId,
      p_approval: { planHash: text(formData, 'plan_hash'), rationale: text(formData, 'approval_rationale') },
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'approved' })
  })
}

export async function returnErasureProposalAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_return_customer_erasure_proposal_v1', {
      p_company_id: scope.companyId, p_case_id: caseIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_reason: text(formData, 'return_reason'),
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'proposal_returned' })
  })
}

export async function cancelErasureCaseAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    await callErasureCommand('gridex_cancel_customer_erasure_case_v1', {
      p_company_id: scope.companyId, p_case_id: caseIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_reason: text(formData, 'cancel_reason'),
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'cancelled' })
  })
}

export async function executeErasureAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    if (text(formData, 'confirm') !== 'RADERA') throw new ErasureCommandError('customer_erasure_confirm_required')
    const executed = await callErasureCommand<{ storageObjects: ErasureStorageObject[] }>('gridex_execute_customer_erasure_v1', {
      p_company_id: scope.companyId, p_case_id: caseIdFrom(formData), p_actor_user_id: scope.actorUserId,
    })
    const storage = await removeAndConfirmErasureStorage({
      companyId: scope.companyId, actorUserId: scope.actorUserId, objects: executed.storageObjects ?? [],
    })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'executed', removed: storage.removed, failed: storage.failed })
  })
}

export async function retryErasureStorageAction(formData: FormData): Promise<void> {
  const caseId = text(formData, 'case_id')
  await runStep(`/admin/gdpr/${encodeURIComponent(caseId)}`, async () => {
    const scope = await resolveErasureScope()
    const { data, error } = await tenantSelect(scope.companyId, 'customer_erasure_storage_objects', 'id,bucket,storage_path')
      .eq('case_id', caseIdFrom(formData))
      .in('status', ['pending', 'failed'])
      .limit(500)
    if (error) throw error
    const objects = ((data ?? []) as unknown as Array<{ id: string; bucket: string; storage_path: string | null }>)
      .filter((row) => row.storage_path)
      .map((row) => ({ objectId: row.id, bucket: row.bucket, path: row.storage_path as string }))
    const storage = await removeAndConfirmErasureStorage({ companyId: scope.companyId, actorUserId: scope.actorUserId, objects })
    return withParams(`/admin/gdpr/${caseId}`, { ok: 'storage_retried', removed: storage.removed, failed: storage.failed })
  })
}

export async function reapplyErasureAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr', async () => {
    const scope = await resolveErasureScope()
    const customerId = text(formData, 'customer_id')
    if (!isUuid(customerId)) throw new ErasureCommandError('customer_not_found_for_tenant')
    const reapplied = await callErasureCommand<{ storageObjects: ErasureStorageObject[] }>('gridex_reapply_customer_erasure_v1', {
      p_company_id: scope.companyId, p_customer_id: customerId, p_actor_user_id: scope.actorUserId,
    })
    const storage = await removeAndConfirmErasureStorage({
      companyId: scope.companyId, actorUserId: scope.actorUserId, objects: reapplied.storageObjects ?? [],
    })
    return withParams('/admin/gdpr', { ok: 'reapplied', failed: storage.failed })
  })
}

export async function importErasureLedgerAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr', async () => {
    const scope = await resolveErasureScope()
    const file = formData.get('ledger')
    if (!(file instanceof File) || file.size === 0 || file.size > LEDGER_MAX_BYTES) {
      throw new ErasureCommandError('customer_erasure_ledger_document_invalid')
    }
    let document: unknown
    try {
      document = JSON.parse(await file.text())
    } catch {
      throw new ErasureCommandError('customer_erasure_ledger_document_invalid')
    }
    const imported = await callErasureCommand<{ inserted: number; alreadyPresent: number; customerMissing: number }>(
      'gridex_customer_erasure_ledger_import_v1',
      { p_company_id: scope.companyId, p_actor_user_id: scope.actorUserId, p_document: document },
    )
    return withParams('/admin/gdpr', {
      ok: 'ledger_imported', inserted: imported.inserted, present: imported.alreadyPresent, missing: imported.customerMissing,
    })
  })
}

// GDPR art. 18 restriction of processing. Applied immediately by one handler
// (no four eyes); lifting needs a decision and a recorded notification first.

// customers.restriction.execute (owner decision 2026-12-02); the database re-checks it.
async function resolveRestrictionScope(): Promise<ErasureScope> {
  const access = await requireAdminActionAccess({ allOf: [CUSTOMER_RESTRICTION_PERMISSION] }).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Forbidden') throw new ErasureCommandError('customer_restriction_permission_required')
    throw error
  })
  if (!access.companyId) throw new ErasureCommandError('customer_erasure_company_required')
  const companyId = await assertUserCanOperateCompany(access.userId, access.companyId)
  return { actorUserId: access.userId, companyId }
}

function restrictionIdFrom(formData: FormData): string {
  const restrictionId = text(formData, 'restriction_id')
  if (!isUuid(restrictionId)) throw new ErasureCommandError('customer_restriction_not_found')
  return restrictionId
}

function restrictionPath(formData: FormData): string {
  return `/admin/gdpr/restrictions/${encodeURIComponent(text(formData, 'restriction_id'))}`
}

function listOf(formData: FormData, name: string): string[] {
  return formData.getAll(name).filter((value): value is string => typeof value === 'string' && value.length > 0)
}

export async function applyRestrictionAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr', async () => {
    const scope = await resolveRestrictionScope()
    const customerRef = text(formData, 'customer_ref')
    if (!customerRef || customerRef.length > 100) throw new ErasureCommandError('customer_not_found_for_tenant')
    const { data: customer, error } = await tenantSelect(scope.companyId, 'customers', 'id')
      .eq(isUuid(customerRef) ? 'id' : 'customer_number', customerRef)
      .maybeSingle()
    if (error) throw error
    const customerId = (customer as { id?: string } | null)?.id
    if (!customerId) throw new ErasureCommandError('customer_not_found_for_tenant')
    const gridexRole = text(formData, 'gridex_role')
    const effectiveFrom = text(formData, 'effective_from')
    const responsible = text(formData, 'reassessment_responsible')
    const applied = await callErasureCommand<{ restrictionId: string }>('gridex_apply_customer_processing_restriction_v1', {
      p_company_id: scope.companyId,
      p_customer_id: customerId,
      p_actor_user_id: scope.actorUserId,
      p_restriction: {
        gridexRole,
        requestChannel: text(formData, 'request_channel'),
        reasonCode: text(formData, 'reason_code'),
        reason: text(formData, 'reason'),
        categories: listOf(formData, 'categories'),
        operations: listOf(formData, 'operations'),
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : null,
        reassessmentResponsible: responsible === 'self' || !responsible ? scope.actorUserId : responsible,
        reassessmentDue: text(formData, 'reassessment_due'),
        instruction: gridexRole === 'processor' ? {
          reference: text(formData, 'instruction_reference'),
          receivedAt: text(formData, 'instruction_received_at'),
          instructedAction: 'restrict',
        } : null,
      },
    })
    return withParams(`/admin/gdpr/restrictions/${applied.restrictionId}`, { ok: 'restriction_applied' })
  })
}

export async function reassessRestrictionAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    const responsible = text(formData, 'reassessment_responsible')
    await callErasureCommand('gridex_reassess_customer_processing_restriction_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_reassessment: {
        reassessmentResponsible: responsible === 'self' || !responsible ? scope.actorUserId : responsible,
        reassessmentDue: text(formData, 'reassessment_due'),
        note: text(formData, 'note'),
      },
    })
    return withParams(restrictionPath(formData), { ok: 'restriction_reassessed' })
  })
}

export async function recordRestrictionExceptionAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    await callErasureCommand('gridex_record_customer_restriction_exception_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_exception: {
        operation: text(formData, 'operation'),
        ground: text(formData, 'ground'),
        documentation: text(formData, 'documentation'),
        evidenceReference: text(formData, 'evidence_reference'),
      },
    })
    return withParams(restrictionPath(formData), { ok: 'exception_recorded' })
  })
}

export async function revokeRestrictionExceptionAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    const exceptionId = text(formData, 'exception_id')
    if (!isUuid(exceptionId)) throw new ErasureCommandError('customer_restriction_exception_not_found')
    restrictionIdFrom(formData)
    await callErasureCommand('gridex_revoke_customer_restriction_exception_v1', {
      p_company_id: scope.companyId, p_exception_id: exceptionId, p_actor_user_id: scope.actorUserId,
      p_reason: text(formData, 'revoke_reason'),
    })
    return withParams(restrictionPath(formData), { ok: 'exception_revoked' })
  })
}

export async function decideRestrictionLiftAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    const instructionReference = text(formData, 'instruction_reference')
    await callErasureCommand('gridex_decide_customer_restriction_lift_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_decision: {
        rationale: text(formData, 'rationale'),
        liftGround: text(formData, 'lift_ground'),
        instruction: instructionReference ? {
          reference: instructionReference,
          receivedAt: text(formData, 'instruction_received_at'),
          instructedAction: 'lift_restriction',
        } : null,
      },
    })
    return withParams(restrictionPath(formData), { ok: 'lift_decided' })
  })
}

export async function recordRestrictionLiftNoticeAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    const notifiedAt = text(formData, 'notified_at')
    await callErasureCommand('gridex_record_customer_restriction_lift_notice_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionIdFrom(formData), p_actor_user_id: scope.actorUserId,
      p_notice: {
        notifiedAt: notifiedAt ? new Date(notifiedAt).toISOString() : null,
        channel: text(formData, 'channel'),
        reference: text(formData, 'notice_reference') || null,
      },
    })
    return withParams(restrictionPath(formData), { ok: 'subject_notified' })
  })
}

export async function liftRestrictionAction(formData: FormData): Promise<void> {
  await runStep(restrictionPath(formData), async () => {
    const scope = await resolveRestrictionScope()
    await callErasureCommand('gridex_lift_customer_processing_restriction_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionIdFrom(formData), p_actor_user_id: scope.actorUserId,
    })
    return withParams(restrictionPath(formData), { ok: 'restriction_lifted' })
  })
}

// Art. 18.2 exception for one held Ediel message (20261203020090). The database
// re-checks the permission, the tenant, the message facts and the market gate
// (verified contract for switch/move-in, obligation for actor and type otherwise).
export async function approveRestrictionEdielExceptionAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr/restrictions/ediel-queue', async () => {
    const scope = await resolveRestrictionScope()
    const caseId = text(formData, 'case_id')
    if (!isUuid(caseId)) throw new ErasureCommandError('restriction_ediel_case_not_found')
    const consentId = text(formData, 'consent_id')
    // 020095: ground consent needs a recorded consent; the database validates coverage.
    const result = await callErasureCommand<{ routed?: boolean } | null>('gridex_approve_ediel_restriction_exception_v1', {
      p_company_id: scope.companyId, p_case_id: caseId, p_actor_user_id: scope.actorUserId,
      p_exception: {
        messageType: text(formData, 'message_type'),
        recipientActor: text(formData, 'recipient_actor'),
        marketRule: text(formData, 'market_rule'),
        reason: text(formData, 'reason'),
        ground: text(formData, 'ground'),
        evidenceReference: text(formData, 'evidence_reference'),
        ...(consentId ? { consentId } : {}),
      },
    })
    // A mandatory contact field covered by the restriction stops approval and routes the case.
    if (result?.routed) return withParams('/admin/gdpr/restrictions/ediel-queue', { error: 'restriction_ediel_mandatory_contact_restricted' })
    return withParams('/admin/gdpr/restrictions/ediel-queue', { ok: 'ediel_exception_approved' })
  })
}

// Recorded consent for an art. 18.2 exception (20261203020095). The customer's
// request for the action is never consent; the database refuses it and requires
// what was approved, the information given, the time and every validity flag.
export async function recordRestrictionConsentAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr/restrictions/ediel-queue', async () => {
    const scope = await resolveRestrictionScope()
    const restrictionId = text(formData, 'restriction_id')
    if (!isUuid(restrictionId)) throw new ErasureCommandError('customer_restriction_not_found')
    const list = (name: string) => text(formData, name).split(',').map((value) => value.trim()).filter(Boolean)
    // datetime-local carries no zone: the handler enters Swedish civil time. A value that is
    // malformed, does not exist (spring forward) or is ambiguous (fall back) is refused here.
    const consentedAtInput = text(formData, 'consented_at')
    let consentedAt = ''
    if (consentedAtInput) {
      try {
        consentedAt = stockholmDateTimeInputToUtc(consentedAtInput, null)
      } catch {
        throw new ErasureCommandError('restriction_consent_time_invalid')
      }
    }
    const result = await callErasureCommand<{ consentId: string }>('gridex_record_customer_restriction_consent_v1', {
      p_company_id: scope.companyId, p_restriction_id: restrictionId, p_actor_user_id: scope.actorUserId,
      p_consent: {
        approvedProcessing: text(formData, 'approved_processing'),
        informationProvided: text(formData, 'information_provided'),
        consentedAt,
        evidenceKind: text(formData, 'evidence_kind'),
        evidenceReference: text(formData, 'evidence_reference'),
        freelyGiven: formData.get('freely_given') === 'on',
        specific: formData.get('specific') === 'on',
        informed: formData.get('informed') === 'on',
        unambiguous: formData.get('unambiguous') === 'on',
        messageTypes: list('message_types'),
        recipients: list('recipients'),
        segments: list('segments'),
      },
    })
    return withParams('/admin/gdpr/restrictions/ediel-queue', { ok: 'consent_recorded', consent: result.consentId })
  })
}

export async function withdrawRestrictionConsentAction(formData: FormData): Promise<void> {
  await runStep('/admin/gdpr/restrictions/ediel-queue', async () => {
    const scope = await resolveRestrictionScope()
    const consentId = text(formData, 'consent_id')
    if (!isUuid(consentId)) throw new ErasureCommandError('restriction_consent_not_found')
    await callErasureCommand('gridex_withdraw_customer_restriction_consent_v1', {
      p_company_id: scope.companyId, p_consent_id: consentId, p_actor_user_id: scope.actorUserId,
      p_reference: text(formData, 'withdrawal_reference'),
    })
    return withParams('/admin/gdpr/restrictions/ediel-queue', { ok: 'consent_withdrawn' })
  })
}
