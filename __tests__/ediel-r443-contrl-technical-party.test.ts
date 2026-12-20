import { beforeEach, expect, it, vi } from 'vitest'
import { source } from './fixtures/prodat-identity'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { resolveQueuedEdielAckRoute } from '@/lib/ediel/config'

const filters = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from(table: string) {
    expect(table).toBe('ediel_route_profiles')
    return {
      select() { return this },
      or() { return this },
      eq(key: string, value: unknown) { filters.set(key, value); return this },
      async maybeSingle() { return { data: null, error: null } },
    }
  } },
}))
beforeEach(() => filters.clear())

const original = 'original'
function queued(operation: string, app = '') {
  return {
    ...source('', 'CONTRL'),
    message_family: 'CONTRL', message_code: 'CONTRL', environment: 'test',
    company_id: 'company', communication_route_id: 'route', route_profile_id: 'saved',
    sender_ediel_id: 'FROM', receiver_ediel_id: 'TO', receiver_email: 'to@example.invalid',
    direction: 'outbound', message_standard: 'edifact', application_reference: app,
    related_message_id: original, source_operation_id: operation,
    parsed_payload: { senderEdielId: 'OTHER', receiverEdielId: 'LEGAL' },
  } satisfies EdielMessageRow
}

it.each(['', 'APP'])('binds persisted transport columns before ambiguity detection for APP %j', async app => {
  await expect(resolveQueuedEdielAckRoute(queued('ediel_ack:original:CONTRL:message', app)))
    .rejects.toThrow('ediel_ack_route_profile_required')
  expect(Object.fromEntries(filters)).toMatchObject({
    sender_ediel_id: 'FROM', receiver_ediel_id: 'TO', application_reference: app,
    company_id: 'company', communication_route_id: 'route', environment: 'test',
  })
  expect(filters.has('id')).toBe(false)
})

it.each(['ediel_ack:other:CONTRL:message', 'ediel_ack:original:APERAK:message', 'ediel_ack:original:CONTRL:'])(
  'refuses a missing APP before selection for %s', async operation => {
    await expect(resolveQueuedEdielAckRoute(queued(operation))).rejects.toThrow('ediel_ack_route_profile_basis_required')
    expect(filters.size).toBe(0)
  })

// The application selects scoped persistence for PRODAT APERAK only.
it('does not narrow an unknown operation using its parsed parties', async () => {
  await expect(resolveQueuedEdielAckRoute(queued('ediel_ack:original:CONTRL:rawscope:' + 'a'.repeat(64), 'APP')))
    .rejects.toThrow('ediel_ack_route_profile_required')
  expect(filters.has('sender_ediel_id')).toBe(false)
  expect(filters.has('receiver_ediel_id')).toBe(false)
})
