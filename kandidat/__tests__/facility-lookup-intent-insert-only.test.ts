import { beforeEach, expect, it, vi } from 'vitest'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { resolveApplicationReferenceForProcess } from '@/lib/ediel/intent/applicationReferencePolicy'
import type { CreateEdielMessageIntentInput } from '@/lib/ediel/intent/types'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  rows: [] as Row[], writes: [] as string[], misses: 0,
  readers: [] as (() => void)[], lost: false,
}))

// Use the actual SDK and tenant wrapper with an in-memory endpoint. Two reads
// must see an empty key before either insert may run. The first row advances
// to queued before the competing insert, so resetting its lifecycle is visible.
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://unit.invalid', 'synthetic', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const q = new URL(String(url)).searchParams
      const keys = ['company_id', 'environment', 'idempotency_key']
      if (init?.method === 'GET') {
        if (db.misses > 0) {
          db.misses--
          await new Promise<void>(resolve => {
            db.readers.push(resolve)
            if (db.misses === 0) db.readers.forEach(release => release())
          })
          return Response.json([])
        }
        return Response.json(db.rows.filter(row => keys.every(key => q.get(key) === 'eq.' + row[key])))
      }
      const preference = new Headers(init?.headers).get('prefer') ?? ''
      db.writes.push(preference)
      if (init?.method !== 'POST' || q.get('on_conflict') !== keys.join(',')) throw Error('unexpected intent write')
      const row = JSON.parse(String(init.body))
      const existing = db.rows.find(old => keys.every(key => old[key] === row[key]))
      if (existing && preference.includes('resolution=ignore-duplicates')) {
        if (db.lost) db.rows = []
        return Response.json([])
      }
      const saved = { id: 'intent', ...row }
      if (existing) Object.assign(existing, saved)
      else db.rows.push({ ...saved, outbox_status: 'queued', ediel_message_id: 'message' })
      return Response.json(preference.includes('resolution=ignore-duplicates') ? [saved] : saved)
    } },
  }) }
})

function lookup(wire: string): CreateEdielMessageIntentInput {
  return {
    companyId: 'company', environment: 'production', market: 'electricity', direction: 'outbound',
    messageFamily: 'PRODAT', messageCode: 'Z01', businessProcess: 'facility_lookup',
    senderEdielId: '12345', receiverEdielId: '54321',
    applicationReference: resolveApplicationReferenceForProcess('facility_lookup'),
    routeProfileId: 'profile', communicationRouteId: 'route', customerId: 'customer', customerSiteId: 'site',
    gridOwnerInformationRequestId: 'request', operationId: 'operation',
    interchangeReference: 'UNB-' + wire, messageReference: 'UNH-' + wire, transactionReference: 'LI-' + wire,
    idempotencyKey: 'facility-lookup-z01:request',
    payload: { documentReference: 'BGM-' + wire, grid_owner_information_request_id: 'request',
      operation_id: 'operation', gridOwnerId: 'owner' },
  }
}

beforeEach(() => {
  db.rows = []; db.writes = []; db.readers = []; db.misses = 2; db.lost = false
})

it('preserves all four winning wire references and the queued row on a simultaneous retry', async () => {
  const [a,b] = await Promise.all(['A','B'].map(wire => createEdielMessageIntent(lookup(wire))))
  expect(db.rows).toHaveLength(1)
  expect(db.rows[0]).toMatchObject({ outbox_status: 'queued', ediel_message_id: 'message' })
  for (const result of [a,b]) {
    expect(result.interchangeReference).toBe(db.rows[0].interchange_reference)
    expect(result.messageReference).toBe(db.rows[0].message_reference)
    expect(result.transactionReference).toBe(db.rows[0].transaction_reference)
    expect(result.payload.documentReference).toBe((db.rows[0].payload as Row).documentReference)
  }
  expect(db.writes).toHaveLength(2)
  expect(db.writes.every(preference => preference.includes('resolution=ignore-duplicates'))).toBe(true)
  expect(await createEdielMessageIntent(lookup('C'))).toMatchObject({ outboxStatus: 'queued', edielMessageId: 'message' })
  expect(db.writes).toHaveLength(2)
})

it.each(['customerId', 'customerSiteId', 'receiverEdielId', 'receiverSubaddress', 'communicationRouteId',
  'routeProfileId', 'operationId', 'gridOwnerId'])('holds conflicting %s on a simultaneous retry', async field => {
  const changed = lookup('B')
  if (field === 'gridOwnerId') changed.payload!.gridOwnerId = 'different'
  else if (field === 'operationId') changed.payload!.operation_id = changed.operationId = 'different'
  else Object.assign(changed, { [field]: 'different' })
  const results = await Promise.allSettled([lookup('A'), changed].map(value => createEdielMessageIntent(value)))
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.find(result => result.status === 'rejected')).toMatchObject({
    reason: expect.objectContaining({ message: 'facility_lookup_intent_source_conflict' }),
  })
  expect(db.rows).toHaveLength(1)
  expect(db.rows[0]).toMatchObject({ outbox_status: 'queued', ediel_message_id: 'message' })
})

it('does not retry a write when the winning row disappears', async () => {
  db.lost = true
  const results = await Promise.allSettled(['A','B'].map(wire => createEdielMessageIntent(lookup(wire))))
  expect(results.find(result => result.status === 'rejected')).toMatchObject({
    reason: expect.objectContaining({ message: 'facility_lookup_intent_winner_missing' }),
  })
  expect(db.writes).toHaveLength(2)
})

it('isolates identical request keys by company and environment', async () => {
  db.misses = 0
  await createEdielMessageIntent(lookup('A'))
  await createEdielMessageIntent({ ...lookup('B'), companyId: 'other' })
  await createEdielMessageIntent({ ...lookup('C'), environment: 'test' })
  expect(db.rows).toHaveLength(3)
})

it('does not let a different request take over the reserved facility key', async () => {
  db.misses = 0
  await expect(createEdielMessageIntent({ ...lookup('A'), gridOwnerInformationRequestId: 'other' }))
    .rejects.toThrow('facility_lookup_intent_source_required')
  expect(db.writes).toEqual([])
})
