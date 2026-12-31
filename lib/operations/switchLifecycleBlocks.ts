import type { SupabaseClient } from '@supabase/supabase-js'
import type { CustomerCaseRow, CustomerCaseType } from '@/lib/customer-cases/types'
import type { SupplierSwitchRequestRow, SupplierSwitchRequestStatus } from '@/lib/operations/types'
import { isUuid } from '@/lib/validation/uuid'
import { withVerifiedWithdrawalScope } from '@/lib/operations/withdrawalScope'

type LifecycleDecisionType = 'withdrawal' | 'cancelled' | 'rejected'

export type SwitchLifecycleBlock = {
  source: 'customer_lifecycle_decision' | 'customer_operation_task' | 'customer_case'
  id: string
  companyId: string | null
  customerId: string
  siteId: string | null
  meteringPointId: string | null
  contractId?: string | null
  decisionType: LifecycleDecisionType
  title: string
  reason: string
  createdAt: string | null
}

const BLOCKING_CASE_TYPES = new Set<CustomerCaseType>([
  'withdrawal',
  'rejected_customer',
  'onboarding_aborted',
  'supplier_switch_aborted',
  'binding_period_too_long',
  'incorrect_identity',
  'incorrect_site_data',
  'missing_authorization',
  'credit_risk',
  'technical_blocker',
  // G2-TVIST: anmälan (Z03, Z09D) skickas inte medan avtalets giltighet är tvistig
  // (EIFS 2025:1 s. 19; Elmarknadshandboken 26B s. 197). Eget spärrbegrepp.
  'contract_validity_disputed',
])


const BLOCKING_TASK_TYPES = new Set<string>([
  'customer_withdrawal_followup',
  'customer_rejected_followup',
  'supplier_switch_aborted',
  'missing_authorization',
  'customer_intake_missing_data',
  'duplicate_review',
  'billing_export_blocker',
  'external_contract_intake_review',
])

function lifecycleDecisionTypeForTask(taskType: string | null | undefined): LifecycleDecisionType | null {
  if (taskType === 'customer_withdrawal_followup') return 'withdrawal'
  if (taskType === 'supplier_switch_aborted') return 'cancelled'
  if (BLOCKING_TASK_TYPES.has(String(taskType ?? ''))) return 'rejected'
  return null
}

export const OPEN_SUPPLIER_SWITCH_STATUSES: SupplierSwitchRequestStatus[] = [
  'draft',
  'queued',
  // Z03 är renderat och bundet till bytet; indexen för öppna byten räknar det som öppet.
  'prepared',
  'submitted',
  'accepted',
  'cancellation_requested',
  'cancellation_sent',
  'manual_followup_required',
]

const TERMINAL_SUPPLIER_SWITCH_STATUSES = new Set<string>([
  'completed',
  'rejected',
  'failed',
  'cancelled_before_start',
])

function databaseShapeMissing(error: unknown): boolean {
  const maybe = error as { code?: string; message?: string } | null
  return Boolean(
    maybe &&
      (maybe.code === '42P01' ||
        maybe.code === '42703' ||
        maybe.code === 'PGRST205' ||
        /does not exist|schema cache|relation .* does not exist|column .* does not exist/i.test(
          maybe.message ?? ''
        ))
  )
}

type SwitchLifecycleTarget = {
  companyId?: string | null
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  contractId?: string | null
}

function exactScopeId(value: string | null | undefined): string | null {
  return value && isUuid(value) ? value.trim().toLowerCase() : null
}

function scopeMatches(
  block: Pick<SwitchLifecycleBlock, 'contractId' | 'siteId' | 'meteringPointId'>,
  target: Pick<SwitchLifecycleTarget, 'contractId' | 'siteId' | 'meteringPointId'>,
) {
  if (block.contractId) return block.contractId === (target.contractId ?? null)
  if (block.meteringPointId) return block.meteringPointId === (target.meteringPointId ?? null)
  if (block.siteId) return block.siteId === (target.siteId ?? null)
  return true
}

function statusAfterLifecycleBlock(params: {
  requestStatus: string
  block: Pick<SwitchLifecycleBlock, 'decisionType'>
}): SupplierSwitchRequestStatus {
  if (TERMINAL_SUPPLIER_SWITCH_STATUSES.has(params.requestStatus)) {
    return params.requestStatus as SupplierSwitchRequestStatus
  }

  if (params.requestStatus === 'draft' || params.requestStatus === 'queued') {
    return 'cancelled_before_start'
  }

  if (params.block.decisionType === 'withdrawal' || params.block.decisionType === 'cancelled') {
    return 'cancellation_requested'
  }

  return 'manual_followup_required'
}

export function isSwitchBlockingCaseType(caseType: string | null | undefined): boolean {
  return BLOCKING_CASE_TYPES.has(String(caseType ?? '') as CustomerCaseType)
}

export function lifecycleDecisionTypeForCase(caseType: string | null | undefined): LifecycleDecisionType | null {
  if (caseType === 'withdrawal') return 'withdrawal'
  if (caseType === 'onboarding_aborted' || caseType === 'supplier_switch_aborted') return 'cancelled'
  if (isSwitchBlockingCaseType(caseType)) return 'rejected'
  return null
}

type StoredWithdrawal = Pick<CustomerCaseRow, 'id' | 'case_type' | 'customer_contract_id' | 'status' | 'source' | 'metadata' | 'created_at'> & { withdrawal_possible: boolean | null }

/** Samma regel som databasens withdrawal_active_v1 och withdrawal_since_v1: ett makulerat ärende stoppar inget,
 * och ett avtal som kunden tecknar efter ångern berörs inte. Kan ärendet inte läsas ligger stoppet kvar. */
async function withdrawalReleases(supabase: SupabaseClient, caseId: string | null, companyId: string | null | undefined, customerId: string,
  target: Pick<SwitchLifecycleTarget, 'contractId' | 'meteringPointId'>): Promise<boolean> {
  if (!caseId || !companyId) return false
  const { data, error } = await supabase.from('customer_cases')
    .select('id, case_type, customer_contract_id, status, withdrawal_possible, source, metadata, created_at')
    .eq('company_id', companyId).eq('id', caseId).limit(1)
  if (error) throw error
  const row = (data as StoredWithdrawal[] | null)?.[0]
  if (!row || row.case_type !== 'withdrawal') return false
  if (row.source === 'customer_portal_withdrawal_v1') {
    if (!row.customer_contract_id) return false
    const { data: open, error: openError } = await supabase.from('customer_legal_records').select('id')
      .eq('company_id', companyId).eq('contract_id', row.customer_contract_id).eq('kind', 'withdrawal_request').is('closed_at', null).limit(1)
    if (openError) throw openError
    if (!open?.length) return true
  } else if (row.status === 'cancelled' || ((row.status === 'resolved' || row.status === 'closed') && row.withdrawal_possible === false)) return true
  if (row.customer_contract_id) return false

  const stop = (row.metadata as { switchStop?: { at?: unknown } } | null)?.switchStop?.at
  const since = typeof stop === 'string' && Number.isFinite(Date.parse(stop)) ? stop : row.created_at
  return since ? hasLaterAgreement(supabase, companyId, customerId, since, target) : false
}

/** Har kunden tecknat avtalet efter den här tiden? */
async function hasLaterAgreement(supabase: SupabaseClient, companyId: string, customerId: string, since: string,
  target: Pick<SwitchLifecycleTarget, 'contractId' | 'meteringPointId'>): Promise<boolean> {
  let later = supabase.from('customer_contracts').select('id').eq('company_id', companyId).gt('created_at', since)
  if (target.contractId) later = later.eq('id', target.contractId)
  else {
    // Avtalet är inte valt än. Det nya avtalet släpper kontrollen här, och det valda avtalet prövas sedan för sig.
    later = later.eq('customer_id', customerId)
    if (target.meteringPointId) later = later.or(`metering_point_id.is.null,metering_point_id.eq.${target.meteringPointId}`)
  }
  const { data: agreements, error: agreementError } = await later.limit(1)
  if (agreementError) throw agreementError
  return Boolean(agreements?.length)
}

/** Ett ångerärende utan avtal sparar plats från kundens senaste byte. Omfattningen är den som handläggaren valde. */
function withdrawalScope(caseRow: CustomerCaseRow) {
  if (caseRow.case_type !== 'withdrawal' || caseRow.customer_contract_id) return null
  const { scopeType, scopeId } = (caseRow.metadata ?? {}) as Record<string, unknown>
  // Ett val utan giltigt id är inget val: då gäller ångern hela kunden (withdrawalScope.ts och databasens withdrawal_place_v1).
  const id = exactScopeId(typeof scopeId === 'string' ? scopeId : null)
  if ((scopeType === 'site' || scopeType === 'metering_point') && id) return { type: scopeType, id } as const
  return { type: 'customer', id: null } as const
}

export async function createLifecycleDecisionFromCase(
  supabase: SupabaseClient,
  registeredCase: CustomerCaseRow,
  actorUserId: string | null
): Promise<string | null> {
  const caseRow = await withVerifiedWithdrawalScope(supabase, registeredCase)
  const decisionType = lifecycleDecisionTypeForCase(caseRow.case_type)
  if (!decisionType) return null

  // Kundens ånger gäller bara det berörda avtalet, även när flera avtal delar mätpunkt.
  const agreementOnly = caseRow.case_type === 'withdrawal' ? caseRow.customer_contract_id : null
  const chosen = withdrawalScope(caseRow)
  const scopeType = chosen ? chosen.type : agreementOnly ? 'contract' : caseRow.metering_point_id
    ? 'metering_point'
    : caseRow.site_id
      ? 'site'
      : caseRow.customer_contract_id
        ? 'contract'
        : 'customer'
  const scopeId = chosen ? chosen.id :
    agreementOnly ??
    caseRow.metering_point_id ??
    caseRow.site_id ??
    caseRow.customer_contract_id ??
    null

  const { data: existing, error: existingError } = await supabase
    .from('customer_lifecycle_decisions')
    .select('id')
    .eq('company_id', caseRow.company_id)
    .eq('customer_id', caseRow.customer_id)
    .eq('decision_type', decisionType)
    .eq('scope_type', scopeType)
    .eq('reason', `Kundärende ${caseRow.id}: ${caseRow.title}`)
    .limit(1)
    .maybeSingle()

  if (existingError) {
    if (databaseShapeMissing(existingError)) return null
    throw existingError
  }

  if (existing?.id) return String(existing.id)

  const { data, error } = await supabase
    .from('customer_lifecycle_decisions')
    .insert({
      company_id: caseRow.company_id,
      customer_id: caseRow.customer_id,
      decision_type: decisionType,
      scope_type: scopeType,
      scope_id: scopeId,
      reason: `Kundärende ${caseRow.id}: ${caseRow.title}`,
      billing_blocked: true,
      received_at: caseRow.withdrawal_requested_at ?? caseRow.created_at,
      received_channel: typeof caseRow.metadata?.receivedChannel === 'string' ? caseRow.metadata.receivedChannel : null,
      notes: typeof caseRow.metadata?.notes === 'string' ? caseRow.metadata.notes : null,
      source_customer_case_id: caseRow.id,
      created_by: actorUserId,
    })
    .select('id')
    .single()

  if (error) {
    if (databaseShapeMissing(error)) return null
    throw error
  }

  return data?.id ? String(data.id) : null
}

export async function findActiveSwitchLifecycleBlock(
  supabase: SupabaseClient,
  params: SwitchLifecycleTarget,
): Promise<SwitchLifecycleBlock | null> {
  const target = {
    contractId: exactScopeId(params.contractId),
    siteId: exactScopeId(params.siteId),
    meteringPointId: exactScopeId(params.meteringPointId),
  }
  // Legacy rows without a scope ID cannot be tied to one object; they remain
  // customer-wide holds and must be selected before the row limit (#1171).
  const scopedDecisionFilters = ['scope_type.eq.customer', 'scope_id.is.null']
  const exactScopes = [
    ['contract', target.contractId],
    ['site', target.siteId],
    ['metering_point', target.meteringPointId],
  ] as const
  for (const [scopeType, scopeId] of exactScopes) {
    if (scopeId) scopedDecisionFilters.push(`and(scope_type.eq.${scopeType},scope_id.eq.${scopeId})`)
  }

  try {
    let decisionQuery = supabase
      .from('customer_lifecycle_decisions')
      .select('id, company_id, customer_id, decision_type, scope_type, scope_id, reason, created_at, source_customer_case_id')
      .eq('customer_id', params.customerId)
      .in('decision_type', ['withdrawal', 'cancelled', 'rejected'])
      .or(scopedDecisionFilters.join(','))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200)

    if (params.companyId) decisionQuery = decisionQuery.eq('company_id', params.companyId)

    const { data: decisions, error } = await decisionQuery
    if (error) {
      if (!databaseShapeMissing(error)) throw error
    } else {
      for (const row of decisions ?? []) {
        const scopeType = row.scope_type
        const legacyUnscoped = row.scope_id === null || row.scope_id === undefined
        const scopeId = legacyUnscoped ? null : exactScopeId(typeof row.scope_id === 'string' ? row.scope_id : null)
        if (scopeType !== 'customer' && !legacyUnscoped && (!scopeId || !exactScopes.some(([type]) => type === scopeType))) continue
        const block: SwitchLifecycleBlock = {
          source: 'customer_lifecycle_decision',
          id: String(row.id),
          companyId: row.company_id ? String(row.company_id) : null,
          customerId: String(row.customer_id),
          contractId: scopeType === 'contract' ? scopeId : null,
          siteId: scopeType === 'site' ? scopeId : null,
          meteringPointId: scopeType === 'metering_point' ? scopeId : null,
          decisionType: row.decision_type === 'withdrawal' ? 'withdrawal' : row.decision_type === 'cancelled' ? 'cancelled' : 'rejected',
          title: row.decision_type === 'withdrawal' ? 'Ånger registrerad' : row.decision_type === 'cancelled' ? 'Process avbruten' : 'Kund nekad/blockerad',
          reason: String(row.reason ?? 'Kundens livscykel blockerar leverantörsbyte.'),
          createdAt: row.created_at ? String(row.created_at) : null,
        }

        if (!scopeMatches(block, target)) continue
        if (block.decisionType === 'withdrawal' && await withdrawalReleases(supabase,
          exactScopeId(row.source_customer_case_id as string | null | undefined), params.companyId, params.customerId, target)) continue
        return block
      }
    }
  } catch (error) {
    if (!databaseShapeMissing(error)) throw error
  }

  // Portal withdrawals are scoped to one agreement, even on a shared meter.
  // Closing a task is not a decision on the legal request. Check the linked
  // record even for a completed task, as the switch trigger does.
  if (params.companyId && target.contractId) {
    const { data: tasks, error: taskError } = await supabase
      .from('customer_operation_tasks')
      .select('id, company_id, customer_id, task_type, title, description, metadata, created_at')
      .eq('company_id', params.companyId)
      .eq('customer_id', params.customerId)
      .eq('task_type', 'portal_contract_withdrawal_review')
      .eq('metadata->>contractId', target.contractId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
    if (taskError && !databaseShapeMissing(taskError)) throw taskError

    const task = tasks?.[0]
    const metadata = (task?.metadata ?? {}) as Record<string, unknown>
    const legalId = exactScopeId(typeof metadata.legalRecordId === 'string' ? metadata.legalRecordId : null)
    if (task && legalId && metadata.contractId === target.contractId && task.task_type === 'portal_contract_withdrawal_review') {
      // The portal trigger verifies any merge and puts the task on the
      // primary card. Its legal record still belongs to the original card.
      const { data: records, error: recordError } = await supabase
        .from('customer_legal_records')
        .select('id')
        .eq('company_id', params.companyId)
        .eq('contract_id', target.contractId)
        .eq('id', legalId)
        .eq('kind', 'withdrawal_request')
        .eq('details->>channel', 'portal')
        .is('closed_at', null)
        .limit(1)
      if (recordError) throw recordError
      if (records?.[0]?.id === legalId) {
        return {
          source: 'customer_operation_task',
          id: String(task.id),
          companyId: String(task.company_id),
          customerId: String(task.customer_id),
          contractId: target.contractId,
          siteId: null,
          meteringPointId: null,
          decisionType: 'withdrawal',
          title: String(task.title ?? 'Pröva kundens ånger'),
          reason: String(task.description ?? 'Kunden har begärt att få ångra avtalet på Mina sidor.'),
          createdAt: task.created_at ? String(task.created_at) : null,
        }
      }
    }
  }

  // Scope before the row limit: a metering-point task uses its point even when a
  // site is also stored, so newer wrong-object tasks cannot hide an older hold.
  const taskScopes = ['and(metering_point_id.is.null,site_id.is.null)']
  if (target.siteId) taskScopes.push(`and(metering_point_id.is.null,site_id.eq.${target.siteId})`)
  if (target.meteringPointId) taskScopes.push(`metering_point_id.eq.${target.meteringPointId}`)

  try {
    let taskQuery = supabase
      .from('customer_operation_tasks')
      .select('id, company_id, customer_id, site_id, metering_point_id, task_type, title, description, metadata, created_at')
      .eq('customer_id', params.customerId)
      .in('task_type', Array.from(BLOCKING_TASK_TYPES))
      .in('status', ['open', 'in_progress', 'blocked'])
      .or(taskScopes.join(','))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(20)

    if (params.companyId) taskQuery = taskQuery.eq('company_id', params.companyId)

    const { data: tasks, error } = await taskQuery
    if (error) {
      if (!databaseShapeMissing(error)) throw error
      return null
    }

    for (const row of tasks ?? []) {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>
      const decisionType = lifecycleDecisionTypeForTask(row.task_type)
      if (!decisionType) continue

      const block: SwitchLifecycleBlock = {
        source: 'customer_operation_task',
        id: String(row.id),
        companyId: row.company_id ? String(row.company_id) : null,
        customerId: String(row.customer_id),
        // Uppföljningen av en ånger sparar avtalet i sin omfattning. Då gäller den bara det avtalet.
        contractId: decisionType === 'withdrawal' && metadata.scopeType === 'contract'
          ? exactScopeId(typeof metadata.scopeId === 'string' ? metadata.scopeId : null) : null,
        siteId: row.site_id ? String(row.site_id) : null,
        meteringPointId: row.metering_point_id ? String(row.metering_point_id) : null,
        decisionType,
        title: String(row.title ?? 'Driftuppgift blockerar leverantörsbyte'),
        reason:
          String(metadata.reasonCategory ?? '').trim() ||
          String(row.description ?? '').trim() ||
          'Öppen driftuppgift blockerar leverantörsbyte.',
        createdAt: row.created_at ? String(row.created_at) : null,
      }

      if (!scopeMatches(block, target)) continue
      // Samma regel som för ångern: ett avtal som kunden tecknar efteråt berörs inte.
      if (decisionType === 'withdrawal' && !block.contractId && params.companyId && block.createdAt
        && await hasLaterAgreement(supabase, params.companyId, params.customerId, block.createdAt, target)) continue
      return block
    }
  } catch (error) {
    if (!databaseShapeMissing(error)) throw error
  }

  return null
}

export async function assertNoActiveSwitchLifecycleBlock(
  supabase: SupabaseClient,
  params: SwitchLifecycleTarget,
): Promise<void> {
  const block = await findActiveSwitchLifecycleBlock(supabase, params)
  if (!block) return

  throw new Error(
    `Leverantörsbyte är blockerat/pausat: ${block.title}. Orsak: ${block.reason}`
  )
}

export async function pauseOpenSupplierSwitchesForLifecycleBlock(
  supabase: SupabaseClient,
  params: {
    block: SwitchLifecycleBlock
    actorUserId: string | null
    customerCaseId?: string | null
  }
): Promise<{ paused: number; requestIds: string[] }> {
  // Databasen stoppar alla berörda osända byten när ångerärendet sparas och öppnar ett ärende om återtag
  // för varje sänt byte. Ett sänt byte ändras aldrig här, annars går det inte att återta.
  if (params.block.decisionType === 'withdrawal') return { paused: 0, requestIds: [] }

  let query = supabase
    .from('supplier_switch_requests')
    .select('*')
    .eq('customer_id', params.block.customerId)
    .in('status', OPEN_SUPPLIER_SWITCH_STATUSES)

  if (params.block.companyId) query = query.eq('company_id', params.block.companyId)
  if (params.block.siteId) query = query.eq('site_id', params.block.siteId)
  if (params.block.meteringPointId) query = query.eq('metering_point_id', params.block.meteringPointId)

  const { data, error } = await query
  if (error) {
    if (databaseShapeMissing(error)) return { paused: 0, requestIds: [] }
    throw error
  }

  const rows = (data ?? []) as SupplierSwitchRequestRow[]
  const now = new Date().toISOString()
  const pausedRequestIds: string[] = []

  for (const request of rows) {
    const nextStatus = statusAfterLifecycleBlock({
      requestStatus: request.status,
      block: params.block,
    })

    const patch: Record<string, unknown> = {
      status: nextStatus,
      failure_reason: `${params.block.title}: ${params.block.reason}`,
      pause_reason: `${params.block.title}: ${params.block.reason}`,
      paused_at: now,
      paused_by: params.actorUserId,
      lifecycle_block_source: params.block.source,
      lifecycle_block_id: params.block.id,
      lifecycle_blocked: true,
      updated_by: params.actorUserId,
      updated_at: now,
    }

    // Ett bekräftat byte som behöver en handläggare har inte misslyckats.
    const confirmed = request.status === 'accepted' || Boolean(request.confirmed_start_date)
    if (!confirmed && (nextStatus === 'cancelled_before_start' || nextStatus === 'manual_followup_required')) {
      patch.failed_at = now
    }

    const { updated_at: _ignoredUpdatedAt, ...rpcPatch } = patch
    void _ignoredUpdatedAt
    // Status change and its lifecycle event are written in one transaction.
    const { error: transitionError } = await supabase.rpc('gridex_transition_supplier_switch_v1', {
      p_company_id: request.company_id,
      p_request_id: request.id,
      p_patch: rpcPatch,
      p_event: {
        event_type: 'lifecycle_blocked',
        event_status: nextStatus,
        message:
          nextStatus === 'cancellation_requested'
            ? 'Leverantörsbytet är pausat och behöver annullering mot nätägare.'
            : 'Leverantörsbytet är stoppat innan fortsatt handläggning.',
        payload: {
          lifecycleBlock: params.block,
          customerTaskId: params.customerCaseId ?? null,
          previousStatus: request.status,
          nextStatus,
        },
        created_by: params.actorUserId,
      },
    })
    if (transitionError) throw transitionError

    pausedRequestIds.push(request.id)
  }

  return { paused: pausedRequestIds.length, requestIds: pausedRequestIds }
}

export function switchLifecycleBlockFromCase(caseRow: CustomerCaseRow): SwitchLifecycleBlock | null {
  const decisionType = lifecycleDecisionTypeForCase(caseRow.case_type)
  if (!decisionType) return null
  const chosen = withdrawalScope(caseRow)

  return {
    source: 'customer_case',
    id: caseRow.id,
    companyId: caseRow.company_id,
    customerId: caseRow.customer_id,
    contractId: caseRow.case_type === 'withdrawal' ? caseRow.customer_contract_id : null,
    siteId: chosen ? (chosen.type === 'site' ? chosen.id : null) : caseRow.site_id,
    meteringPointId: chosen ? (chosen.type === 'metering_point' ? chosen.id : null) : caseRow.metering_point_id,
    decisionType,
    title: caseRow.case_type === 'withdrawal' ? 'Ånger registrerad' : caseRow.case_type === 'onboarding_aborted' || caseRow.case_type === 'supplier_switch_aborted' ? 'Process avbruten' : caseRow.case_type === 'contract_validity_disputed' ? 'Tvist om avtalets giltighet' : 'Kund nekad/blockerad',
    reason: caseRow.reason_category ?? caseRow.description ?? caseRow.title,
    createdAt: caseRow.created_at,
  }
}
