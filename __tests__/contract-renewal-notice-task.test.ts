// QB23: the deterministic operator task of a renewal notice that cannot go out automatically.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Op = { company: string; table: string; op: string; values?: unknown; filters: Array<[string, ...unknown[]]> }
const state = vi.hoisted(() => ({ ops: [] as Op[], insertError: null as { code?: string } | null, existing: null as unknown }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (company: string) => ({
    from: (table: string) => {
      const chain = (op: Op, result: () => unknown) => {
        const query: Record<string, unknown> = {}
        for (const method of ['eq', 'in']) query[method] = (...args: unknown[]) => { op.filters.push([method, ...args]); return query }
        query.maybeSingle = async () => result()
        query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
        return query
      }
      const record = (op: string, values?: unknown) => { const entry: Op = { company, table, op, values, filters: [] }; state.ops.push(entry); return entry }
      return {
        insert: (values: unknown) => { record('insert', values); return Promise.resolve({ error: state.insertError }) },
        select: () => chain(record('select'), () => ({ data: state.existing, error: null })),
        update: (values: unknown) => chain(record('update', values), () => ({ error: null })),
      }
    },
  }),
}))

import { closeContractNoticeTask, contractNoticeTaskId, ensureContractNoticeTask } from '@/lib/contract-renewals/operatorTask'

const scope = {
  companyId: '00000000-0000-4000-8000-0000000000a1', customerId: '00000000-0000-4000-8000-0000000000c1',
  contractId: '00000000-0000-4000-8000-000000000101', kind: 'binding_end_notice' as const, termEndOn: '2027-03-01',
}
const input = { ...scope, dueBy: '2026-12-31', today: '2026-12-16', status: 'manual_post_required' as const, reasons: ['email_channel_not_agreed'],
  variables: { term_end_date: '1 mars 2027', contract_form_text: 'Rörligt elpris.', binding_text: '12 månader.', notice_period_text: '1 månad.',
    price_after_term: 'Samma prisvillkor som i dag: 49 kr/mån.', after_term_text: 'Avtalet fortsätter tills vidare.', termination_text: 'Säg upp avtalet hos oss.', terms_summary_text: 'Elavtal: Rörligt elavtal.' } }

beforeEach(() => {
  state.ops.length = 0
  state.insertError = null
  state.existing = null
})

describe('operator task', () => {
  it('one UUIDv8 id per company, customer, contract, kind and term end', () => {
    const id = contractNoticeTaskId(scope)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(contractNoticeTaskId(scope)).toBe(id)
    expect(contractNoticeTaskId({ ...scope, kind: 'renewal_confirmation' })).not.toBe(id)
    expect(contractNoticeTaskId({ ...scope, companyId: '00000000-0000-4000-8000-0000000000b1' })).not.toBe(id)
    expect(contractNoticeTaskId({ ...scope, termEndOn: '2028-03-01' })).not.toBe(id)
  })

  it('creates the task in the company with the prepared facts, deadline and reasons', async () => {
    const id = await ensureContractNoticeTask(input)
    expect(id).toBe(contractNoticeTaskId(scope))
    const insert = state.ops[0]
    expect(insert).toMatchObject({ company: scope.companyId, table: 'customer_operation_tasks', op: 'insert' })
    expect(insert.values).toMatchObject({
      id, customer_id: scope.customerId, task_type: 'contract_renewal_notice_manual', status: 'open', priority: 'high',
      title: 'Skicka information inför bindningstidens slut', due_at: '2026-12-31T22:59:59.999Z',
      metadata: { contract_id: scope.contractId, kind: 'binding_end_notice', term_end_on: '2027-03-01', due_by: '2026-12-31',
        notice_status: 'manual_post_required', reasons: ['email_channel_not_agreed'], rule: 'QB23', legal_basis: 'ellagen (1997:857) 9 kap. 15 §', dispatch_verified: false },
    })
    const description = (insert.values as { description: string }).description
    expect(description).toContain('Skicka beskedet per brev senast 2026-12-31')
    expect(description).toContain('kunden har inte valt e-post')
    expect(description).toContain('Samma prisvillkor som i dag: 49 kr/mån.')
    expect(description).toContain('Elavtal: Rörligt elavtal.')
    expect(description).toContain('får inte innehålla marknadsföring')
  })

  it('an existing open task of the same notice is refreshed, a closed one is left alone, another one is a conflict', async () => {
    state.insertError = { code: '23505' }
    state.existing = { customer_id: scope.customerId, task_type: 'contract_renewal_notice_manual', status: 'open',
      metadata: { contract_id: scope.contractId, kind: 'binding_end_notice', term_end_on: '2027-03-01' } }
    await ensureContractNoticeTask(input)
    expect(state.ops.map((op) => op.op)).toEqual(['insert', 'select', 'update'])
    expect(state.ops[2].filters).toEqual([['eq', 'id', contractNoticeTaskId(scope)], ['in', 'status', ['open', 'in_progress', 'blocked']]])

    state.ops.length = 0
    state.existing = { ...(state.existing as object), status: 'done' }
    await ensureContractNoticeTask(input)
    expect(state.ops.map((op) => op.op)).toEqual(['insert', 'select'])

    state.existing = { ...(state.existing as object), metadata: { contract_id: scope.contractId, kind: 'renewal_confirmation', term_end_on: '2027-03-01' } }
    await expect(ensureContractNoticeTask(input)).rejects.toThrow('contract_renewal_notice_task_conflict')
  })

  it('closing only touches an open task of the company', async () => {
    await closeContractNoticeTask(scope.companyId, 'task-1', 'user-1')
    expect(state.ops[0]).toMatchObject({ company: scope.companyId, op: 'update', values: expect.objectContaining({ status: 'done', updated_by: 'user-1' }) })
    expect(state.ops[0].filters).toEqual([['eq', 'id', 'task-1'], ['in', 'status', ['open', 'in_progress', 'blocked']]])
  })
})
