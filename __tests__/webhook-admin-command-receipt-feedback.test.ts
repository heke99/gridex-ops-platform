import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import WebhookDeliveriesPage from '@/app/admin/webhooks/deliveries/page'
import {
  markWebhookDeliveryIgnoredAction, resendWebhookDeliveryAction, sendWebhookTestEventAction,
} from '@/app/admin/webhooks/actions'

const fixture = vi.hoisted(() => ({
  writeGuard: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  revalidate: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (href: string) => { throw new Error(href) } }))
vi.mock('next/cache', () => ({ revalidatePath: fixture.revalidate }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageAccess: async () => ({ userId: actor, permissions: ['integrations.write'] }),
  isPlatformAdminContext: () => false,
  requireCompanyScopedActionAccess: fixture.writeGuard,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: company, isPlatformAdmin: false }),
}))
vi.mock('@/lib/admin/websiteIntegrationOps', () => ({
  listWebhookCommandAvailability: async () => new Map(),
  listWebhookDeliveries: async () => [],
  listWebhookSubscriptions: async () => [],
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:1', 'synthetic-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fixture.fetch },
    }),
  }
})

const id = (n: number) => `2026a053-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = id(1)
const actor = id(2)
const target = id(3)
const requestId = id(4)
const path = '/admin/webhooks/deliveries'

function commandForm() {
  const form = new FormData()
  form.set('company_id', company)
  form.set('subscription_id', target)
  form.set('delivery_id', target)
  form.set('delivery_status', 'failed')
  form.set('request_id', requestId)
  return form
}

async function follow(action: (form: FormData) => Promise<void>) {
  let location: string | null = null
  try {
    await action(commandForm())
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith(path + '?')) throw error
    location = error.message
  }
  expect(location).not.toBeNull()
  const query = new URL(location!, 'http://127.0.0.1:1').searchParams
  const markup = renderToStaticMarkup(await WebhookDeliveriesPage({ searchParams: Promise.resolve(Object.fromEntries(query)) }))
  return { markup, query }
}

beforeEach(() => {
  fixture.writeGuard.mockReset().mockResolvedValue({ userId: actor })
  fixture.fetch.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('http://127.0.0.1:1')
    expect(url.pathname).toBe('/rest/v1/rpc/gridex_admin_webhook_command_v1')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      p_company_id: company, p_actor_id: actor, p_target_id: target, p_request_id: requestId,
    })
    return Response.json({ applied: true })
  })
  fixture.revalidate.mockClear()
})

it.each([
  { action: sendWebhookTestEventAction, notice: 'Testhändelsen har skapats.' },
  { action: resendWebhookDeliveryAction, notice: 'Leveransen har lagts i kö igen.' },
  { action: markWebhookDeliveryIgnoredAction, notice: 'Leveransen har markerats som hanterad.' },
])('preserves the receipt-backed notice $notice', async ({ action, notice }) => {
  const { markup, query } = await follow(action)
  expect(markup).toContain('role="status"')
  expect(markup).toContain(notice)
  expect(query.has('success')).toBe(true)
  expect(fixture.revalidate).toHaveBeenCalledWith(path)
  expect(fixture.writeGuard).toHaveBeenCalledWith(company, { anyOf: ['integrations.write'] })
})

it('keeps a definite changed/unavailable target separate from unconfirmed action outcomes', async () => {
  fixture.fetch.mockResolvedValueOnce(Response.json({ code: 'P0002', message: 'Private fixture details' }, { status: 404 }))
  const { markup, query } = await follow(resendWebhookDeliveryAction)
  expect(query.get('error')).toBe('action_unavailable')
  expect(markup).toContain('Åtgärden kunde inte utföras.')
  expect(markup).not.toContain('Private fixture details')
})

it.each([
  { outcome: 'missing result', response: () => Promise.resolve(Response.json(null)) },
  { outcome: 'receipt declined', response: () => Promise.resolve(Response.json({ applied: false })) },
  { outcome: 'interrupted database transport', response: () => Promise.reject(new TypeError('Private fixture transport detail')) },
])('shows an unconfirmed outcome for $outcome without claiming a queue effect', async ({ response }) => {
  fixture.fetch.mockImplementationOnce(response)
  const { markup, query } = await follow(resendWebhookDeliveryAction)
  expect(query.get('error')).toBe('action_unconfirmed')
  expect(markup).toContain('role="alert"')
  expect(markup).toContain('Åtgärdens resultat kunde inte bekräftas.')
  expect(markup).toContain('Kontrollera leveranslistan innan du försöker igen.')
  expect(markup).not.toContain('Leveransen har lagts i kö igen.')
  expect(markup).not.toContain('Private fixture transport detail')
  expect(fixture.revalidate).not.toHaveBeenCalled()
})

it('keeps the company-scoped write guard ahead of any command receipt request', async () => {
  fixture.writeGuard.mockRejectedValueOnce(new Error('Company-scoped operation denied'))
  await expect(resendWebhookDeliveryAction(commandForm())).rejects.toThrow('Company-scoped operation denied')
  expect(fixture.fetch).not.toHaveBeenCalled()
})
