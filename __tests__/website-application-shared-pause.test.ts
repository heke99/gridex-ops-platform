import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tenantContextForIntegration } from '@/lib/tenant/context'
import { loadTenantWebsiteFlowReadiness } from '@/lib/integrations/tenantWebsiteReadiness'
import { WEBSITE_CHECKOUT_REQUIRED_SCOPES, CUSTOMER_PORTAL_REQUIRED_SCOPES } from '@/lib/integrations/websiteIntegrationContract'
import { POST } from '@/app/api/v1/website/customer-applications/route'

const ports = vi.hoisted(() => ({
  auth: vi.fn(), application: vi.fn(), queueable: true, reason: new Map<string, string>(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: ports.auth, logIntegrationApiRequest: vi.fn(),
}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: vi.fn() }))
vi.mock('@/lib/website/customerApplications', () => ({ processWebsiteCustomerApplication: ports.application }))
vi.mock('@/lib/tenant/operationPolicy', () => ({
  getTenantOperationDecision: async (_company: string, operation: string) => ({
    allowed: !ports.reason.has(operation), reason_code: ports.reason.get(operation) ?? 'allowed',
  }),
}))
vi.mock('@/lib/website/customerApplicationAutomationReadiness', () => ({
  evaluateCustomerApplicationAutomationReadiness: async () => ({
    ready: true, warnings: [], checks: {
      verified_customer_email_sender: true, required_email_sender_queueable: ports.queueable,
      required_email_templates_active: true, required_email_rules_active: true, automation_user_configured: true,
      automation_user_verified: true, cron_secret_configured: true, runtime_contract_ready: true,
      manual_operations_mailbox_ready: true,
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      if (table === 'integration_api_requests' || table === 'platform_usage_events') return { insert: async () => ({ error: null }) }
      if (!['companies', 'tenant_website_readiness_v', 'webhook_subscriptions'].includes(table)) throw Error(table)
      return {
        select() { return this }, eq() { return this }, count: 1, error: null,
        async maybeSingle() {
          return { error: null, data: table === 'companies' ? {
            status: 'active', external_tenant_reference: 'test', customer_portal_url: 'https://portal.example.invalid',
          } : {
            has_public_contracts: true, has_terms: true, has_privacy_policy: true, has_withdrawal: true,
            has_power_of_attorney_text: true, has_price_terms: true, has_verified_sender: true, has_mail_templates: true,
          } }
        },
      }
    },
  },
}))

const client = {
  id: '00000000-0000-4000-8000-000000000011', company_id: '00000000-0000-4000-8000-000000000012',
  name: 'Prov', key_prefix: 'prov', secret_hash: 'prov', status: 'active', allowed_ips: [],
  allowed_origins: ['https://portal.example.invalid'], rate_limit_per_minute: 10, expires_at: null,
  scopes: [...WEBSITE_CHECKOUT_REQUIRED_SCOPES, ...CUSTOMER_PORTAL_REQUIRED_SCOPES],
}
const readiness = () => loadTenantWebsiteFlowReadiness({ companyId: client.company_id, client })
const submit = () => POST(new NextRequest('https://ops.example.invalid/api/v1/website/customer-applications', {
  method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': 'signup-1' }, body: '{}',
}))
const pause = 'platform_outbound_paused'
beforeEach(() => {
  ports.reason.clear()
  ports.queueable = true
  ports.auth.mockResolvedValue({
    ok: true, client, context: tenantContextForIntegration({ companyId: client.company_id, clientId: client.id, scopes: client.scopes }),
  })
  ports.application.mockClear().mockResolvedValue({
    ok: true, status: 200, body: { data: { application_number: 'PROV-01', status: 'accepted' } },
  })
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => { vi.restoreAllMocks() })

it('tar emot anmälan under gemensamt stopp och visar att kundmejlet väntar', async () => {
  ports.reason.set('email.send', pause)
  ports.reason.set('webhook.deliver', pause)
  const status = await readiness()
  expect(status.website_checkout_ready).toBe(true)
  expect(status.blockers).toEqual([])
  expect(status.warnings).toContainEqual(expect.objectContaining({ code: 'email_delivery_paused', message: expect.stringContaining('väntar') }))
  expect(status.operations['email.send']).toEqual({ allowed: false, reason_code: pause })
  expect(status.checks.operation_email_allowed).toBe(false)
  expect(status.webhook_delivery_ready).toBe(false)
  expect((await submit()).status).toBe(200)
  expect(ports.application).toHaveBeenCalledTimes(1)
  expect(ports.application).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'signup-1' }))
  ports.reason.clear()
  expect((await readiness()).warnings).toEqual([])
})

it.each(['tenant_paused', 'platform_outbound_paused_unknown', 'decision_missing'])(
  'stoppar fortfarande anmälan vid %s', async reason => {
    ports.reason.set('email.send', reason)
    expect((await submit()).status).toBe(409)
    expect(ports.application).not.toHaveBeenCalled()
  })

it('behåller kraven på fungerande mejlkö och övriga bolagsbeslut även under gemensamt stopp', async () => {
  ports.reason.set('email.send', pause)
  ports.queueable = false
  expect((await submit()).status).toBe(409)
  ports.queueable = true
  ports.reason.set('contract_channel.sell', pause)
  expect((await submit()).status).toBe(409)
  expect(ports.application).not.toHaveBeenCalled()
})
