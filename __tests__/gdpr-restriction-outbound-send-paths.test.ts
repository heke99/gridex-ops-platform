// finding: GDPR-RESTRICT-06 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// De verkliga sändvägarna frågar databasen (gridex_outbound_item_processing_restricted_v1,
// 20261203020080) omedelbart före transport och håller den begränsade kundens
// rad med blocked_reason customer_processing_restricted. Övriga rader i samma
// körning skickas. En misslyckad kontroll skickar ingenting (fail closed).
/* eslint-disable @typescript-eslint/no-explicit-any -- finite stateful database ports */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const port = vi.hoisted(() => ({
  client: null as unknown,
  restricted: new Set<string>(),
  restrictionError: false,
  rpcCalls: [] as Array<[string, Record<string, unknown>]>,
  sends: [] as Array<Record<string, unknown>>,
  transport: vi.fn(async () => ({ status: 200, ok: true, body: 'ok' })),
}))

vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return port.client } }))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: async () => ({ allowed: true, reason_code: 'ok', company_status: 'active' }),
}))
vi.mock('@/lib/email/providers', () => ({
  getEmailProvider: () => ({
    sendEmail: async (input: Record<string, unknown>) => {
      port.sends.push(input)
      return { providerMessageId: `msg-${port.sends.length}`, status: 'sent' as const }
    },
  }),
}))
vi.mock('@/lib/integrations/publicWebhookTransport', () => ({ postPublicWebhook: port.transport }))

import { claimEdielOutboxItemsWithProgress } from '@/lib/ediel/outbox/claimOutboxItems'
import { dispatchDueWebhookDeliveries } from '@/lib/integrations/webhooks'
import { processManualEmailOutbox } from '@/lib/email/manualEmailOutbox'

const CO = '11111111-1111-4111-8111-111111111111'

/** The restriction RPC of the real helper; other RPCs are handled per test. */
function restrictionRpc(name: string, args: Record<string, unknown>) {
  port.rpcCalls.push([name, args])
  if (name !== 'gridex_outbound_item_processing_restricted_v1') return null
  if (port.restrictionError) return { data: null, error: { message: 'connection reset' } }
  return { data: port.restricted.has(String(args.p_item_id)), error: null }
}

beforeEach(() => {
  port.restricted = new Set()
  port.restrictionError = false
  port.rpcCalls = []
  port.sends = []
  port.transport.mockClear()
})

describe('Ediel-utkorg: hålls vid claim, batchen fortsätter', () => {
  const blocks: Array<Record<string, unknown>> = []
  beforeEach(() => {
    blocks.length = 0
    port.client = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        const restriction = restrictionRpc(name, args)
        if (restriction) return restriction
        if (name === 'gridex_claim_ediel_outbox_progress_v1') {
          return { data: { staleTransitionCount: 0, items: ['ediel-eva', 'ediel-bo'].map((id) => ({
            id, company_id: CO, ediel_message_id: `${id}-message`, status: 'sending', environment: 'test' })) }, error: null }
        }
        if (name === 'canonical_block_claimed_ediel_outbox_item') { blocks.push(args); return { data: 'blocked_tenant_state', error: null } }
        throw new Error(`undeclared_rpc:${name}`)
      },
    }
  })

  it('håller den begränsade kundens meddelande och lämnar resten till sändning', async () => {
    port.restricted.add('ediel-eva')
    const result = await claimEdielOutboxItemsWithProgress({ workerId: 'worker-1', companyId: CO })
    expect(result.items.map((item) => item.id)).toEqual(['ediel-bo'])
    expect(result).toMatchObject({ claimed: 2, blocked: 1 })
    expect(blocks).toEqual([expect.objectContaining({ p_outbox_item_id: 'ediel-eva', p_worker_id: 'worker-1', p_reason: 'customer_processing_restricted' })])
    expect(port.rpcCalls).toContainEqual(['gridex_outbound_item_processing_restricted_v1',
      { p_company_id: CO, p_channel: 'ediel_outbox', p_item_id: 'ediel-eva' }])
  })

  it('en misslyckad kontroll släpper inget meddelande vidare', async () => {
    port.restrictionError = true
    await expect(claimEdielOutboxItemsWithProgress({ workerId: 'worker-1', companyId: CO })).rejects.toThrow('connection reset')
    expect(blocks).toEqual([])
  })
})

describe('Utgående webhooks: hålls omedelbart före nätverksanropet', () => {
  let deliveries: Record<string, unknown>[]
  let subscriptions: Record<string, unknown>[]
  beforeEach(() => {
    process.env.WEBHOOK_SIGNING_SECRET_GDPR_VALID = 'synthetic-test-secret-not-a-live-credential'
    subscriptions = [{
      id: 'subscription-1', company_id: CO, api_client_id: 'client-1', status: 'active', endpoint_url: 'https://receiver.example.invalid/hook',
      event_types: ['customer.updated'], signing_secret_ref: 'GDPR_VALID', timeout_ms: 1000, max_attempts: 3, custom_headers: {}, metadata: {}, failure_count: 0,
    }]
    deliveries = ['eva', 'bo'].map((who) => ({
      id: `delivery-${who}`, company_id: CO, webhook_subscription_id: 'subscription-1', domain_event_id: `event_${who}`,
      event_type: 'customer.updated', status: 'queued', attempts: 0, max_attempts: 3, next_attempt_at: '2026-01-01T00:00:00Z',
      locked_at: null, locked_by: null,
      payload: { event_id: `event_${who}`, event_type: 'customer.updated', created_at: '2026-01-01T00:00:00Z',
        organization_reference: 'organization_syntheticpublicreference123456', contract_schema_version: 'test',
        aggregate: { type: 'customer', reference: 'customer_syntheticpublicreference123456' }, data: { status: 'active' } },
    }))
    port.client = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        const restriction = restrictionRpc(name, args)
        if (restriction) return restriction
        throw new Error(`undeclared_rpc:${name}`)
      },
      from(table: string) {
        let patch: Record<string, unknown> | null = null
        let single = false
        const predicates: Array<(row: Record<string, unknown>) => boolean> = []
        const q: any = {
          select: () => q, order: () => q, limit: () => q,
          update: (value: Record<string, unknown>) => { patch = value; return q },
          eq: (key: string, value: unknown) => { predicates.push((row) => row[key] === value); return q },
          in: (key: string, values: unknown[]) => { predicates.push((row) => values.includes(row[key])); return q },
          lt: (key: string, value: string) => { predicates.push((row) => row[key] != null && new Date(String(row[key])) < new Date(value)); return q },
          lte: (key: string, value: string) => { predicates.push((row) => row[key] != null && new Date(String(row[key])) <= new Date(value)); return q },
          maybeSingle: () => { single = true; return q },
          then(resolve: (v: unknown) => unknown, reject: (v: unknown) => unknown) {
            let result: { data: unknown; error: unknown }
            if (table === 'integration_api_clients') result = { data: [{ id: 'client-1', company_id: CO, status: 'active' }], error: null }
            else {
              const rows = (table === 'webhook_deliveries' ? deliveries : subscriptions).filter((row) => predicates.every((p) => p(row)))
              if (patch) rows.forEach((row) => Object.assign(row, patch))
              result = { data: single ? rows[0] ?? null : rows.map((row) => ({ ...row })), error: null }
            }
            return Promise.resolve(result).then(resolve, reject)
          },
        }
        return q
      },
    }
  })

  it('håller leveransen med den begränsade kundens data utan räknat försök; den andra skickas', async () => {
    port.restricted.add('delivery-eva')
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 1, failed: 1 })
    expect(port.transport).toHaveBeenCalledTimes(1)
    expect(deliveries[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted', attempts: 0, locked_by: null })
    expect(deliveries[1]).toMatchObject({ status: 'sent' })
    expect(port.rpcCalls).toContainEqual(['gridex_outbound_item_processing_restricted_v1',
      { p_company_id: CO, p_channel: 'webhook_deliveries', p_item_id: 'delivery-eva' }])
  })

  it('en oklassad händelsetyp blockeras med orsak, utan nätverksanrop och utan räknat försök', async () => {
    deliveries[0].event_type = 'customer.secret_internal'
    ;(deliveries[0].payload as Record<string, unknown>).event_type = 'customer.secret_internal'
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 1, failed: 1 })
    expect(port.transport).toHaveBeenCalledTimes(1)
    expect(deliveries[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'webhook_event_type_unclassified', attempts: 0, locked_by: null })
    expect(port.rpcCalls.map(([, args]) => args.p_item_id)).not.toContain('delivery-eva')
  })

  it('kontrollen körs även vid omförsök; en hävd begränsning låter leveransen gå', async () => {
    deliveries.splice(1, 1)
    Object.assign(deliveries[0], { status: 'failed', attempts: 1 })
    port.restricted.add('delivery-eva')
    await dispatchDueWebhookDeliveries()
    expect(port.transport).not.toHaveBeenCalled()
    expect(deliveries[0]).toMatchObject({ status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted', attempts: 1 })

    port.restricted.clear()
    Object.assign(deliveries[0], { status: 'queued', blocked_reason: null, blocked_at: null })
    await expect(dispatchDueWebhookDeliveries()).resolves.toMatchObject({ sent: 1 })
    expect(port.transport).toHaveBeenCalledTimes(1)
    expect(deliveries[0]).toMatchObject({ status: 'sent', attempts: 2 })
    expect(port.rpcCalls.filter(([name]) => name === 'gridex_outbound_item_processing_restricted_v1')).toHaveLength(2)
  })

  it('en misslyckad kontroll skickar inget', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    port.restrictionError = true
    await dispatchDueWebhookDeliveries()
    expect(port.transport).not.toHaveBeenCalled()
    expect(deliveries.map((row) => row.status)).not.toContain('sent')
  })
})

describe('E-post till nätägare: hålls omedelbart före providern', () => {
  const REQ = '22222222-2222-4222-8222-222222222222'
  const OUT = '33333333-3333-4333-8333-333333333333'
  const GO = '44444444-4444-4444-8444-444444444444'
  let db: FakeDb
  beforeEach(() => {
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('GRIDEX_MANUAL_OPS_ENVIRONMENT', '')
    db = createFakeDb({
      manual_email_outbox: [{
        id: OUT, company_id: CO, request_id: REQ, to_email: 'anlaggning@owner.example', actual_recipient_email: 'anlaggning@owner.example',
        from_email: 'ops@gridex.example', reply_to: 'ops@gridex.example', subject: 'S', body_html: '<p>x</p>', body_text: 'x', attachments: [],
        status: 'queued', external_delivery: true, next_attempt_at: '2000-01-01T00:00:00.000Z', queued_at: '2026-10-01T00:00:00.000Z',
        attempts: 0, idempotency_key: 'manual-facility-request:key', provider_idempotency_key: 'manual-facility-request:key',
        recipient_resolution: { resolution_mode: 'real_grid_owner_contact', selected_to_email: 'anlaggning@owner.example' },
      }],
      grid_owner_information_requests: [{
        id: REQ, company_id: CO, customer_id: 'cu-1', customer_site_id: 'site-1', status: 'manual_email_queued', grid_owner_id: GO,
        poa_id: null, requires_poa: false, recipient_email: 'anlaggning@owner.example', recipient_contact_channel_id: null,
        metadata: { channel_type: 'facility_information_request' },
      }],
      grid_owner_contact_channels: [{
        id: 'cc-1', grid_owner_id: GO, company_id: null, channel_type: 'facility_information_request', email: 'anlaggning@owner.example',
        source: 'platform_default', is_enabled: true, is_verified: true, verified_at: '2026-09-01T00:00:00Z',
      }],
      customer_sites: [{ id: 'site-1', company_id: CO }],
      customers: [{ id: 'cu-1', company_id: CO }],
      powers_of_attorney: [],
      ediel_mailboxes: [],
    })
    const client = db.client as { from: (table: string) => unknown }
    port.client = {
      from: (table: string) => client.from(table),
      rpc: async (name: string, args: Record<string, unknown>) => {
        const restriction = restrictionRpc(name, args)
        if (restriction) return restriction
        throw new Error(`undeclared_rpc:${name}`)
      },
    }
  })

  it('håller e-post om en begränsad kund och skickar inget', async () => {
    port.restricted.add(OUT)
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(db.tables.manual_email_outbox[0]).toMatchObject({
      status: 'blocked_tenant_state', blocked_reason: 'customer_processing_restricted', locked_by: null })
    expect(port.rpcCalls).toContainEqual(['gridex_outbound_item_processing_restricted_v1',
      { p_company_id: CO, p_channel: 'manual_email_outbox', p_item_id: OUT }])
  })

  it('en misslyckad kontroll skickar inget', async () => {
    port.restrictionError = true
    await processManualEmailOutbox({ companyId: CO })
    expect(port.sends).toHaveLength(0)
    expect(db.tables.manual_email_outbox[0].status).not.toBe('sent')
  })
})
