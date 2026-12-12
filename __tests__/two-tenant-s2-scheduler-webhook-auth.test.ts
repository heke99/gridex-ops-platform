// Two-tenant step 2: cron/scheduler and inbound webhook routes act across all
// tenants, so their only boundary is the shared secret or provider signature.
// - Shared guards authorizeScheduledRequest and isAnalyticsCronAuthorized are
//   proven once each (missing / wrong / right secret).
// - Every cron and internal scheduler route, and every inbound webhook, is
//   called without a credential and with a wrong one while all secrets are
//   configured: each must refuse (401/403) before any database access.
// webhooks/billing/[provider] signature refusal is already proven by
// billing-provider-webhook-routing-oracle.test.ts (identical 401 for unverifiable calls).
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ touched: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  // Any database use before authentication is recorded; reads resolve empty.
  const chain = (label: string): unknown => new Proxy(function () { /* callable */ }, {
    get: (_target, key) => {
      if (key === 'then') return (resolve: (value: unknown) => unknown) => resolve({ data: /ingle/.test(label) ? null : [], error: null, count: 0 })
      return chain(`${label}.${String(key)}`)
    },
    apply: (_target, _this, args: unknown[]) => {
      const call = label.endsWith('.from') || label.endsWith('.rpc') ? `${label}(${String(args[0])})` : label
      io.touched.push(call)
      return chain(call)
    },
  })
  return { supabaseService: chain('supabaseService'), createServiceClient: () => chain('createServiceClient') }
})

const SECRET = 'two-tenant-s2-configured-secret-value-0001'
const WRONG = 'two-tenant-s2-wrong-secret-value-000000001'
const secretEnvs = ['CRON_SECRET', 'ANALYTICS_CRON_SECRET', 'BILLING_AUTOMATION_CRON_SECRET', 'CUSTOMER_DATA_PURGE_CRON_SECRET',
  'EDIEL_CRL_REFRESH_CRON_SECRET', 'PORTAL_RETENTION_CRON_SECRET', 'RECONCILIATION_CRON_SECRET', 'CUSTOMER_OPERATION_CRON_SECRET',
  'EDIEL_ACTOR_READINESS_CRON_SECRET', 'EDIEL_CRON_SECRET', 'EDIEL_INBOUND_CRON_SECRET', 'EDIEL_RELEASE_RECEIPT_SECRET',
  'EMAIL_OUTBOX_CRON_SECRET', 'GRIDEX_CRON_SECRET', 'GRID_AREA_IMPORT_CRON_SECRET', 'MANUAL_EMAIL_OUTBOX_CRON_SECRET',
  'MANUAL_INBOUND_CRON_SECRET', 'MANUAL_INBOUND_WEBHOOK_SECRET', 'OPS_HEALTH_CRON_SECRET', 'PRICING_CRON_SECRET',
  'TENANT_PROVISIONING_CRON_SECRET']
const savedEnv: Record<string, string | undefined> = {}
beforeAll(() => {
  for (const name of [...secretEnvs, 'RESEND_WEBHOOK_SECRET']) savedEnv[name] = process.env[name]
  for (const name of secretEnvs) process.env[name] = SECRET
  process.env.RESEND_WEBHOOK_SECRET = `whsec_${Buffer.from(SECRET).toString('base64')}`
})
afterAll(() => { for (const [name, value] of Object.entries(savedEnv)) if (value === undefined) delete process.env[name]; else process.env[name] = value })
beforeEach(() => { io.touched = [] })

describe('shared guard authorizeScheduledRequest', () => {
  let authorizeScheduledRequest: typeof import('@/lib/automation/scheduledAuth').authorizeScheduledRequest
  beforeAll(async () => { ({ authorizeScheduledRequest } = await import('@/lib/automation/scheduledAuth')) }, 120_000)
  const check = (headers: Record<string, string>) => authorizeScheduledRequest({
    request: new NextRequest('https://ops.example.test/api/cron/x', { headers }), dedicatedSecretEnv: 'RECONCILIATION_CRON_SECRET', allowVercelCron: true,
  })
  it('refuses a missing or wrong secret', () => {
    expect(check({})).toBe(false)
    expect(check({ authorization: `Bearer ${WRONG}` })).toBe(false)
    expect(check({ 'x-cron-secret': WRONG })).toBe(false)
    expect(check({ authorization: 'Bearer ' })).toBe(false)
  })
  it('accepts the configured secret (positive control)', () => {
    expect(check({ authorization: `Bearer ${SECRET}` })).toBe(true)
    expect(check({ 'x-cron-secret': SECRET })).toBe(true)
  })
})

describe('shared guard isAnalyticsCronAuthorized', () => {
  let isAnalyticsCronAuthorized: typeof import('@/lib/analytics/cron').isAnalyticsCronAuthorized
  beforeAll(async () => { ({ isAnalyticsCronAuthorized } = await import('@/lib/analytics/cron')) }, 120_000)
  const check = (headers: Record<string, string>) => isAnalyticsCronAuthorized(new NextRequest('https://ops.example.test/api/cron/x', { headers }))
  it('refuses a missing or wrong secret', () => {
    expect(check({})).toBe(false)
    expect(check({ authorization: `Bearer ${WRONG}` })).toBe(false)
    expect(check({ 'x-cron-secret': WRONG })).toBe(false)
  })
  it('accepts the configured secret (positive control)', () => {
    expect(check({ authorization: `Bearer ${SECRET}` })).toBe(true)
  })
})

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? routeFiles(path) : name === 'route.ts' ? [path] : []
  })
}
// Scheduler routes: everything under app/api/cron plus internal routes that authenticate with a scheduler secret.
const schedulerRoutes = [
  ...routeFiles('app/api/cron'),
  'app/api/internal/customer-operations/cron/route.ts', 'app/api/internal/ediel/release-receipt/route.ts',
  'app/api/internal/email/outbox/process/route.ts', 'app/api/internal/inbound-mail/cron/route.ts',
  'app/api/internal/manual-email/outbox/process/route.ts', 'app/api/internal/manual-inbound/cron/route.ts',
  'app/api/internal/platform/grid-areas/import/cron/route.ts', 'app/api/internal/system/health/route.ts',
  'app/api/internal/tenant-provisioning/cron/route.ts', 'app/api/internal/webhooks/dispatch/route.ts',
].sort()
type Handler = (request: NextRequest, context?: unknown) => Promise<Response>
const loaded: Record<string, Record<string, Handler>> = {}
beforeAll(async () => {
  for (const file of [...schedulerRoutes, 'app/api/webhooks/manual-inbound/route.ts', 'app/api/webhooks/resend/route.ts']) {
    const routeModule = await import(`@/${file.replace(/\.ts$/, '')}`) as Record<string, unknown>
    loaded[file] = Object.fromEntries(['GET', 'POST'].filter(method => typeof routeModule[method] === 'function').map(method => [method, routeModule[method] as Handler]))
  }
}, 120_000)

const credentials = { 'no credential': {}, 'a wrong bearer and x-cron-secret': { authorization: `Bearer ${WRONG}`, 'x-cron-secret': WRONG } }
describe.each(schedulerRoutes)('%s', file => {
  it.each(Object.entries(credentials))('refuses %s before any database access', async (_label, headers) => {
    const methods = Object.entries(loaded[file])
    expect(methods.length).toBeGreaterThan(0)
    for (const [method, handler] of methods) {
      const response = await handler(new NextRequest(`https://ops.example.test/${file}`, {
        method, headers: { 'content-type': 'application/json', ...headers }, ...(method === 'POST' ? { body: '{}' } : {}),
      }), { params: Promise.resolve({}) })
      expect({ method, status: response.status }).toEqual({ method, status: expect.toSatisfy((status: number) => status === 401 || status === 403) })
      // The only permitted effect is the outbox route's own refusal audit row.
      expect(io.touched.filter(call => !call.startsWith('supabaseService.from(tenant_email_outbox_runs)'))).toEqual([])
    }
  })
})

describe('inbound webhooks refuse an unsigned or wrongly signed call', () => {
  it('manual-inbound: wrong secret -> 401, nothing stored', async () => {
    const response = await loaded['app/api/webhooks/manual-inbound/route.ts'].POST(new NextRequest('https://ops.example.test/api/webhooks/manual-inbound', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${WRONG}`, 'x-webhook-secret': WRONG },
      body: JSON.stringify({ mailbox: 'support@tenant-a.example', from: 'x@example.com', subject: 'hi', text: 'x' }),
    }))
    expect(response.status).toBe(401)
    expect(io.touched).toEqual([])
  })

  it('resend: forged svix signature -> 401, nothing stored', async () => {
    const response = await loaded['app/api/webhooks/resend/route.ts'].POST(new NextRequest('https://ops.example.test/api/webhooks/resend', {
      method: 'POST', headers: { 'content-type': 'application/json', 'svix-id': 'msg_forged', 'svix-timestamp': String(Math.floor(Date.now() / 1000)),
        'svix-signature': `v1,${Buffer.from(WRONG).toString('base64')}` },
      body: JSON.stringify({ type: 'email.delivered', data: { email_id: 'forged' } }),
    }))
    expect(response.status).toBe(401)
    expect(io.touched).toEqual([])
  })
})
