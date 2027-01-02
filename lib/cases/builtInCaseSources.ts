import 'server-only'
import { infoRequestProcessQueueState } from '@/lib/customer-operations/infoRequestProcessQueue'
import {
  ACTIVE_SUPPLY_END_TASK_STATUSES, SUPPLY_END_TASK_REVIEW_COPY, SUPPLY_END_TASK_TYPE, SUPPLY_END_TASK_UNVERIFIED_COPY, readSupplyEndTaskReviewIds,
} from '@/lib/admin/supplyEndTaskReview'
import { readAllRows } from '@/lib/db/completeRead'
import { EDIEL_PROCESS_PROJECTION_LIMIT, readEdielProcessNextActions, type EdielProcessNextAction } from '@/lib/ediel/operations/processNextAction'
import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { CaseSourceRow, CaseSourceScope } from './caseSources'

type InfoRequest = { id: string; company_id: string; customer_id: string; site_id: string | null; grid_owner_id: string | null; status: string
  ediel_message_id: string | null; created_at: string; updated_at: string }
type SupplyEndTask = { id: string; company_id: string; customer_id: string | null; due_at: string | null; status: string; created_at: string; updated_at: string }

/** Besluten för bolagets väntande begäran. Hela bolagets bevakning läses på en gång, i stället för en fråga per rad. */
async function decisionsFor(scope: CaseSourceScope, companyId: string, messageIds: string[]): Promise<Map<string, EdielProcessNextAction>> {
  const found = new Map<string, EdielProcessNextAction>()
  if (messageIds.length === 0) return found
  const evaluatedAt = new Date().toISOString()
  const access = { canRead: true, canReview: false, canPrepare: false }
  for (const environment of ['test', 'production'] as const) {
    const input = { companyId, actorUserId: scope.actorUserId, environment, evaluatedAt, access }
    const all = await readEdielProcessNextActions(input)
    for (const id of messageIds) { const decision = all.get(id); if (decision) found.set(id, decision) }
    // Bolagets bevakning är avkortad vid gränsen. Då läses de som saknas var för sig.
    const missing = all.size >= EDIEL_PROCESS_PROJECTION_LIMIT ? messageIds.filter(id => !found.has(id)) : []
    for (let offset = 0; offset < missing.length; offset += EDIEL_PROCESS_PROJECTION_LIMIT) {
      for (const [id, decision] of await readEdielProcessNextActions({ ...input, messageIds: missing.slice(offset, offset + EDIEL_PROCESS_PROJECTION_LIMIT) })) found.set(id, decision)
    }
  }
  return found
}

/** OPS-02: en skickad begäran väntar bara om processbeslutet säger det. Annars ska någon titta på den. */
export async function processDecisionCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  const supabase = await createSupabaseServerClient()
  const requests = await readAllRows<InfoRequest>((from, to) => {
    let query = supabase.from('customer_info_requests')
      .select('id,company_id,customer_id,site_id,grid_owner_id,status,ediel_message_id,created_at,updated_at')
      .in('status', ['sent', 'waiting_response', 'sent_to_grid_owner', 'waiting_for_contrl', 'waiting_for_aperak', 'waiting_for_z02', 'z02_received'])
    if (scope.companyId) query = query.eq('company_id', scope.companyId)
    if (scope.customerId) query = query.eq('customer_id', scope.customerId)
    return query.order('id').range(from, to)
  })
  const byCompany = Map.groupBy(requests, request => request.company_id)
  const rows = await mapWithConcurrency([...byCompany], 1, async ([companyId, own]) => {
    const processDecisions = await decisionsFor(scope, companyId, own.flatMap(request => request.ediel_message_id ? [request.ediel_message_id] : []))
    return own.flatMap((request): CaseSourceRow[] => {
      const state = infoRequestProcessQueueState({ status: request.status, edielMessageId: request.ediel_message_id, processDecisions })
      if (!state || state.status === 'process_waiting') return []
      const answered = state.status === 'process_response_received'
      return [{
        id: request.id, type: 'anlaggning', companyId, customerId: request.customer_id, gridOwnerId: request.grid_owner_id,
        title: 'Uppgiftsbegäran', tab: 'atgard',
        status: answered ? 'Svar har kommit' : state.status === 'process_decision_missing' ? 'Behöver kontrolleras' : 'Behöver åtgärd',
        step: answered ? 'Granska svaret och gå vidare.' : 'Kontrollera om begäran har kommit fram och om svar saknas.',
        who: 'Handläggare', priority: state.priority ?? 'normal', reason: state.description,
        createdAt: request.created_at, updatedAt: request.updated_at, resolvedAt: null,
        href: `/admin/customers/${request.customer_id}?tab=data-requests`, replaces: [`customer_info_requests:${request.id}`],
      }]
    })
  })
  return rows.flat()
}

/** En påbörjad slutfaktura kräver åtgärd igen när leveransslutet inte längre kan bekräftas. */
export async function supplyEndCases(scope: CaseSourceScope): Promise<CaseSourceRow[]> {
  const supabase = await createSupabaseServerClient()
  const tasks = await readAllRows<SupplyEndTask>((from, to) => {
    let query = supabase.from('customer_operation_tasks').select('id,company_id,customer_id,due_at,status,created_at,updated_at')
      .eq('task_type', SUPPLY_END_TASK_TYPE).in('status', ACTIVE_SUPPLY_END_TASK_STATUSES)
    if (scope.companyId) query = query.eq('company_id', scope.companyId)
    if (scope.customerId) query = query.eq('customer_id', scope.customerId)
    return query.order('id').range(from, to)
  })
  const review = await readSupplyEndTaskReviewIds(supabase, scope.companyId, tasks.flatMap(task => task.customer_id
    ? [{ id: task.id, companyId: task.company_id, customerId: task.customer_id, isSupplyEndTask: true }] : []), ACTIVE_SUPPLY_END_TASK_STATUSES)
  return tasks.flatMap((task): CaseSourceRow[] => {
    const copy = review.taskIds.has(task.id) ? SUPPLY_END_TASK_REVIEW_COPY : review.unverifiedTaskIds.has(task.id) ? SUPPLY_END_TASK_UNVERIFIED_COPY : null
    if (!copy) return []
    return [{
      id: task.id, type: 'faktura', kind: SUPPLY_END_TASK_TYPE, dueAt: task.due_at, companyId: task.company_id, customerId: task.customer_id, gridOwnerId: null, title: copy.title, tab: 'atgard',
      status: 'Behöver åtgärd', step: 'Kontrollera leveransen och underlaget innan slutfaktureringen fortsätter.', who: 'Handläggare', priority: 'high',
      reason: null, createdAt: task.created_at, updatedAt: task.updated_at, resolvedAt: null,
      href: `/admin/operations/tasks?taskId=${task.id}`, replaces: [`customer_operation_tasks:${task.id}`],
    }]
  })
}
