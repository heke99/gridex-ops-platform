// API-177, API-56: a key whose receipt could not be confirmed is resumable for
// operations whose re-execution converges on the original durable receipt.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, failCompletion: false, executions: [] as string[] }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'customer_portal_write_idempotency') throw Error('unexpected table')
  let action = 'read'
  let payload: Row = {}
  const filters: Row = {}
  const matches = () => Boolean(m.row) && Object.entries(filters).every(([key, value]) => m.row![key] === value)
  const terminal = async () => {
    if (action === 'insert') {
      if (m.row) return { data: null, error: { code: '23505' } }
      m.row = { ...payload, id: 'ledger_synthetic' }
      return { data: m.row, error: null }
    }
    if (action === 'update') {
      if (payload.status === 'completed' && m.failCompletion) return { data: null, error: { code: '08006', message: 'synthetic receipt write failure' } }
      if (!matches()) return { data: null, error: null }
      Object.assign(m.row!, payload)
      return { data: { id: m.row!.id }, error: null }
    }
    if (action === 'delete') { if (matches()) m.row = null; return { data: null, error: null } }
    if (m.failCompletion && filters.id) return { data: null, error: { code: '08006' } }
    return { data: m.row, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq(key: string, value: unknown) { filters[key] = value; return builder },
    is(key: string, value: unknown) { filters[key] = value; return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))

import { executeIdempotentPortalWrite } from '@/lib/api/strictRequest'

function run(operation: string) {
  return executeIdempotentPortalWrite({
    request: new NextRequest('https://example.invalid', { headers: { 'idempotency-key': 'synthetic_resume_key' } }),
    companyId: 'company_synthetic', clientId: 'client_synthetic', customerId: 'customer_synthetic',
    operation, payload: { value: 'synthetic' },
    execute: async (claim) => {
      m.executions.push(claim.recordId)
      return { statusCode: 200, body: { data: { receipt: 'original' } } }
    },
  })
}

function age(milliseconds: number) {
  m.row!.started_at = new Date(Date.now() - milliseconds).toISOString()
}

beforeEach(() => {
  m.row = null
  m.failCompletion = false
  m.executions = []
})

describe.each(['/api/v1/customer/notifications/read', '/api/v1/customer/profile-update'])('%s after an unconfirmed receipt', operation => {
  it('answers 503, keeps in-progress inside the lease and then resumes the same ledger row', async () => {
    m.failCompletion = true
    await expect(run(operation)).rejects.toMatchObject({ status: 503, code: 'idempotency_completion_uncertain' })
    m.failCompletion = false

    await expect(run(operation)).rejects.toMatchObject({ status: 409, code: 'idempotency_in_progress' })
    age(2 * 60_000)
    expect(await run(operation)).toMatchObject({ statusCode: 200, replayed: false, body: { data: { receipt: 'original' } } })
    expect(m.executions).toEqual(['ledger_synthetic', 'ledger_synthetic'])
    expect(m.row).toMatchObject({ status: 'completed' })
    expect(await run(operation)).toMatchObject({ replayed: true })
  })

  it('resumes instead of asking for manual reconciliation after the stale limit', async () => {
    await run(operation)
    Object.assign(m.row!, { status: 'processing' })
    age(60 * 60_000)

    expect(await run(operation)).toMatchObject({ statusCode: 200, replayed: false })
  })
})

it('keeps reconciliation for an operation whose re-execution is not convergent', async () => {
  await run('/api/partner/v1/customer')
  Object.assign(m.row!, { status: 'processing' })
  age(60 * 60_000)

  await expect(run('/api/partner/v1/customer')).rejects.toMatchObject({ status: 409, code: 'idempotency_reconciliation_required' })
  expect(m.executions).toHaveLength(1)
})
