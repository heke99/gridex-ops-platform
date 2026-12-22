import { actionPreflight, actionPreflightForSupplierSwitchWorker, type BusinessActionPreflightResult } from '@/lib/operations/businessActions/actionPreflight'
import type { SupplierSwitchWorkerAuthority } from './supplierSwitchWorkerAuthority'
import { decideBusinessAction } from '@/lib/operations/businessActions/actionDecisionEngine'
import { prepareAndQueueEdielZ03 } from '@/lib/ediel/orchestrator'
import {
  acquireBusinessActionIdempotencyKey,
  buildBusinessActionIdempotencyKey,
  markBusinessActionIdempotencyKeyFailed,
  resumeBusinessActionIdempotencyKey,
} from '@/lib/operations/businessActions/idempotency'
import { resolveSwitchEnvironment } from '@/lib/operations/switchEnvironment'
import { closeLeftoverTestOutbound } from '@/lib/operations/leftoverTestOutbound'
import { ensureSwitchSendBasis } from '@/lib/operations/switchSendBasis'
import { evaluateSupplierSwitchSchedule } from '@/lib/operations/supplierSwitchScheduler'
import {
  checkSupplierSwitchReadiness,
  persistSwitchReadinessSnapshot,
} from '@/lib/customer-operations/switchReadiness'
import { supabaseService } from '@/lib/supabase/service'
import { readSupplierSwitchDispatchReceipt } from './supplierSwitchDispatchReceipt'

type StartInput = {
  actorUserId: string
  customerId: string
  switchRequestId: string
  siteId?: string | null
  meteringPointId?: string | null
  idempotencyKey?: string | null
}

export async function startSupplierSwitch(input: StartInput) {
  const preflight = await actionPreflight({ ...input, actionType: 'start_supplier_switch' })
  return startWithPreflight(input, preflight)
}

export async function startSupplierSwitchForWorker(input: StartInput, authority: SupplierSwitchWorkerAuthority) {
  const preflight = await actionPreflightForSupplierSwitchWorker({ ...input, actionType: 'start_supplier_switch' }, authority)
  return startWithPreflight(input, preflight)
}

async function startWithPreflight(input: StartInput, preflight: BusinessActionPreflightResult) {
  const decision = decideBusinessAction('start_supplier_switch')
  if (!preflight.ok) return { ok: false, preflight, decision, message: 'Kan inte starta leverantörsbyte' }

  // The switch request is part of the same canonical customer graph as the
  // preflight. Service-role reads must bind all business keys explicitly;
  // knowing another tenant's UUID must never be enough to dispatch it.
  const { data: switchRow, error: switchError } = await supabaseService
    .from('supplier_switch_requests')
    .select('id,company_id,customer_id,requested_start_date,status,request_type,prodat_variant,prodat_reason,site_id,metering_point_id,outbound_z03_message_id')
    .eq('id', input.switchRequestId)
    .eq('company_id', preflight.companyId)
    .eq('customer_id', input.customerId)
    .maybeSingle()
  if (switchError) throw switchError
  if (!switchRow) {
    return {
      ok: false,
      preflight,
      decision,
      message: 'Leverantörsbytesärendet hittades inte inom samma bolag och kund.',
    }
  }

  const row = switchRow as {
    company_id?: string | null
    customer_id?: string | null
    requested_start_date?: string | null
    status?: string | null
    request_type?: string | null
    prodat_variant?: string | null
    prodat_reason?: string | null
    site_id?: string | null
    metering_point_id?: string | null
    outbound_z03_message_id?: string | null
  }

  if (preflight.siteId && row.site_id && row.site_id !== preflight.siteId) {
    return {
      ok: false,
      preflight,
      decision,
      message: 'Leverantörsbytesärendet tillhör en annan anläggning än den verifierade kundgrafen.',
    }
  }
  if (preflight.meteringPointId && row.metering_point_id && row.metering_point_id !== preflight.meteringPointId) {
    return {
      ok: false,
      preflight,
      decision,
      message: 'Leverantörsbytesärendet tillhör en annan mätpunkt än den verifierade kundgrafen.',
    }
  }

  // One decision for the whole dispatch: the send window, the readiness and the
  // Z03 are all evaluated for the environment decided here.
  const dispatch = await resolveSwitchEnvironment({ companyId: preflight.companyId })
  const environment = dispatch.ok ? dispatch.environment : 'production'

  // SupplierSwitchScheduler gate: the send window is derived from the
  // source-controlled Elmarknadshandbok deadline policy (never a DB policy),
  // with subtype-specific Z03L/Z03LK/Z03C timing.
  const schedule = await evaluateSupplierSwitchSchedule({
    switchRequestId: input.switchRequestId,
    companyId: row.company_id ?? preflight.companyId,
    requestedStartDate: row.requested_start_date ?? null,
    status: row.status ?? null,
    requestType: row.request_type ?? null,
    transactionSubtype: row.prodat_variant ?? row.prodat_reason ?? null,
    environment,
    siteId: row.site_id ?? preflight.siteId ?? null,
    meteringPointId: row.metering_point_id ?? preflight.meteringPointId ?? null,
  })
  if (!schedule.ok) {
    return {
      ok: false,
      preflight,
      decision,
      schedule,
      message: schedule.blockers[0]?.message ?? 'Leverantörsbytet kan inte skickas ännu.',
    }
  }

  if (!dispatch.ok) {
    return {
      ok: false,
      preflight,
      decision,
      readiness: { ready: false, blockers: dispatch.blockers },
      message: dispatch.blockers[0].message,
    }
  }

  // Unified readiness re-validation before dispatch: site data, POA, grid
  // owner verification, EDIEL route and lifecycle blocks in one gate. The
  // snapshot is persisted on the switch request as proof of what was checked.
  const readinessCompanyId = row.company_id ?? preflight.companyId
  const readinessSiteId = row.site_id ?? preflight.siteId ?? input.siteId ?? null
  if (!readinessSiteId) {
    return {
      ok: false,
      preflight,
      decision,
      message: 'Leverantörsbytesärendet saknar verifierad anläggning.',
    }
  }

  const readiness = await checkSupplierSwitchReadiness({
    companyId: readinessCompanyId,
    customerId: row.customer_id ?? input.customerId,
    siteId: readinessSiteId,
    switchRequestId: input.switchRequestId,
    requestedStartDate: row.requested_start_date ?? null,
    // Manual/admin dispatch: normal-priority data gaps (current supplier,
    // move-in date) warn instead of block; critical gaps still block.
    treatNormalIssuesAsBlockers: false,
    environment,
    actorUserId: input.actorUserId,
  })
  await persistSwitchReadinessSnapshot({
    switchRequestId: input.switchRequestId,
    companyId: readinessCompanyId,
    snapshot: readiness.readinessSnapshot,
  }).catch(() => undefined)
  if (!readiness.ready) {
    return {
      ok: false,
      preflight,
      decision,
      readiness,
      message:
        readiness.blockers[0]?.message ?? 'Leverantörsbytet är inte redo att skickas.',
    }
  }

  const basis = await ensureSwitchSendBasis({
    companyId: readinessCompanyId, switchRequestId: input.switchRequestId, actorUserId: input.actorUserId, environment,
  })
  if (!basis.ok) {
    return { ok: false, preflight, decision, readiness: { ready: false, blockers: basis.blockers }, message: basis.blockers[0].message }
  }

  const key = buildBusinessActionIdempotencyKey({
    companyId: preflight.companyId,
    action: decision.operation,
    customerId: input.customerId,
    siteId: preflight.siteId,
    meteringPointId: preflight.meteringPointId,
    switchRequestId: input.switchRequestId,
    explicitKey: input.idempotencyKey,
  })
  const idempotency = await acquireBusinessActionIdempotencyKey({
    companyId: preflight.companyId,
    actorUserId: input.actorUserId,
    action: decision.operation,
    key,
    metadata: { switchRequestId: input.switchRequestId },
  })

  // The key alone never proves a dispatch. Without a message on the request the
  // earlier run failed, and one new run continues it. The database still allows
  // a single open outbound, intent, message and queue entry for the request.
  const resumed = !idempotency.acquired && !row.outbound_z03_message_id
    && await resumeBusinessActionIdempotencyKey({ companyId: preflight.companyId, key, actorUserId: input.actorUserId })
  if (!idempotency.acquired && !resumed) {
    const receipt = await readSupplierSwitchDispatchReceipt({ companyId: readinessCompanyId, customerId: input.customerId,
      siteId: readinessSiteId, meteringPointId: row.metering_point_id ?? preflight.meteringPointId ?? '',
      switchRequestId: input.switchRequestId, actorUserId: input.actorUserId })
    if (!receipt) throw new Error('supplier_switch_queue_commit_unconfirmed')
    return { ok: true, preflight, decision, duplicate: true, dispatchReceipt: receipt,
      message: receipt.state === 'accepted' ? 'Transportacceptans finns för det ursprungliga meddelandet.'
        : receipt.state === 'in_progress' ? 'Utskicket för det ursprungliga meddelandet pågår.' : 'Leverantörsbytet är redan köat.' }
  }

  let message: Awaited<ReturnType<typeof prepareAndQueueEdielZ03>>
  try {
    await closeLeftoverTestOutbound({ companyId: readinessCompanyId, switchRequestId: input.switchRequestId, actorUserId: input.actorUserId, environment })
    message = await prepareAndQueueEdielZ03({
      actorUserId: input.actorUserId,
      switchRequestId: input.switchRequestId,
      environment,
    })
  } catch (error) {
    // Best effort: a key that could not be marked is resumed when its lease has run out.
    await markBusinessActionIdempotencyKeyFailed({ companyId: preflight.companyId, key }).catch(() => undefined)
    throw error
  }

  return { ok: true, preflight, decision, message }
}
