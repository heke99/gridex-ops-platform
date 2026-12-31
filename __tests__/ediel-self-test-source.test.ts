import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { checkedSelfTestSource } from '@/lib/ediel/testing/selfTestSource'

const io = vi.hoisted(() => ({ from: vi.fn(), result: vi.fn(), fields: '', filters: {} as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ from: io.from }) }))
const validated = {
  id: 'm', company_id: 'a', environment: 'test', direction: 'inbound', process_type: 'selftest',
  status: 'validated', updated_at: '2026-03-04T10:12:34Z', test_flag: 1, raw_payload: 'TEST',
} as EdielMessageRow
const input = { companyId: 'a', messageId: 'm', validated }
beforeEach(() => {
  io.fields = ''
  io.filters = {}
  io.from.mockReset().mockImplementation(() => {
    const query = {
      select(columns: string) { io.fields = columns; return query },
      eq(key: string, value: unknown) { io.filters[key] = value; return query },
      maybeSingle: io.result,
    }
    return query
  })
  io.result.mockReset()
})

it('uses only a visible, current self-test message for the ACK', async () => {
  io.result.mockResolvedValue({ data: { id: 'm', company_id: 'a', updated_at: validated.updated_at }, error: null })
  expect(await checkedSelfTestSource(input)).toBe(validated)
  expect(io.from).toHaveBeenCalledWith('ediel_messages')
  expect(io.fields).toBe('id,company_id,updated_at')
  expect(io.filters).toEqual({ id: 'm', company_id: 'a', environment: 'test', direction: 'inbound',
    process_type: 'selftest', test_flag: 1, status: 'validated', updated_at: validated.updated_at })
})

it.each([null, { id: 'x' }, { company_id: 'b' }, { updated_at: '2027-01-01T10:00:00Z' }])('stops if visibility or version changes %j', async patch => {
  io.result.mockResolvedValue({ data: patch && { id: 'm', company_id: 'a', updated_at: validated.updated_at, ...patch }, error: null })
  await expect(checkedSelfTestSource(input)).rejects.toThrow()
})

it.each([{ id: 'x' }, { company_id: 'b' }, { environment: 'production' }, { direction: 'outbound' }, { test_flag: 0 },
  { process_type: null }, { status: 'received' }, { updated_at: '' }])('stops before lookup for invalid input %j', async patch => {
  await expect(checkedSelfTestSource({ ...input, validated: { ...validated, ...patch } as EdielMessageRow })).rejects.toThrow()
  expect(io.from).not.toHaveBeenCalled()
})

it('does not fall back on a failed session query', async () => {
  io.result.mockResolvedValue({ data: validated, error: new Error('test') })
  await expect(checkedSelfTestSource(input)).rejects.toThrow('test')
  expect(io.from).toHaveBeenCalledTimes(1)
})
