import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { ApiInputError, IdempotentWriteCompletionUncertainError } from '@/lib/api/strictRequest'
import { staffApiError } from '@/lib/staff-api/http'

// API-26: the machine-readable retry flag must agree with the instruction in the same response.
describe('Staff error retry flag', () => {
  it('marks idempotency_completion_uncertain as retryable with the same key', async () => {
    const response = staffApiError(new IdempotentWriteCompletionUncertainError())
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.error).toMatchObject({ code: 'idempotency_completion_uncertain', retryable: true })
    expect(body.error.message).toContain('samma Idempotency-Key')
  })

  it.each([
    ['business rejection', new ApiInputError('Rejected.', 'staff_case_invalid', 422)],
    ['reconciliation required', new ApiInputError('Check status.', 'idempotency_reconciliation_required', 409)],
  ])('keeps retryable false for a %s', async (_name, error) => {
    const body = await staffApiError(error).json()
    expect(body.error.retryable).toBe(false)
  })

  it('keeps retryable false for an unexpected internal error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const body = await staffApiError(new Error('synthetic')).json()
    spy.mockRestore()
    expect(body.error).toMatchObject({ code: 'internal_error', retryable: false })
  })

  // SIM-24: det första anropet pågår. Samma anrop strax efter ger det färdiga svaret.
  it('säger att ett pågående identiskt anrop får göras om, och hur länge man ska vänta', async () => {
    const response = staffApiError(new ApiInputError('Ett identiskt anrop behandlas redan.', 'idempotency_in_progress', 409))
    expect(response.status).toBe(409)
    expect(response.headers.get('Retry-After')).toBe('2')
    expect((await response.json()).error.retryable).toBe(true)
    expect(staffApiError(new ApiInputError('Rejected.', 'staff_case_invalid', 409)).headers.get('Retry-After')).toBeNull()
  })
})
