// QB23: the operator task of a renewal notice that cannot go out automatically (no agreed
// e-mail channel, unknown follow-on terms, content that needs review, or a sender that is still
// unverified five days before the legal deadline). Same pattern as main's
// contract_end_notice_manual task (lib/customer-legal/contractEndNotices.ts): a deterministic
// UUIDv8 primary key, so a crash between creating the task and recording the notice never
// creates a second task or resets the operator's work.
import { createHash } from 'node:crypto'
import { contractEndNoticeBasis } from '@/lib/customer-legal/records'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmDayEndUtc } from '@/lib/time/stockholm'
import type { ContractNoticeKind } from './types'
import { noticeReasonText } from './verdict'

export const CONTRACT_NOTICE_TASK_TYPE = 'contract_renewal_notice_manual'
/** Main's task for a fixed-term contract's 11 § notice; staff send the prepared notice from it. */
export const CONTRACT_END_NOTICE_TASK_TYPE = 'contract_end_notice_manual'
export const CONTRACT_RENEWAL_ADMIN_PATH = '/admin/contracts/forlangningar'

const OPEN_STATUSES = ['open', 'in_progress', 'blocked']

export function contractNoticeTaskId(input: { companyId: string; customerId: string; contractId: string; kind: ContractNoticeKind; termEndOn: string }): string {
  const digest = createHash('sha256').update(JSON.stringify([
    CONTRACT_NOTICE_TASK_TYPE, input.companyId, input.customerId, input.contractId, input.kind, input.termEndOn,
  ])).digest()
  digest[6] = (digest[6] & 15) | 128
  digest[8] = (digest[8] & 63) | 128
  const hex = digest.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

const KIND_TITLES: Record<ContractNoticeKind, string> = {
  binding_end_notice: 'Skicka information inför bindningstidens slut',
  renewal_confirmation: 'Skicka besked om att avtalet fortsätter efter bindningstiden',
  term_end_reminder: 'Påminnelse inför avtalets slut',
  fixed_term_end_notice: 'Skicka information inför avtalets slut',
}

export type ContractNoticeTaskInput = {
  companyId: string
  customerId: string
  contractId: string
  kind: ContractNoticeKind
  termEndOn: string
  dueBy: string
  today: string
  status: 'manual_review_required' | 'manual_post_required'
  reasons: readonly string[]
  /** The notice's facts when they are complete (lib/contract-renewals/facts.ts), for the operator. */
  variables?: Record<string, string> | null
}

/** The task's Swedish text: what to do, by when, why, and the prepared facts. */
export function contractNoticeTaskDescription(input: ContractNoticeTaskInput): string {
  const lines = [
    input.status === 'manual_post_required'
      ? `Skicka beskedet per brev senast ${input.dueBy} och registrera utskicket på sidan Förlängningar (${CONTRACT_RENEWAL_ADMIN_PATH}).`
      : `Kontrollera uppgifterna och skicka beskedet senast ${input.dueBy} från sidan Förlängningar (${CONTRACT_RENEWAL_ADMIN_PATH}), eller per brev.`,
    `Varför det inte skickades automatiskt: ${noticeReasonText(input.reasons)}.`,
    'Beskedet får inte innehålla marknadsföring.',
  ]
  const facts = input.variables
  if (facts) {
    lines.push(
      `Slutdatum: ${facts.term_end_date}.`,
      `Avtalsform: ${facts.contract_form_text}`,
      `Bindningstid: ${facts.binding_text}`,
      `Uppsägningstid: ${facts.notice_period_text}`,
      `Pris efter bindningstiden: ${facts.price_after_term}`,
      `Vad händer sedan: ${facts.after_term_text}`,
      facts.termination_text,
      // A letter carries the same summary as the e-mail, apart from the rest of the text.
      `Avtalssammanfattning att ta med: ${facts.terms_summary_text.split('\n').join(' ')}`,
    )
  }
  return lines.join(' ')
}

type TaskRow = { customer_id: string | null; task_type: string; status: string; metadata: Record<string, unknown> | null }
type Lookup = { eq(column: 'id', id: string): { maybeSingle(): PromiseLike<{ data: TaskRow | null; error: unknown }> } }
type Updatable = { eq(column: string, value: unknown): Updatable; in(column: string, values: unknown[]): PromiseLike<{ error: unknown }> }

/** Creates the notice's task, or refreshes the text of the same open task. Returns its id. */
export async function ensureContractNoticeTask(input: ContractNoticeTaskInput): Promise<string> {
  const id = contractNoticeTaskId(input)
  const tasks = tenantDb(input.companyId).from('customer_operation_tasks')
  const metadata = {
    contract_id: input.contractId,
    kind: input.kind,
    term_end_on: input.termEndOn,
    due_by: input.dueBy,
    notice_status: input.status,
    reasons: [...input.reasons],
    rule: 'QB23',
    legal_basis: contractEndNoticeBasis(input.today),
    dispatch_verified: false,
  }
  const description = contractNoticeTaskDescription(input)
  const { error } = await (tasks.insert({
    id,
    customer_id: input.customerId,
    task_type: CONTRACT_NOTICE_TASK_TYPE,
    status: 'open',
    priority: input.status === 'manual_post_required' ? 'high' : 'normal',
    title: KIND_TITLES[input.kind],
    description,
    due_at: stockholmDayEndUtc(input.dueBy).toISOString(),
    metadata,
  }) as PromiseLike<{ error: { code?: string } | null }>)
  if (!error) return id
  if (error.code !== '23505') throw error
  const existing = await (tasks.select('customer_id,task_type,status,metadata') as Lookup).eq('id', id).maybeSingle()
  const task = existing.data
  if (existing.error || !task || task.customer_id !== input.customerId || task.task_type !== CONTRACT_NOTICE_TASK_TYPE ||
    task.metadata?.contract_id !== input.contractId || task.metadata?.kind !== input.kind || task.metadata?.term_end_on !== input.termEndOn) {
    throw new Error('contract_renewal_notice_task_conflict')
  }
  // An open task gets the current reasons and facts; a task staff have closed is left alone.
  if (OPEN_STATUSES.includes(task.status)) {
    // Stopped for a contract change or withdrawal that no longer applies: the task is open again.
    const { stopped_by: stoppedBy, ...kept } = task.metadata ?? {}
    const { error: updateError } = await (tasks.update({
      description,
      ...(stoppedBy ? { status: 'open' } : {}),
      priority: input.status === 'manual_post_required' ? 'high' : 'normal',
      metadata: { ...kept, ...metadata },
      updated_at: new Date().toISOString(),
    }) as Updatable).eq('id', id).in('status', OPEN_STATUSES)
    if (updateError) throw updateError
  }
  return id
}

/** Closes an open task once its notice is sent (by the runner, a staff send or a registered letter). */
export async function closeContractNoticeTask(companyId: string, taskId: string, actorUserId: string | null): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await (tenantDb(companyId).from('customer_operation_tasks').update({
    status: 'done',
    resolved_at: now,
    updated_at: now,
    updated_by: actorUserId,
  }) as Updatable).eq('id', taskId).in('status', OPEN_STATUSES)
  if (error) throw error
}
