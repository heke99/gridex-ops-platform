// QB23 renewal pricing (owner decision 2026-12-20): the daily step that runs before the renewal
// notices (lib/contract-renewals/runner.ts), so a notice prepared on the lock day already reads
// the locked price.
//
// 1. Cancel open decisions whose contract no longer renews at a fixed price.
// 2. For each renewing fixed-price contract from its reminder day
//    (gridex_list_contract_renewal_price_work_v1):
//    - before the lock day: notify the company once with the two choices, as an operator task in
//      the company's task list with a link to the price page (the decision is opened with it);
//    - from the lock day: lock the company's choice or the default (configured product, else the
//      only area product); without one the decision is blocked and a blocking operator task is
//      raised (billing of the period after the binding end stays held by the billing engine's
//      fixed_price_binding_ended rule until a price is locked). A blocked decision is retried
//      every day, so a product published later or a company choice resolves it, until the last
//      notice day (noticeDeadline.ts). After that, or when the customer notice was sent without
//      the price, no price can be locked: the task says so and nothing changes for the customer.
// 3. F2: from the binding end, the old price continues for a customer who was not told in time,
//    when the signed contract text says so (gridex_continue_contract_old_price_v1). Older contract
//    text stays held for staff.
// Each contract is isolated: one failure never stops the rest.
import { createHash } from 'node:crypto'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { stockholmDayEndUtc, strictIsoDate } from '@/lib/time/stockholm'
import { swedishLongDate } from './facts'
import { RENEWAL_NOTICE_RULE } from './noticeDeadline'
import { isRenewalPriceNoticeBlock, RENEWAL_PRICE_BLOCKED_LABELS, renewalPriceAction, type RenewalPriceDecision, type RenewalPriceWorkRow } from './renewalPrice'
import { cancelStaleRenewalPriceDecisions, continueOldPrice, listOldPriceWork, listRenewalPriceWork, lockRenewalPrice, openRenewalPriceDecision } from './renewalPriceDb'

export const RENEWAL_PRICE_TASK_TYPE = 'contract_renewal_price_choice'
export const RENEWAL_PRICE_BLOCKED_TASK_TYPE = 'contract_renewal_price_blocked'
export const RENEWAL_PRICE_ADMIN_PATH = '/admin/contracts/forlangningar/priser'

export type RenewalPriceTaskKind = 'choice' | 'blocked'

/** Deterministic UUIDv8 per task kind, company, contract and binding end (as the notice tasks). */
export function renewalPriceTaskId(kind: RenewalPriceTaskKind, companyId: string, contractId: string, effectiveOn: string): string {
  const digest = createHash('sha256').update(JSON.stringify([
    kind === 'choice' ? RENEWAL_PRICE_TASK_TYPE : RENEWAL_PRICE_BLOCKED_TASK_TYPE, companyId, contractId, effectiveOn,
  ])).digest()
  digest[6] = (digest[6] & 15) | 128
  digest[8] = (digest[8] & 63) | 128
  const hex = digest.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
}

function contractLabel(row: Pick<RenewalPriceWorkRow, 'contract_name' | 'contract_number' | 'customer_contract_reference' | 'customer_name'>): string {
  const number = row.contract_number ?? row.customer_contract_reference
  return `${row.customer_name ?? 'Kund'}, ${row.contract_name ?? 'Elavtal'}${number ? ` (${number})` : ''}`
}

/** What applies when the customer was not told a new price in time. */
export const OLD_PRICE_RULE = 'Får kunden inte beskedet i tid gäller inget nytt pris. Säger avtalet kunden signerade att det tidigare priset ' +
  'då fortsätter, fortsätter det automatiskt från bindningstidens slut. Annars hålls faktureringen från den dagen tills ansvarig på bolaget har beslutat vad som ska gälla.'

/** The company's notice: what happens at the binding end, the two choices, the deadline and the default. */
export function renewalPriceTaskDescription(kind: RenewalPriceTaskKind, row: RenewalPriceWorkRow,
  blockedReason?: RenewalPriceDecision['blocked_reason']): string {
  const end = swedishLongDate(row.effective_on)
  const mixed = row.contract_type === 'mixed'
  const lines = kind === 'choice'
    ? [
      `Bindningstiden för ${mixed ? 'den fasta andelen' : 'det fasta priset'} i ${contractLabel(row)} löper ut ${swedishLongDate(lastBindingDay(row.effective_on) ?? row.effective_on)}. Avtalet fortsätter tills vidare utan ny bindningstid.`,
      `Välj senast ${swedishLongDate(row.choice_due_by)} på sidan Priser efter bindningstiden (${RENEWAL_PRICE_ADMIN_PATH}), och ange skälet till det nya priset:`,
      `(a) ett nytt fast pris ${mixed ? 'för den fasta andelen' : 'som avtalet får'} från ${end},`,
      mixed ? '(b) bolagets fastprisprodukt används inte för mixavtal; andelarna, påslaget och månadsavgiften ändras inte,' : `(b) att avtalet fortsätter som bolagets fastprisprodukt för elområdet ${row.price_area ?? '(okänt)'} med bolagets aktuella pris,`,
      row.variable_allowed
        ? mixed ? '(c) rörligt månadspris även för den fasta andelen.' : '(c) rörligt månadspris enligt bolagets publicerade produkt för elområdet.'
        : '(c) rörligt månadspris går inte att välja: avtalet kunden signerade säger inte att priset kan bli rörligt efter bindningstiden.',
      'Gör bolaget inget val används standardvalet i inställningarna. Kan standardvalet inte användas skapas en uppgift och inget nytt pris gäller.',
      `Kunden får sedan beskedet med det valda priset, skälet och rätten att säga upp avtalet, ${swedishLongDate(row.lock_on)} eller kort därefter.`,
      `Sista dagen ett pris kan låsas är ${swedishLongDate(row.last_choice_on)}, eftersom kunden måste få beskedet med priset senast då. Därefter går det inte att välja ett nytt pris.`,
    ]
    : isRenewalPriceNoticeBlock(blockedReason) ? [
      `Inget nytt pris kan börja gälla vid bindningstidens slut (${end}) för ${contractLabel(row)}: ${RENEWAL_PRICE_BLOCKED_LABELS[blockedReason]}.`,
      `Kunden måste få besked om det nya priset ${RENEWAL_NOTICE_RULE}, det vill säga senast ${swedishLongDate(row.last_choice_on)}.`,
      `Priset har inte ändrats och går inte att välja på sidan. ${OLD_PRICE_RULE}`,
    ]
    : [
      `Priset efter bindningstidens slut (${end}) för ${contractLabel(row)} kunde inte bestämmas: ${blockedReason ? RENEWAL_PRICE_BLOCKED_LABELS[blockedReason] : 'okänd orsak'}.`,
      `Välj pris och ange skälet på sidan Priser efter bindningstiden (${RENEWAL_PRICE_ADMIN_PATH}).`,
      `Sista dagen att välja är ${swedishLongDate(row.last_choice_on)}, eftersom kunden måste få beskedet med priset senast då.`,
      `Kundbeskedet skickas inte förrän priset är låst. ${OLD_PRICE_RULE}`,
    ]
  return lines.join(' ')
}

type TaskRow = { task_type: string; status: string; metadata: Record<string, unknown> | null }
type Lookup = { eq(column: 'id', id: string): { maybeSingle(): PromiseLike<{ data: TaskRow | null; error: unknown }> } }
type Updatable = { eq(column: string, value: unknown): Updatable; in(column: string, values: unknown[]): PromiseLike<{ error: unknown }> }
const OPEN_STATUSES = ['open', 'in_progress', 'blocked']

/** Creates the task, or refreshes the text of the same task (a blocked task is reopened). Returns its id. */
export async function ensureRenewalPriceTask(kind: RenewalPriceTaskKind, row: RenewalPriceWorkRow,
  blockedReason?: RenewalPriceDecision['blocked_reason']): Promise<string> {
  const id = renewalPriceTaskId(kind, row.company_id, row.contract_id, row.effective_on)
  const type = kind === 'choice' ? RENEWAL_PRICE_TASK_TYPE : RENEWAL_PRICE_BLOCKED_TASK_TYPE
  const tasks = tenantDb(row.company_id).from('customer_operation_tasks')
  const description = renewalPriceTaskDescription(kind, row, blockedReason)
  const metadata = {
    contract_id: row.contract_id,
    effective_on: row.effective_on,
    choice_due_by: row.choice_due_by,
    lock_on: row.lock_on,
    price_area: row.price_area,
    rule: 'QB23-renewal-pricing',
    blocking: kind === 'blocked',
    billing_hold: kind === 'blocked',
    ...(blockedReason ? { blocked_reason: blockedReason } : {}),
  }
  const priority = kind === 'blocked' ? 'high' : 'normal'
  const { error } = await (tasks.insert({
    id,
    customer_id: row.customer_id,
    task_type: type,
    status: 'open',
    priority,
    title: kind === 'blocked' ? 'Blockerat: pris efter bindningstidens slut saknas' : 'Välj pris efter bindningstidens slut',
    description,
    due_at: stockholmDayEndUtc(kind === 'blocked' ? row.effective_on : row.choice_due_by).toISOString(),
    metadata,
  }) as PromiseLike<{ error: { code?: string } | null }>)
  if (!error) return id
  if (error.code !== '23505') throw error
  const existing = await (tasks.select('task_type,status,metadata') as Lookup).eq('id', id).maybeSingle()
  const task = existing.data
  if (existing.error || !task || task.task_type !== type || task.metadata?.contract_id !== row.contract_id ||
    task.metadata?.effective_on !== row.effective_on) {
    throw new Error('contract_renewal_price_task_conflict')
  }
  const statuses = kind === 'blocked' ? [...OPEN_STATUSES, 'done'] : OPEN_STATUSES
  if (statuses.includes(task.status)) {
    const { error: updateError } = await (tasks.update({
      description,
      priority,
      metadata: { ...task.metadata, ...metadata },
      ...(kind === 'blocked' ? { status: 'open', resolved_at: null } : {}),
      updated_at: new Date().toISOString(),
    }) as Updatable).eq('id', id).in('status', statuses)
    if (updateError) throw updateError
  }
  return id
}

/** Closes the open tasks of a contract once its price is locked or can no longer be chosen. */
export async function closeRenewalPriceTasks(companyId: string, taskIds: readonly string[], actorUserId: string | null): Promise<void> {
  if (taskIds.length === 0) return
  const now = new Date().toISOString()
  for (const taskId of taskIds) {
    const { error } = await (tenantDb(companyId).from('customer_operation_tasks').update({
      status: 'done', resolved_at: now, updated_at: now, updated_by: actorUserId,
    }) as Updatable).eq('id', taskId).in('status', OPEN_STATUSES)
    if (error) throw error
  }
}

export type RenewalPriceStepResult = { scanned: number; reminded: number; locked: number; blocked: number; cancelled: number; failed: number
  /** F2: contracts whose old price continues, and those the database refused (staff must look). */
  oldPriceContinued: number; oldPriceReview: number
  /** Contracts the time budget did not reach; absent when all were reached. */
  notReached?: number }

export type RenewalPriceStepDeps = {
  cancelStale: typeof cancelStaleRenewalPriceDecisions
  listWork: typeof listRenewalPriceWork
  open: typeof openRenewalPriceDecision
  lock: typeof lockRenewalPrice
  ensureTask: typeof ensureRenewalPriceTask
  closeTasks: typeof closeRenewalPriceTasks
  listOldPrice: typeof listOldPriceWork
  continueOldPrice: typeof continueOldPrice
}

export const defaultRenewalPriceStepDeps: RenewalPriceStepDeps = {
  cancelStale: cancelStaleRenewalPriceDecisions,
  listWork: listRenewalPriceWork,
  open: openRenewalPriceDecision,
  lock: lockRenewalPrice,
  ensureTask: ensureRenewalPriceTask,
  closeTasks: closeRenewalPriceTasks,
  listOldPrice: listOldPriceWork,
  continueOldPrice,
}

type Outcome = 'reminded' | 'locked' | 'blocked' | 'waited'

/** One work row. Exported for tests; the step isolates every call. */
export async function processRenewalPriceRow(deps: RenewalPriceStepDeps, row: RenewalPriceWorkRow, today: string): Promise<Outcome> {
  // The old price already continues: no price can be locked for this binding end any more.
  if (row.continued_snapshot_id) return 'waited'
  const action = renewalPriceAction(row, today)
  if (action === 'wait') return 'waited'
  if (action === 'remind') {
    const taskId = await deps.ensureTask('choice', row)
    await deps.open({ companyId: row.company_id, contractId: row.contract_id, today, reminderTaskId: taskId, communicationLogId: null })
    return 'reminded'
  }
  const blockingTaskId = renewalPriceTaskId('blocked', row.company_id, row.contract_id, row.effective_on)
  const decision = await deps.lock({ companyId: row.company_id, contractId: row.contract_id, effectiveOn: row.effective_on, today, blockingTaskId })
  if (decision.status === 'blocked') {
    await deps.ensureTask('blocked', row, decision.blocked_reason)
    // No choice is possible any more: the open "choose a price" task is replaced by the blocked one.
    if (isRenewalPriceNoticeBlock(decision.blocked_reason)) {
      await deps.closeTasks(row.company_id, [renewalPriceTaskId('choice', row.company_id, row.contract_id, row.effective_on)], null)
    }
    return 'blocked'
  }
  if (decision.status === 'locked') {
    await deps.closeTasks(row.company_id, [
      renewalPriceTaskId('choice', row.company_id, row.contract_id, row.effective_on),
      ...(row.blocking_task_id || row.decision_status === 'blocked' ? [blockingTaskId] : []),
    ], null)
    return 'locked'
  }
  return 'waited'
}

export async function runContractRenewalPriceStep(input: { today: string; limit: number; mayContinue?: () => boolean },
  deps: RenewalPriceStepDeps = defaultRenewalPriceStepDeps): Promise<RenewalPriceStepResult> {
  const today = strictIsoDate(input.today, 'today')
  const limit = Math.min(Math.max(Math.floor(input.limit), 1), 1000)
  const result: RenewalPriceStepResult = { scanned: 0, reminded: 0, locked: 0, blocked: 0, cancelled: 0, failed: 0, oldPriceContinued: 0, oldPriceReview: 0 }
  result.cancelled = await deps.cancelStale(today, 500)
  const rows = await deps.listWork({ today, limit })
  result.scanned = rows.length
  const mayContinue = input.mayContinue ?? (() => true)
  for (const [index, row] of rows.entries()) {
    if (!mayContinue()) {
      result.notReached = rows.length - index
      console.warn('[contract-renewal-prices] contracts not reached', { today, notReached: result.notReached })
      return result
    }
    try {
      const outcome = await processRenewalPriceRow(deps, row, today)
      if (outcome !== 'waited') result[outcome] += 1
    } catch (error) {
      result.failed += 1
      console.error('[contract-renewal-prices] contract failed', {
        companyId: row?.company_id, contractId: row?.contract_id,
        error: error instanceof Error ? error.message : 'unknown',
      })
    }
  }
  for (const row of await deps.listOldPrice(today, limit)) {
    if (!mayContinue()) break
    try {
      await deps.continueOldPrice({ companyId: row.company_id, contractId: row.contract_id, effectiveOn: row.effective_on, today })
      // The hold the blocked task described is over; the price page shows that the old price continues.
      await deps.closeTasks(row.company_id, [
        renewalPriceTaskId('blocked', row.company_id, row.contract_id, row.effective_on),
        renewalPriceTaskId('choice', row.company_id, row.contract_id, row.effective_on),
      ], null)
      result.oldPriceContinued += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown'
      // Already invoiced, a later price version, or no readable old price: billing stays held for staff.
      if (/contract_old_price_(already_invoiced|later_version_exists|unknown)/.test(message)) result.oldPriceReview += 1
      else result.failed += 1
      console.error('[contract-renewal-prices] old price not continued', { companyId: row?.company_id, contractId: row?.contract_id, error: message })
    }
  }
  return result
}
