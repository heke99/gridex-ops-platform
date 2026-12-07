// Native proof EVENT01.01 / EVENT01.03 / EVENT01.04 / EVENT01.05 (scenario matrix 2026-11-18, rows 80/82/83/84).
// Ordinary event producer (emitDomainEvent: domain_events + event_outbox fan-out) and the ordinary webhook
// delivery worker (dispatchDueWebhookDeliveries) against the owned local Supabase stack (PostgREST 54321,
// PostgreSQL 54322). Only the last network port is replaced: postPublicWebhook forwards the exact signed
// request to a Node HTTP receiver on 127.0.0.1 in this process. No external traffic.
//
// Run (owned local stack, see scripts/native-proofs.config.ts):
//   GRIDEX_NATIVE_STATUS=<supabase status json> npx vitest run -c scripts/native-proofs.config.ts \
//     scripts/event-webhook-local-delivery-native.test.ts
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Receipt = { headers: IncomingHttpHeaders; body: string; url: string }
const io = vi.hoisted(() => ({
  localUrl: '',
  endpoints: new Set<string>(),
  receipts: [] as Array<{ headers: Record<string, string | string[] | undefined>; body: string; url: string }>,
  reply: 200 as number | 'timeout',
}))

vi.mock('@/lib/integrations/publicWebhookTransport', async original => ({
  ...await original<typeof import('@/lib/integrations/publicWebhookTransport')>(),
  async postPublicWebhook(input: { url: string; headers: Headers; body: string; signal: AbortSignal }) {
    // Only this suite's synthetic subscriptions may reach the local receiver.
    if (!io.endpoints.has(input.url)) throw new Error(`unexpected_webhook_target:${input.url}`)
    const target = `${io.localUrl}?for=${encodeURIComponent(input.url)}`
    const response = await fetch(target, { method: 'POST', headers: input.headers, body: input.body, signal: input.signal })
    return { status: response.status, ok: response.ok, body: await response.text() }
  },
}))

import { emitDomainEvent } from '@/lib/events/domainEvents'
import { dispatchDueWebhookDeliveries } from '@/lib/integrations/webhooks'
import { getTenantOperationDecision } from '@/lib/tenant/operationPolicy'
import { supabaseService } from '@/lib/supabase/service'

function sql(input: string): void {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw new Error('owned_local_only')
  execFileSync('psql', [process.env.GRIDEX_NATIVE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-XAtq', '-v', 'ON_ERROR_STOP=1'],
    { input, encoding: 'utf8', timeout: 20000 })
}
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

const run = randomUUID().slice(0, 8)
const tenants = ['a', 'b'].map(tag => ({
  tag,
  companyId: randomUUID(),
  subscriptionId: randomUUID(),
  endpoint: `https://event-${tag}-${run}.example.invalid/capture`,
  secretRef: `EVENT_NATIVE_${tag.toUpperCase()}_${run.toUpperCase()}`,
  secret: `synthetic-event-secret-${tag}-${randomUUID()}`,
}))
const [A, B] = tenants

let server: Server
beforeAll(async () => {
  server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    io.receipts.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8'), url: String(req.url) })
    if (io.reply === 'timeout') return // body received, never answered: the worker's timeout aborts
    res.writeHead(io.reply).end('local receipt')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  io.localUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/capture`
  for (const t of tenants) {
    io.endpoints.add(t.endpoint)
    process.env[`WEBHOOK_SIGNING_SECRET_${t.secretRef}`] = t.secret
  }
  sql(`BEGIN;
    INSERT INTO public.companies(id,name,status,lifecycle_status) VALUES
      ('${A.companyId}','Event native A ${run}','active','active'),('${B.companyId}','Event native B ${run}','active','active');
    INSERT INTO public.company_capabilities(company_id,capability_code,enabled,readiness_status) VALUES
      ('${A.companyId}','webhooks',true,'ready'),('${B.companyId}','webhooks',true,'ready')
      ON CONFLICT (company_id,capability_code) DO UPDATE SET enabled=excluded.enabled,readiness_status=excluded.readiness_status;
    INSERT INTO public.webhook_subscriptions(id,company_id,name,endpoint_url,event_types,timeout_ms,max_attempts,signing_secret_ref) VALUES
      ('${A.subscriptionId}','${A.companyId}','Event native A','${A.endpoint}',ARRAY['site.created'],1000,3,'${A.secretRef}'),
      ('${B.subscriptionId}','${B.companyId}','Event native B','${B.endpoint}',ARRAY['site.created'],1000,3,'${B.secretRef}');
    COMMIT;`)
}, 60_000)

afterAll(async () => {
  server?.closeAllConnections()
  await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
  for (const t of tenants) delete process.env[`WEBHOOK_SIGNING_SECRET_${t.secretRef}`]
})

const eventInput = (tenant: typeof A, tag: string) => ({
  companyId: tenant.companyId,
  eventType: 'site.created',
  aggregateType: 'site',
  aggregateId: `event-native-site-${run}-${tag}`,
  idempotencyKey: `event-native-site-created-${run}-${tag}`,
  source: 'native_local_proof',
  payload: { site_reference: `site_event_native_${run}_${tag}`, status: 'active' },
})

async function read<T>(query: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const result = await query
  if (result.error) throw new Error(JSON.stringify(result.error))
  return result.data as T
}
type Delivery = Record<string, unknown> & { id: string; status: string; attempts: number; company_id: string; webhook_subscription_id: string;
  public_delivery_id: string | null; request_body_hash: string | null; response_status: number | null; locked_by: string | null;
  next_attempt_at: string | null; last_attempt_at: string | null }
const deliveriesFor = (eventId: string) => read<Delivery[]>(supabaseService.from('webhook_deliveries').select('*').eq('domain_event_id', eventId))
const fanoutFor = (eventId: string) => read<Array<{ status: string; company_id: string }>>(supabaseService.from('event_outbox').select('status,company_id').eq('domain_event_id', eventId).eq('destination_type', 'webhook'))
const receiptsFor = (tenant: typeof A) => io.receipts.filter(r => r.url.includes(encodeURIComponent(tenant.endpoint)))

/** Drives the ordinary worker until this delivery left the queue (other stack rows may share the claim). */
async function dispatchUntilSettled(eventId: string): Promise<Delivery> {
  for (let i = 0; i < 20; i += 1) {
    const [row] = await deliveriesFor(eventId)
    if (row && !['queued', 'processing'].includes(row.status)) return row
    await dispatchDueWebhookDeliveries(25)
  }
  throw new Error('delivery_not_settled')
}

function verifyWire(row: Delivery, receipt: Receipt, owner: typeof A, other: typeof A, eventId: string) {
  const timestamp = String(receipt.headers['x-gridex-timestamp'])
  const sign = (secret: string) => `sha256=${createHmac('sha256', secret).update(`${timestamp}.${receipt.body}`).digest('hex')}`
  expect(receipt.headers['x-gridex-signature']).toBe(sign(owner.secret))
  expect(receipt.headers['x-gridex-signature']).not.toBe(sign(other.secret))
  expect(receipt.headers['x-gridex-delivery-id']).toBe(row.public_delivery_id)
  expect(row.request_body_hash).toBe(sha256(receipt.body))
  const body = JSON.parse(receipt.body) as Record<string, unknown>
  expect(receipt.headers['x-gridex-event-id']).toBe(body.event_id)
  expect(String(body.event_id)).toMatch(/^event_[a-f0-9]{32}$/)
  expect(body.event_id).not.toBe(eventId)
  for (const privateValue of [A.secret, B.secret, A.companyId, B.companyId, A.subscriptionId, B.subscriptionId, row.id, eventId]) {
    expect(receipt.body).not.toContain(privateValue)
  }
}

describe('EVENT01.01 + EVENT01.03 ordinary producer and worker deliver once with a verifiable receipt', () => {
  it('signs one delivery, keeps one row under parallel producers and workers and replays as a no-op', async () => {
    io.reply = 200
    const input = eventInput(A, 'primary')
    const [first, second] = await Promise.all([emitDomainEvent(input), emitDomainEvent(input)])
    expect(first?.id).toBeTruthy()
    expect(second?.id).toBe(first!.id)
    const eventId = first!.id

    await Promise.all([dispatchDueWebhookDeliveries(25), dispatchDueWebhookDeliveries(25)])
    const sent = await dispatchUntilSettled(eventId)
    expect(await deliveriesFor(eventId)).toHaveLength(1)
    expect(await fanoutFor(eventId)).toEqual([{ status: 'sent', company_id: A.companyId }])
    expect(sent).toMatchObject({ status: 'sent', response_status: 200, attempts: 1, company_id: A.companyId, webhook_subscription_id: A.subscriptionId, locked_by: null })
    expect(receiptsFor(A)).toHaveLength(1)
    verifyWire(sent, receiptsFor(A)[0], A, B, eventId)

    // Sequential replay after the receipt: same event, same row, no new HTTP message.
    expect((await emitDomainEvent(input))?.id).toBe(eventId)
    await dispatchDueWebhookDeliveries(25)
    const after = await deliveriesFor(eventId)
    expect(after.map(row => [row.id, row.status, row.attempts])).toEqual([[sent.id, 'sent', 1]])
    expect(receiptsFor(A)).toHaveLength(1)
  }, 60_000)
})

describe('EVENT01.05 tenant scope selects and signs only the owner subscription', () => {
  it('delivers B with B key only and never cross-assigns rows', async () => {
    io.reply = 200
    const before = receiptsFor(A).length
    const event = await emitDomainEvent(eventInput(B, 'separate'))
    const sent = await dispatchUntilSettled(event!.id)
    expect(await deliveriesFor(event!.id)).toHaveLength(1)
    expect(sent).toMatchObject({ status: 'sent', company_id: B.companyId, webhook_subscription_id: B.subscriptionId })
    expect(receiptsFor(B)).toHaveLength(1)
    expect(receiptsFor(A)).toHaveLength(before)
    verifyWire(sent, receiptsFor(B)[0], B, A, event!.id)
    const rowsA = await read<Delivery[]>(supabaseService.from('webhook_deliveries').select('*').eq('company_id', A.companyId))
    const rowsB = await read<Delivery[]>(supabaseService.from('webhook_deliveries').select('*').eq('company_id', B.companyId))
    expect(rowsA.every(row => row.webhook_subscription_id === A.subscriptionId)).toBe(true)
    expect(rowsB.every(row => row.webhook_subscription_id === B.subscriptionId)).toBe(true)
    for (const t of tenants) expect((await getTenantOperationDecision(t.companyId, 'webhook.deliver')).allowed).toBe(true)
  }, 60_000)
})

describe('EVENT01.04 receiver failures persist exact outcome, attempt and backoff before retry', () => {
  it.each([400, 503, 'timeout'] as const)('records %s after the body was received', async outcome => {
    io.reply = outcome
    const event = await emitDomainEvent(eventInput(A, `failure-${outcome}`))
    const before = receiptsFor(A).length
    const row = await dispatchUntilSettled(event!.id)
    expect(row).toMatchObject({ status: 'failed', attempts: 1, response_status: outcome === 'timeout' ? null : outcome, locked_by: null })
    expect(receiptsFor(A)).toHaveLength(before + 1)
    verifyWire(row, receiptsFor(A).at(-1)!, A, B, event!.id)
    const backoff = Date.parse(row.next_attempt_at!) - Date.parse(row.last_attempt_at!)
    expect(backoff).toBeGreaterThanOrEqual(299_000)
    expect(backoff).toBeLessThanOrEqual(301_000)
    // An immediate run does not retry before the stored backoff.
    await dispatchDueWebhookDeliveries(25)
    const [unchanged] = await deliveriesFor(event!.id)
    expect(unchanged).toMatchObject({ id: row.id, status: 'failed', attempts: 1, public_delivery_id: row.public_delivery_id })
    expect(receiptsFor(A)).toHaveLength(before + 1)
  }, 60_000)
})
