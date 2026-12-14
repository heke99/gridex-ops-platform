// AUD-API-2026-12-02 F4: POST /api/v1/website/quote answers 503 idempotency_completion_unavailable
// ("anropet får återförsökas", retryable=true) when the quote was persisted but its receipt was
// not stored. The ledger row stays `processing`, and every retry with the same key answered
// 409 idempotency_in_progress (retryable=true) forever. A stale processing claim of an operation
// that opts in is now taken over once (compare-and-set on started_at); fresh claims still answer
// in_progress, and completed/failed/conflicting rows keep their outcome.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, failCompletion: false }))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'integration_api_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const filters: Row = {}
  const matches = () => Boolean(m.row) && Object.entries(filters).every(([key, value]) => m.row![key] === value)
  const terminal = async () => {
    if (action === 'insert') {
      if (m.row) return { data: null, error: { code: '23505' } }
      m.row = { ...payload, id: 'ledger_synthetic' }
      return { data: { id: m.row.id }, error: null }
    }
    if (action === 'update') {
      if (payload.status === 'completed' && m.failCompletion) return { data: null, error: { code: '08006' } }
      if (!matches()) return { data: null, error: null }
      Object.assign(m.row!, payload)
      return { data: { id: m.row!.id }, error: null }
    }
    return { data: matches() ? m.row : null, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    select() { return builder },
    eq(key: string, value: unknown) { filters[key] = value; return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))

import { claimIntegrationWriteIdempotency, completeIntegrationWriteIdempotency } from '@/lib/integrations/writeIdempotency'

const base = {
  companyId: 'company_synthetic', apiClientId: 'client_synthetic', route: '/api/v1/website/quote',
  idempotencyKey: 'synthetic_quote_key_0001', payload: { offer_reference: 'offer_1' }, required: true,
}
const quoteClaim = (payload: unknown = base.payload) => claimIntegrationWriteIdempotency({ ...base, payload, resumeStaleProcessingAfterMs: 60_000 })
const age = (milliseconds: number) => { m.row!.started_at = new Date(Date.now() - milliseconds).toISOString() }

beforeEach(() => { m.row = null; m.failCompletion = false })

describe('website quote ledger after an unconfirmed receipt', () => {
  it('a retry with the same key resumes once the lease has passed', async () => {
    const first = await quoteClaim()
    expect(first).toMatchObject({ outcome: 'claimed' })
    m.failCompletion = true
    await expect(completeIntegrationWriteIdempotency({ recordId: 'ledger_synthetic', companyId: base.companyId, statusCode: 201, responseBody: { data: {} } }))
      .rejects.toMatchObject({ code: 'idempotency_completion_unavailable', status: 503, retryable: true })
    m.failCompletion = false

    // A genuinely concurrent identical request is still refused.
    await expect(quoteClaim()).rejects.toMatchObject({ code: 'idempotency_in_progress', status: 409 })

    age(2 * 60_000)
    const resumed = await quoteClaim()
    expect(resumed).toEqual({ outcome: 'claimed', recordId: 'ledger_synthetic', attemptStartedAt: m.row!.started_at })
    // The takeover is exclusive: a second retry in the same moment is in progress again.
    await expect(quoteClaim()).rejects.toMatchObject({ code: 'idempotency_in_progress' })

    if (resumed.outcome !== 'claimed') throw Error('Expected a resumed claim')
    await completeIntegrationWriteIdempotency({ ...resumed, companyId: base.companyId, statusCode: 201, responseBody: { data: { quote_reference: 'quote_1' } } })
    expect(await quoteClaim()).toMatchObject({ outcome: 'replay', statusCode: 201 })
  })

  it('never resumes a stale claim for another payload, nor a failed row', async () => {
    await quoteClaim()
    age(2 * 60_000)
    await expect(quoteClaim({ offer_reference: 'offer_2' })).rejects.toMatchObject({ code: 'idempotency_conflict' })
    m.row!.status = 'failed'
    await expect(quoteClaim()).rejects.toMatchObject({ code: 'idempotency_previous_attempt_failed' })
  })

  it('callers that do not opt in keep the previous in-progress answer', async () => {
    expect(await claimIntegrationWriteIdempotency(base)).toEqual({ outcome: 'claimed', recordId: 'ledger_synthetic' })
    age(60 * 60_000)
    await expect(claimIntegrationWriteIdempotency(base)).rejects.toMatchObject({ code: 'idempotency_in_progress' })
  })
})
