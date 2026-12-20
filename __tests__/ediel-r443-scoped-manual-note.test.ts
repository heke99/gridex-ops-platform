import { expect, it, vi } from 'vitest'
import { recordScopedEdielManualNote } from '@/lib/ediel/scopedManualNote'
import { assertEdielSendContextConsistency } from '@/lib/ediel/sendContextConsistency'
import { resolveAndStoreProdatAperakErrors } from '@/lib/ediel/testing/aperakErrorRuleRegistry'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'

const from = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from } }))

const input = permissionAckMessage('Z15', 'S17', 'A75', 'X99')
const owner = { id: input.id, company_id: input.company_id }
const cases = [
  { title: 'verified', data: owner, error: null, allowed: true },
  { title: 'foreign', data: { ...owner, company_id: 'other' }, error: null, allowed: false },
  { title: 'wrong id', data: { ...owner, id: 'other' }, error: null, allowed: false },
  { title: 'missing', data: null, error: null, allowed: false },
  { title: 'read error', data: owner, error: { message: 'unavailable' }, allowed: false },
]
for (const flow of ['send', 'aperak']) {
  it.each(cases)('IN.16 ' + flow + ' $title parent preserves the decision and scopes the note', async ({ data, error, allowed }) => {
    const filters: Record<string, string> = {}
    const insert = vi.fn(async () => ({ error: null }))
    from.mockImplementation((table: string) => {
      if (table === 'ediel_message_events') return { insert }
      if (table === 'ediel_messages') return {
        select() { return this },
        eq(key: string, value: string) { filters[key] = value; return this },
        maybeSingle: async () => ({ data, error }),
      }
      if (table === 'ediel_test_run_messages') return {
        select() { return this }, eq() { return this }, order: async () => ({ data: [], error: null }),
      }
      if (table === 'ediel_message_validation_issues') return {
        select() { return this }, upsert() { return this },
        limit: async () => ({ error: null }),
        maybeSingle: async () => ({ data: null, error: { message: 'synthetic write failure' } }),
      }
      if (table === 'ediel_aperak_error_details') return {
        select() { return this }, limit: async () => ({ error: { message: 'absent' } }),
      }
      throw Error('unexpected relation ' + table)
    })
    if (flow === 'send') {
      await expect(assertEdielSendContextConsistency({
        message: { ...input, direction: 'outbound', environment: 'production' }, actorUserId: 'actor',
      })).rejects.toThrow(/S\/MIME/)
    } else {
      const result = await resolveAndStoreProdatAperakErrors({ message: input })
      expect(result.errors).toMatchObject([{ fieldCode: '324', ercCode: '42' }])
    }
    expect(filters).toEqual({ id: owner.id, company_id: owner.company_id })
    if (!allowed) expect(insert).not.toHaveBeenCalled()
    else expect(insert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      company_id: owner.company_id, ediel_message_id: owner.id, message_id: owner.id, event_type: 'manual_note',
      event_status: flow === 'send' ? 'error' : 'warning',
      payload: flow === 'send' ? expect.objectContaining({ phase: 'send_context_consistency' }) : expect.objectContaining({ ruleKey: expect.any(String) }),
      ...(flow === 'send' ? { created_by: 'actor' } : {}),
    }))
  })
}

it.each([null, '', '  '])('skips the lookup when the source has no company %j', async company_id => {
  from.mockReset()
  await recordScopedEdielManualNote({ ...owner, company_id }, { event_status: 'warning', message: 'Test', payload: {} })
  expect(from).not.toHaveBeenCalled()
})
