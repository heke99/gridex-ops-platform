/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful delivery database port */
// API-122, API-123, API-124, API-125, API-126: claimed webhook jobs that never reached transport
// return to the queue, Vault keys are read only for the claimed batch into a run-scoped map,
// the tenant decision is not repeated three times per delivery, and a batch stops starting
// transports that would overrun its worker budget.
// JOBS-01 (audit 2026-12-02): a pre-transport failure for one job does not strand the
// rest of the claimed batch in `processing` (later misread as delivery_uncertain).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  deliveries: [] as Record<string, unknown>[], subscriptions: [] as Record<string, unknown>[],
  failSubscriptionRead: false, vaultReads: [] as string[], failVaultFor: null as string | null,
  transport: vi.fn(async (input: { url: string; headers: Headers; body: string; signal: AbortSignal }) => ({ status: 200, ok: true, body: `accepted ${input.url}` })),
  decision: vi.fn(async () => ({ allowed: true, company_status: 'active' })),
}))
// GDPR art. 18 port (20261203020080): no customer in this fixture is restricted.
vi.mock('@/lib/gdpr/restriction', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/gdpr/restriction')>(), isOutboundItemProcessingRestricted: async () => false,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  async rpc(name: string, args: { p_subscription_id: string }) {
    if (name !== 'gridex_read_webhook_signing_secret_v1') throw new Error(`unexpected rpc ${name}`)
    m.vaultReads.push(args.p_subscription_id)
    if (m.failVaultFor === args.p_subscription_id) return { data: null, error: { code: '08006', message: 'synthetic vault outage' } }
    return { data: `vault-secret-${args.p_subscription_id}`, error: null }
  },
  from(table: string) {
    let patch: Record<string, unknown> | null = null
    let selecting = false
    const predicates: Array<(row: Record<string, unknown>) => boolean> = []
    let single = false
    const matches = (row: Record<string, unknown>) => predicates.every(p => p(row))
    const q: any = {
      select: () => { selecting = true; return q }, order: () => q, limit: () => q,
      update: (value: Record<string, unknown>) => { patch = value; return q },
      eq: (key: string, value: unknown) => { predicates.push(row => row[key] === value); return q },
      in: (key: string, values: unknown[]) => { predicates.push(row => values.includes(row[key])); return q },
      not: () => q,
      lt: (key: string, value: string) => { predicates.push(row => row[key] != null && new Date(String(row[key])) < new Date(value)); return q },
      lte: (key: string, value: string) => { predicates.push(row => row[key] != null && new Date(String(row[key])) <= new Date(value)); return q },
      maybeSingle: () => { single = true; return q },
      async then(resolve: (v: unknown) => unknown, reject: (v: unknown) => unknown) {
        let result: { data: unknown; error: unknown }
        if (table === 'integration_api_clients') result = { data: [{ id: 'client_synthetic', company_id: 'company_synthetic', status: 'active' }], error: null }
        else if (table === 'webhook_subscriptions' && !patch && selecting && !single && m.failSubscriptionRead) {
          result = { data: null, error: { code: '08006', message: 'synthetic subscription read outage' } }
        } else {
          const source = table === 'webhook_deliveries' ? m.deliveries : m.subscriptions
          const rows = source.filter(matches)
          if (patch) rows.forEach(row => Object.assign(row, patch))
          result = { data: single ? rows[0] ?? null : rows.map(row => ({ ...row })), error: null }
        }
        return Promise.resolve(result).then(resolve, reject)
      },
    }
    return q
  },
} }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: m.decision }))
vi.mock('@/lib/integrations/publicWebhookTransport', () => ({ postPublicWebhook: m.transport }))
import { dispatchDueWebhookDeliveries } from '@/lib/integrations/webhooks'

function subscription(kind: string, extra: Record<string, unknown> = {}) {
  return {
    id: `subscription_${kind}`, company_id: 'company_synthetic', api_client_id: 'client_synthetic',
    status: 'active', endpoint_url: `https://${kind}.example.invalid/receiver`, event_types: ['customer.updated'],
    signing_secret_ref: `VAULT_${kind.toUpperCase()}`, timeout_ms: 1000, max_attempts: 3,
    custom_headers: {}, metadata: {}, failure_count: 0, ...extra,
  }
}
function delivery(kind: string, extra: Record<string, unknown> = {}) {
  return {
    id: `delivery_${kind}`, company_id: 'company_synthetic', webhook_subscription_id: `subscription_${kind}`,
    domain_event_id: `event_${kind}`, event_type: 'customer.updated', status: 'queued', attempts: 0, max_attempts: 3,
    next_attempt_at: '2026-01-01T00:00:00Z', locked_at: null, locked_by: null,
    payload: { event_id: `event_${kind}`, event_type: 'customer.updated', created_at: '2026-01-01T00:00:00Z',
      organization_reference: 'organization_syntheticpublicreference123456', contract_schema_version: 'test',
      aggregate: { type: 'customer', reference: 'customer_syntheticpublicreference123456' }, data: { status: 'active' } },
    ...extra,
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.transport.mockClear(); m.decision.mockReset().mockResolvedValue({ allowed: true, company_status: 'active' })
  m.failSubscriptionRead = false; m.vaultReads = []; m.failVaultFor = null
  m.subscriptions = ['a', 'b', 'idle'].map(kind => subscription(kind))
  m.deliveries = [delivery('a'), delivery('b', { status: 'failed', attempts: 1 })]
  for (const key of Object.keys(process.env)) if (key.startsWith('WEBHOOK_SIGNING_SECRET_VAULT_')) delete process.env[key]
})

describe('webhook dispatch claim lifecycle', () => {
  it('returns claimed jobs to their queue state when the post-claim subscription read fails (API-122)', async () => {
    m.failSubscriptionRead = true
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'synthetic subscription read outage' })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'queued', attempts: 0, locked_at: null, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_at: null, locked_by: null })
  })

  it('reads Vault keys only for the claimed batch and none for an empty queue (API-123)', async () => {
    m.deliveries = []
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 0 })
    expect(m.vaultReads).toEqual([])
    m.deliveries = [delivery('a')]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 1, sent: 1 })
    expect(m.vaultReads).toEqual(['subscription_a'])
  })

  it('limits a Vault read failure to the affected subscription (API-123)', async () => {
    m.failVaultFor = 'subscription_a'
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ processed: 2, sent: 1, failed: 1 })
    expect(m.deliveries[0]).toMatchObject({ status: 'failed', failure_reason: 'webhook_signing_secret_unavailable', locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'sent' })
  })

  it('signs from a run-scoped map without touching process.env (API-124)', async () => {
    const before = { ...process.env }
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 2 })
    expect(process.env).toEqual(before)
    const signatures = m.transport.mock.calls.map(([input]) => input.headers)
    expect(signatures).toHaveLength(2)
  })

  it('asks for the tenant decision once per company at claim and at each delivery and transport boundary (API-125)', async () => {
    m.deliveries = [delivery('a'), delivery('b')]
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 2 })
    // claim (1 per company) + delivery boundary (2) + transport boundary (2); was 6 before API-125
    expect(m.decision).toHaveBeenCalledTimes(5)
  })

  it('rechecks the tenant at the delivery boundary when it is paused after the claim', async () => {
    m.deliveries = [delivery('a')]
    m.decision
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' })
      .mockResolvedValue({ allowed: false, company_status: 'paused', reason_code: 'tenant_paused' } as never)
    m.failVaultFor = 'subscription_a' // a pre-transport failure must not be recorded as a delivery attempt
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 0 })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_paused', attempts: 0, locked_by: null })
  })

  it('rechecks the tenant at the transport boundary when it is paused during delivery preparation', async () => {
    m.deliveries = [delivery('a')]
    m.decision
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' })
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' })
      .mockResolvedValue({ allowed: false, company_status: 'closed', reason_code: 'tenant_closed' } as never)
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 0 })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'tenant_closed' })
  })

  it('behåller tidigare försök och släpper bara oskickade besked när stoppet kommer mitt i en körning', async () => {
    const ok = { allowed: true, company_status: 'active' }
    const pause = { allowed: false, company_status: 'active', reason_code: 'platform_outbound_paused' }
    m.decision.mockResolvedValueOnce(ok).mockResolvedValueOnce(ok).mockResolvedValueOnce(ok)
      .mockResolvedValueOnce(ok).mockResolvedValueOnce(pause)
    const retry = structuredClone(m.deliveries[1])
    expect(await dispatchDueWebhookDeliveries()).toMatchObject({ processed: 1, sent: 1, failed: 0, released: 1 })
    expect(m.deliveries[0]).toMatchObject({ status: 'sent', attempts: 1 })
    expect(m.deliveries[1]).toMatchObject(retry)
    expect(await dispatchDueWebhookDeliveries()).toMatchObject({ processed: 1, sent: 1 })
    expect(m.deliveries[1]).toMatchObject({ status: 'sent', attempts: 2 })
    expect(m.transport.mock.calls.map(([post]) => post.url)).toEqual(m.subscriptions.slice(0, 2).map(row => row.endpoint_url))
  })

  it('börjar inte skicka om tiden tog slut under sista kontrollen', async () => {
    let now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const ok = { allowed: true, company_status: 'active' }
    m.decision.mockResolvedValueOnce(ok).mockResolvedValueOnce(ok).mockImplementationOnce(async () => {
      now += 1_500
      return ok
    })
    expect(await dispatchDueWebhookDeliveries(25, { budgetMs: 2_000 })).toMatchObject({ processed: 0, sent: 0, released: 2 })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'queued', attempts: 0, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_by: null })
  })

  it('releases unstarted jobs instead of holding them past the worker budget (API-126)', async () => {
    let clock = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => clock)
    m.transport.mockImplementationOnce(async (input) => { clock += 25_000; return { status: 200, ok: true, body: `accepted ${input.url}` } })
    m.subscriptions = [subscription('a', { timeout_ms: 30_000 }), subscription('b', { timeout_ms: 30_000 })]
    await expect(dispatchDueWebhookDeliveries(25, { budgetMs: 40_000 })).resolves.toMatchObject({ processed: 1, sent: 1, released: 1 })
    expect(m.transport).toHaveBeenCalledTimes(1)
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_at: null, locked_by: null })
  })

  it('returns the unstarted rest of the batch when a per-delivery tenant read fails (JOBS-01)', async () => {
    m.decision
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' }) // claim
      .mockRejectedValueOnce(Object.assign(new Error('synthetic tenant read outage'), { code: '08006' }))
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'synthetic tenant read outage' })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'queued', attempts: 0, locked_at: null, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_at: null, locked_by: null })
  })

  it('returns only jobs that never reached transport after an earlier job was sent (JOBS-01)', async () => {
    m.decision
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' }) // claim
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' }) // delivery a
      .mockResolvedValueOnce({ allowed: true, company_status: 'active' }) // transport a
      .mockRejectedValueOnce(new Error('synthetic tenant read outage')) // delivery b
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'synthetic tenant read outage' })
    expect(m.transport).toHaveBeenCalledTimes(1)
    expect(m.deliveries[0]).toMatchObject({ status: 'sent', attempts: 1 })
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_at: null, locked_by: null })
  })

  it('never releases a job whose transport was accepted when recording the outcome fails (JOBS-01)', async () => {
    m.deliveries = [delivery('a'), delivery('b')]
    m.transport.mockImplementationOnce(async (input) => {
      // The receiver accepted; an operator command then moves the row before the outcome is written.
      m.deliveries[0].status = 'cancelled'
      return { status: 200, ok: true, body: `accepted ${input.url}` }
    })
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'webhook_delivery_uncertain_status_not_persisted' })
    expect(m.transport).toHaveBeenCalledTimes(1)
    expect(m.deliveries[0]).toMatchObject({ status: 'cancelled', attempts: 0 })
    expect(m.deliveries[1]).toMatchObject({ status: 'queued', attempts: 0, locked_at: null, locked_by: null })
  })

  it('returns the whole claimed batch when the claim-time tenant decision fails (JOBS-01)', async () => {
    m.decision.mockRejectedValueOnce(new Error('synthetic tenant read outage'))
    await expect(dispatchDueWebhookDeliveries()).rejects.toMatchObject({ message: 'synthetic tenant read outage' })
    expect(m.transport).not.toHaveBeenCalled()
    expect(m.deliveries[0]).toMatchObject({ status: 'queued', attempts: 0, locked_at: null, locked_by: null })
    expect(m.deliveries[1]).toMatchObject({ status: 'failed', attempts: 1, locked_at: null, locked_by: null })
  })
})
