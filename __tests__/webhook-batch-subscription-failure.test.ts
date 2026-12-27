/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful delivery database port */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  deliveries: [] as Record<string, unknown>[], subscriptions: [] as Record<string, unknown>[],
  failProjection: true, failCanonicalUpdate: false,
  afterPredecessorRead: vi.fn<(row: Record<string, unknown>) => void>(),
  invoicePages: vi.fn(), pageSize: 500,
  transport: vi.fn(async (input: { url: string; headers: Headers; body: string; signal: AbortSignal }) => ({ status: 200, ok: true, body: `synthetic accepted ${input.url}` })),
}))
// GDPR art. 18 port (20261203020080): no customer in this fixture is restricted.
vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  // Vault has no secret for these refs; the run-scoped read returns nothing.
  rpc: async () => ({ data: null, error: null }),
  from(table: string) {
    let patch: Record<string, unknown> | null = null
    const predicates: Array<(row: Record<string, unknown>) => boolean> = []
    let single = false
    let invoicePage = false
    let pageLimit = 0
    const matches = (row: Record<string, unknown>) => predicates.every(p => p(row))
    const q: any = {
      select: (fields: string) => { invoicePage = fields.includes('domain_events!inner'); return q },
      order: () => q, limit: (size: number) => { pageLimit = size; return q },
      update: (value: Record<string, unknown>) => { patch = value; return q },
      eq: (key: string, value: unknown) => {
        predicates.push(row => key.startsWith('domain_events.')
          ? (row.domain_events as Record<string, unknown>)?.[key.split('.')[1]] === value
          : row[key] === value)
        return q
      },
      gt: (key: string, value: string) => { predicates.push(row => String(row[key]) > value); return q },
      in: (key: string, values: unknown[]) => { predicates.push(row => values.includes(row[key])); return q },
      lt: (key: string, value: string) => { predicates.push(row => row[key] != null && new Date(String(row[key])) < new Date(value)); return q },
      lte: (key: string, value: string) => { predicates.push(row => row[key] != null && new Date(String(row[key])) <= new Date(value)); return q },
      maybeSingle: () => { single = true; return q },
      async then(resolve: (v: unknown) => unknown, reject: (v: unknown) => unknown) {
        let result: { data: unknown; error: unknown }
        if (table === 'integration_api_clients') result = { data: [{ id: 'client_synthetic', company_id: 'company_synthetic', status: 'active' }], error: null }
        else {
          const source = table === 'webhook_deliveries' ? m.deliveries : m.subscriptions
          let rows = source.filter(matches)
          if (invoicePage) {
            rows = rows.sort((a, b) => String(a.id) < String(b.id) ? -1 : 1).slice(0, Math.min(m.pageSize, pageLimit))
            m.invoicePages(rows.map(row => row.id))
          }
          if (patch && table === 'webhook_subscriptions' && rows[0]?.id === 'subscription_missing' && m.failProjection) {
            result = { data: null, error: { code: '08006', message: 'synthetic secondary projection failure' } }
          } else if (patch?.status === 'failed' && table === 'webhook_deliveries' && rows[0]?.id === 'delivery_missing' && m.failCanonicalUpdate) {
            result = { data: null, error: { code: '08006', message: 'synthetic canonical ledger failure' } }
          } else {
            if (patch) rows.forEach(row => Object.assign(row, patch))
            const snapshot = rows.map(row => ({ ...row }))
            result = { data: single ? snapshot[0] ?? null : snapshot, error: null }
            if (single && !patch && table === 'webhook_deliveries' && rows[0]) m.afterPredecessorRead(rows[0])
          }
        }
        return Promise.resolve(result).then(resolve, reject)
      },
    }
    return q
  },
} }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: vi.fn(async () => ({ allowed: true, company_status: 'active' })) }))
vi.mock('@/lib/integrations/publicWebhookTransport', () => ({ postPublicWebhook: m.transport }))
import { dispatchDueWebhookDeliveries } from '@/lib/integrations/webhooks'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.transport.mockClear(); m.failProjection = true; m.failCanonicalUpdate = false
  m.afterPredecessorRead.mockReset()
  m.invoicePages.mockClear(); m.pageSize = 500
  delete process.env.WEBHOOK_SIGNING_SECRET_BATCH_MISSING
  process.env.WEBHOOK_SIGNING_SECRET_BATCH_VALID = 'synthetic-test-secret-not-a-live-credential'
  m.subscriptions = ['missing', 'valid'].map(kind => ({
    id: `subscription_${kind}`, company_id: 'company_synthetic', api_client_id: 'client_synthetic',
    status: 'active', endpoint_url: `https://${kind}.example.invalid/receiver`, event_types: ['customer.updated'],
    signing_secret_ref: kind === 'missing' ? 'BATCH_MISSING' : 'BATCH_VALID', timeout_ms: 1000, max_attempts: 3,
    custom_headers: {}, metadata: {}, failure_count: 0,
  }))
  m.deliveries = ['missing', 'valid'].map(kind => ({
    id: `delivery_${kind}`, company_id: 'company_synthetic', webhook_subscription_id: `subscription_${kind}`,
    domain_event_id: `event_${kind}`, event_type: 'customer.updated', status: 'queued', attempts: 0, max_attempts: 3,
    next_attempt_at: '2026-01-01T00:00:00Z', locked_at: null, locked_by: null,
    payload: { event_id: `event_${kind}`, event_type: 'customer.updated', created_at: '2026-01-01T00:00:00Z',
      organization_reference: 'organization_syntheticpublicreference123456', contract_schema_version: 'test',
      aggregate: { type: 'customer', reference: 'customer_syntheticpublicreference123456' }, data: { status: 'active' } },
  }))
})
describe('Webhook missing-secret subscription projection is secondary to delivery state', () => {
  it('keeps the first failed ledger row truthful and still processes an independent second delivery', async () => {
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 2, sent: 1, failed: 1, deliveryUncertain: 0 })
    expect(m.deliveries[0]).toMatchObject({ status: 'failed', attempts: 1, failure_reason: 'webhook_signing_secret_missing', locked_at: null, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'sent', attempts: 1, locked_at: null, locked_by: null })
    expect(m.transport).toHaveBeenCalledTimes(1)
    expect(m.transport.mock.calls[0][0]).toMatchObject({ url: 'https://valid.example.invalid/receiver' })
    expect(console.error).toHaveBeenCalled()
  })
  it('does not claim success or continue after a canonical delivery ledger update fails', async () => {
    m.failCanonicalUpdate = true
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'synthetic canonical ledger failure' })
    // JOBS-01: neither job reached transport, so both return to the queue
    // uncounted instead of waiting for stale recovery to call them uncertain.
    expect(m.deliveries[0]).toMatchObject({ status: 'queued', attempts: 0, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'queued', attempts: 0, locked_by: null })
    expect(m.transport).not.toHaveBeenCalled()
  })
})

// r4456: 25.30
it('25.30: delivers in the order the events were due, whatever order the claim returns them in', async () => {
  const [later, earlier] = ['paid', 'sent'].map((status, i) => ({ ...m.deliveries[1], id: `delivery_${status}`, next_attempt_at: `2026-01-01T00:15:0${1 - i}Z`,
    payload: { ...m.deliveries[1].payload as object, data: { status } } }))
  m.deliveries = [later, earlier]
  await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 2 })
  expect(m.transport.mock.calls.map(([call]) => JSON.parse(call.body).data.status)).toEqual(['sent', 'paid'])
})

// r4456: 25.30b
describe('25.30b: a later delivery waits for the earlier one about the same invoice', () => {
  const at = (row: Record<string, unknown>) => Date.parse(String(row.next_attempt_at))
  const row = (id: string, second: number, more: Record<string, unknown> = {}) => ({ ...m.deliveries[1], id, next_attempt_at: `2026-01-01T00:15:0${second}Z`, waits_for: null,
    payload: { ...m.deliveries[1].payload as object, data: { status: id } }, ...more }) as Record<string, unknown>
  const sentTo = () => m.transport.mock.calls.map(([call]) => JSON.parse(call.body).data.status)
  const down = () => m.transport.mockResolvedValueOnce({ status: 503, ok: false, body: 'down' })
  const invoice = (id: string, index: number, patch: Record<string, unknown>) => {
    const delivery = row(id, 0, { event_type: 'invoice.updated', ...patch })
    const reference = 'invoice_syntheticpublicreference123456'
    delivery.domain_events = { company_id: delivery.company_id, aggregate_type: 'invoice', aggregate_id: reference }
    Object.assign(delivery.payload as object, {
      event_id: 'event_' + index.toString(16).padStart(32, '0'), event_type: 'invoice.updated',
      aggregate: { type: 'invoice', reference },
    })
    return delivery
  }

  it('is held when the earlier one fails in the same run, and goes when that one is delivered', async () => {
    m.deliveries = [row('sent', 0), row('paid', 1, { waits_for: 'sent' }), row('other', 2)]
    down()
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 2, sent: 1, failed: 1, released: 1 })
    expect(sentTo()).toEqual(['sent', 'other'])
    expect(m.deliveries[1]).toMatchObject({ status: 'queued', attempts: 0, locked_by: null, locked_at: null })
    expect(at(m.deliveries[1])).toBeGreaterThan(at(m.deliveries[0]))
    for (const delivery of m.deliveries.slice(0, 2)) delivery.next_attempt_at = `2026-01-01T00:20:0${delivery.id === 'sent' ? 0 : 1}Z`
    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['sent', 'other', 'sent', 'paid'])
  })
  it.each([['processing', 0], ['failed', 1], ['queued', 0], ['blocked_tenant_state', 0]])('is held while the earlier one is %s elsewhere, and does not become due at once', async (status, attempts) => {
    m.deliveries = [row('sent', 0, { status, attempts, next_attempt_at: status === 'processing' ? '2026-01-01T00:00:00Z' : new Date(Date.now() + 300_000).toISOString(), locked_at: new Date().toISOString() }), row('paid', 1, { waits_for: 'sent' })]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 0, released: 1 })
    expect(sentTo()).toEqual([])
    expect(at(m.deliveries[1])).toBeGreaterThan(Date.now() + 50_000)
  })
  it('keeps invoice order when a customer restriction is lifted just after reading the predecessor', async () => {
    m.subscriptions[1].metadata = { source: 'partner_api' }
    m.subscriptions[1].event_types = ['invoice.updated']
    const sent = invoice('sent', 1, { status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted' })
    const paid = invoice('paid', 2, { waits_for: 'sent' })
    m.deliveries = [sent, paid]
    // The release commits after the read snapshot, so the final restriction check would allow delivery.
    m.afterPredecessorRead.mockImplementationOnce(previous => {
      expect(previous).toBe(sent)
      expect(paid.status).toBe('processing')
      Object.assign(previous, { status: 'queued', blocked_reason: null, next_attempt_at: new Date().toISOString() })
    })
    const result = await dispatchDueWebhookDeliveries()
    expect(sent.status).toBe('queued')
    expect(sentTo()).toEqual([])
    expect(result).toMatchObject({ processed: 0, released: 1 })
    expect(paid).toMatchObject({ status: 'queued', attempts: 0, locked_at: null, locked_by: null })
    expect(at(paid)).toBeGreaterThan(at(sent))

    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['sent'])
    paid.next_attempt_at = new Date().toISOString()
    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['sent', 'paid'])
  })
  it.each(['sent', 'paid'])('25.30c: a manual resend after ignore keeps its place even when %s is claimed first', async first => {
    m.subscriptions[1].metadata = { source: 'partner_api' }
    m.subscriptions[1].event_types = ['invoice.updated']
    const earlier = invoice('earlier', 1, { status: 'sent' })
    // At payment the confirmation was ignored, so both deliveries point at the same predecessor.
    const sent = invoice('sent', 2, { waits_for: 'earlier', manual_status: 'resend_requested' })
    const paid = invoice('paid', 3, { waits_for: 'earlier' })
    m.deliveries = first === 'sent' ? [earlier, sent, paid] : [earlier, paid, sent]
    down()
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 0, failed: 1, released: 1 })
    expect(sentTo()).toEqual(['sent'])
    expect(sent).toMatchObject({ status: 'failed', attempts: 1, response_status: 503 })
    expect(paid).toMatchObject({ status: 'queued', attempts: 0, waits_for: 'earlier' })
    paid.next_attempt_at = new Date().toISOString()
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ released: 1, sent: 0 })
    expect(at(paid)).toBeGreaterThan(at(sent))
    sent.next_attempt_at = '2026-01-01T00:15:00Z'
    paid.next_attempt_at = new Date().toISOString()
    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['sent', 'sent', 'paid'])
  })
  it('25.30c: a resend holds only a live sibling for its own invoice, company and receiver', async () => {
    const earlier = invoice('earlier', 1, { status: 'sent' })
    const paid = invoice('paid', 2, { waits_for: 'earlier' })
    const resend = { waits_for: 'earlier', manual_status: 'resend_requested', status: 'blocked_tenant_state' }
    const otherInvoice = invoice('other-invoice', 3, resend)
    Object.assign(otherInvoice.domain_events as object, { aggregate_id: 'invoice_other' })
    m.deliveries = [earlier, paid, otherInvoice,
      invoice('other-company', 4, { ...resend, company_id: 'other' }),
      invoice('other-subscription', 5, { ...resend, webhook_subscription_id: 'other' }),
      invoice('other-link', 6, { ...resend, waits_for: 'paid' }),
      invoice('stopped', 7, { ...resend, status: 'dead_letter' })]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 1, released: 0 })
    expect(sentTo()).toEqual(['paid'])
  })
  it('25.30c: two manual resends sharing a predecessor cannot hold one another indefinitely', async () => {
    const resend = { waits_for: 'earlier', manual_status: 'resend_requested' }
    m.deliveries = [invoice('earlier', 1, { status: 'sent' }), invoice('one', 2, resend), invoice('two', 3, resend)]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 2, released: 0 })
    expect(sentTo().sort()).toEqual(['one', 'two'])
  })
  it('25.30c: finds an earlier hold past 50 ignored updates and still sees a manual resend on the next run', async () => {
    m.subscriptions[1].metadata = { source: 'partner_api' }
    m.subscriptions[1].event_types = ['invoice.updated']
    const sent = invoice('sent', 1, { status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted' })
    const ignored = Array.from({ length: 52 }, (_, i) =>
      invoice('note' + i, i + 2, { status: 'skipped', waits_for: i ? 'note' + (i - 1) : 'sent' }))
    const paid = invoice('paid', 54, { waits_for: 'note51' })
    const otherCompany = invoice('other-company', 55, { status: 'blocked_tenant_state', company_id: 'other' })
    const otherSubscription = invoice('other-subscription', 56, { status: 'blocked_tenant_state', webhook_subscription_id: 'other' })
    const otherInvoice = invoice('other-invoice', 57, { status: 'blocked_tenant_state' })
    Object.assign(otherInvoice.domain_events as object, { aggregate_id: 'invoice_other' })
    m.pageSize = 10
    m.deliveries = [sent, ...ignored, paid, otherCompany, otherSubscription, otherInvoice]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ released: 1, sent: 0 })
    expect(sentTo()).toEqual([])
    expect(paid).toMatchObject({ waits_for: 'note51', attempts: 0 })
    expect(m.invoicePages.mock.calls.flat(2)).toEqual([...ignored.map(r => r.id), 'paid', 'sent'].sort())
    expect(m.invoicePages.mock.calls.length + m.afterPredecessorRead.mock.calls.length).toBeLessThanOrEqual(50)

    sent.status = 'sent'
    Object.assign(ignored[47], { status: 'queued', next_attempt_at: new Date(Date.now() + 300_000).toISOString() })
    paid.next_attempt_at = new Date().toISOString()
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ released: 1, sent: 0 })
    expect(at(paid)).toBeGreaterThan(at(ignored[47]))
    ignored[47].next_attempt_at = '2026-01-01T00:15:00Z'
    paid.next_attempt_at = new Date().toISOString()
    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['note47', 'paid'])
  })
  it.each(['sent', 'dead_letter', 'skipped', 'delivery_uncertain'])('goes when the earlier one is %s', async status => {
    m.deliveries = [row('sent', 0, { status }), row('paid', 1, { waits_for: 'sent' })]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 1, released: 0 })
  })
  it('does not count the read limit as a completed chain, or change the chain on a retry', async () => {
    const sent = invoice('sent', 1, { status: 'blocked_tenant_state' })
    const ignored = Array.from({ length: 50 }, (_, i) =>
      invoice('note' + i, i + 2, { status: 'skipped', waits_for: i ? 'note' + (i - 1) : 'sent' }))
    const paid = invoice('paid', 52, { waits_for: 'note49' })
    m.deliveries = [sent, ...ignored, paid]
    m.pageSize = 1
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ released: 1, sent: 0 })
    expect(m.invoicePages.mock.calls.length + m.afterPredecessorRead.mock.calls.length).toBe(50)
    expect(paid).toMatchObject({ waits_for: 'note49', status: 'queued', attempts: 0 })
    expect(at(paid)).toBeGreaterThan(Date.now() + 50_000)
    m.pageSize = 500
    sent.status = 'skipped'
    paid.next_attempt_at = new Date().toISOString()
    await dispatchDueWebhookDeliveries()
    expect(sentTo()).toEqual(['paid'])
  })
  it('uses the newer invoice snapshot if the immediate predecessor was re-queued during the read', async () => {
    const sent = invoice('sent', 1, { status: 'sent' })
    const ignored = invoice('ignored', 2, { status: 'skipped', waits_for: 'sent' })
    const paid = invoice('paid', 3, { waits_for: 'ignored' })
    m.deliveries = [sent, ignored, paid]
    m.afterPredecessorRead.mockImplementationOnce(previous => { previous.status = 'queued' })
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ released: 1, sent: 0 })
    expect(ignored.status).toBe('queued')
    expect(sentTo()).toEqual([])
  })
  it.each([
    { status: 'sent', company_id: 'other' },
    { status: 'sent', webhook_subscription_id: 'other' },
    { status: 'sent', waits_for: 'paid' },
    { status: 'sent', waits_for: undefined },
    { status: 'unknown' },
  ])('does not approve an unverified predecessor %j', async patch => {
    m.deliveries = [row('sent', 0, patch), row('paid', 1, { waits_for: 'sent' })]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 0, released: 1 })
    expect(sentTo()).toEqual([])
  })
  it.each([['failed', 0], ['blocked_tenant_state', 0], ['sent', 1]])('25.30c: looks past a stopped one to the first, which is %s', async (status, sent) => {
    m.deliveries = [row('first', 0, { status, attempts: 1, next_attempt_at: new Date(Date.now() + 300_000).toISOString() }), row('sent', 0, { status: 'skipped', waits_for: 'first' }), row('paid', 1, { waits_for: 'sent' })]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent, released: 1 - sent })
  })
  it('keeps its own attempts when it is held on a retry', async () => {
    m.deliveries = [row('sent', 0, { status: 'processing', locked_at: new Date().toISOString() }), row('paid', 1, { waits_for: 'sent', status: 'failed', attempts: 2 })]
    await dispatchDueWebhookDeliveries()
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 2 })
  })
})
