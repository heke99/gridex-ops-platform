import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const externalIo = vi.hoisted(() => vi.fn(() => { throw new Error('External I/O is outside this unit test') }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: externalIo, rpc: externalIo } }))
import { describeAutoProcessError } from '@/lib/inbound-mail/edielMailboxPoller.part-3'

describe('describeAutoProcessError', () => {
  it('keeps the message of an Error', () => {
    expect(describeAutoProcessError(new Error('ack_execution_scope_required'))).toBe('ack_execution_scope_required')
  })
  it('keeps the message of a plain PostgREST/RPC error object', () => {
    expect(describeAutoProcessError({ message: 'ack_current_canonical_acceptance_required', code: 'P0001', details: null, hint: null }))
      .toBe('ack_current_canonical_acceptance_required')
  })
  it.each([null, undefined, 'text', 42, {}, { message: '' }, { message: '   ' }, { message: 17 }])('falls back to "Okänt fel" for %j', value => {
    expect(describeAutoProcessError(value)).toBe('Okänt fel')
  })
})
