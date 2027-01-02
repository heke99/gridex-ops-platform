import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { internalApiError } from '@/lib/http/apiError'
import { staffApiError } from '@/lib/staff-api/http'
import { toSafeCompanyProfileError, toSafeContractErrorPersisted } from '@/lib/errors/safeActionErrors'
import { analyticsCronFailure, runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'

const save = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ insert: save }) } }))
vi.mock('@/lib/staff-api/context', () => ({}))
vi.mock('@/lib/integrations/apiResponseProfile', () => ({}))
vi.mock('@/lib/staff-api/storageTarget', () => ({ staffStorageProjectRef: () => null }))
vi.mock('@/lib/integrations/apiAuth', () => ({ currentIntegrationApiResponseContext: () => null }))

afterEach(() => vi.restoreAllMocks())

// Slumpade markörer i stället för kunduppgifter. Felutskriften visar bara vilka fält som inte klarade provet.
const fields = ['customerName', 'personNumber', 'email', 'apiKey']
const sample = Object.fromEntries(fields.map(field => [field, randomUUID()]))
const message = Object.values(sample).join(' ')
const failure = { code: '23514', message, details: message, hint: message, ...sample }
function expectClean(calls: unknown[][], count: number) {
  expect(calls.length).toBe(count)
  const logged = JSON.stringify(calls)
  expect(fields.filter(field => logged.includes(sample[field]))).toEqual([])
  expect(logged.includes('23514')).toBe(true)
}

it('skriver spårnummer och tekniska felkoder utan ärendetext, övriga fält eller underliggande fel', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const metadata = { ...sample, nested: [{ title: message, comment: message }] }
  const action = { action: 'contract_save', metadata }
  const response = internalApiError({ context: 'customer_case', error: failure, code: 'case_error', metadata })
  const { trace_id } = await response.json()
  expect(typeof trace_id).toBe('string')
  expect(log.mock.calls[0][1].traceId === trace_id).toBe(true)
  expect(staffApiError(failure).status).toBe(500)
  toSafeCompanyProfileError(failure, action)
  save.mockResolvedValueOnce({ error: failure }).mockRejectedValueOnce(failure)
  await toSafeContractErrorPersisted(failure, action)
  await toSafeContractErrorPersisted(failure, action)
  expectClean(log.mock.calls, 7)
})

it('avgränsar fel både vid bolagsurval och när ett enskilt bolags analys avbryts', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const job = 'analytics/daily'
  const response = analyticsCronFailure(job, failure)
  expect(response.status).toBe(500)
  const { failed } = await runAnalyticsCompanyBatch(job, [randomUUID()], async () => { throw failure })
  expect(failed.length).toBe(1)
  expect(log.mock.calls[1][1].trace_id === failed[0].trace_id).toBe(true)
  expectClean(log.mock.calls, 2)
})
