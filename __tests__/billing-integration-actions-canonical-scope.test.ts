import { beforeEach, expect, it, vi } from 'vitest'

const ORIGINAL_REVISION = '2026-12-11T06:00:00.000Z'
const CHANGED_REVISION = '2026-12-11T06:01:00.000Z'
const io = vi.hoisted(() => ({
  companyId: 'guard-A' as string | null, platform: false, user: true,
  guard: vi.fn(), legacy: vi.fn(), provider: vi.fn(), dispatch: vi.fn(), clientId: vi.fn(),
  selection: vi.fn(), retry: vi.fn(), config: vi.fn(), ping: vi.fn(), audit: vi.fn(),
  filters: [] as Array<[string, unknown]>,
  connection: {} as Record<string, unknown>,
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: io.guard, isPlatformAdminContext: () => io.platform,
}))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: io.legacy,
  TenantCompanyRequiredError: class extends Error {
    constructor() { super('Kontot saknar ett aktivt bolag.'); this.name = 'TenantCompanyRequiredError' }
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: io.user ? { id: 'operator' } : null } }) },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from() {
    const filters: Array<[string, unknown]> = []
    let updates: Record<string, unknown> | undefined
    const run = () => {
      if (filters.some(([key, value]) => io.connection[key] !== value)) return { data: null, error: null }
      if (updates) Object.assign(io.connection, updates)
      return { data: { ...io.connection }, error: null }
    }
    const query = {
      select: () => query,
      update(values: Record<string, unknown>) { updates = values; return query },
      eq(key: string, value: unknown) { io.filters.push([key, value]); filters.push([key, value]); return query },
      maybeSingle: async () => run(),
      then(resolve: (result: unknown) => unknown) { return Promise.resolve(run()).then(resolve) },
    }
    return query
  },
} }))
vi.mock('@/lib/billing/providers/registry', () => ({
  InvoiceProviderConfigError: class extends Error { constructor(readonly code: string, message: string) { super(message) } },
  loadTenantInvoiceProviderSelection: io.selection,
  selectTenantInvoiceProvider: io.provider, setTenantInvoiceDispatchEnabled: io.dispatch, saveNordfinClientId: io.clientId,
}))
vi.mock('@/lib/billing/providerEventProcessor', () => ({ reprocessInvoiceProviderEventsForOperator: io.retry }))
vi.mock('@/lib/integrations/billing/capway/auth', () => ({
  resolveCapwayConnectionConfig: io.config,
  CapwayConnectionChangedError: class extends Error {},
}))
vi.mock('@/lib/integrations/billing/capway/client', () => ({ CapwayApticClient: class { ping = io.ping } }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: io.audit }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error('NEXT_REDIRECT:' + url) },
  unstable_rethrow: () => undefined,
}))

import {
  selectInvoiceProviderAction, setInvoiceDispatchEnabledAction, saveNordfinClientIdAction,
  testCapwayConnectionAction, reprocessInvoiceProviderEventsAction,
} from '@/app/admin/billing/integrations/actions'
import { InvoiceProviderConfigError } from '@/lib/billing/providers/registry'
import { CapwayConnectionChangedError } from '@/lib/integrations/billing/capway/auth'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const actions = [
  ['select provider', () => selectInvoiceProviderAction(form({ provider: 'capway_aptic', environment: 'production' })), 'selected', io.provider],
  ['enable dispatch', () => setInvoiceDispatchEnabledAction(form({ enabled: 'true' })), 'enabled', io.dispatch],
  ['save client ID', () => saveNordfinClientIdAction(form({ client_id: 'Nordfin-owned' })), 'nordfin_client_id_saved', io.clientId],
  ['test connection', () => testCapwayConnectionAction(), null, io.config],
  ['retry provider events', () => reprocessInvoiceProviderEventsAction(), null, io.retry],
] as const

beforeEach(() => {
  io.companyId = 'guard-A'; io.platform = false; io.user = true; io.filters = []
  io.connection = {
    id: 'connection', company_id: 'guard-A', environment: 'production', provider: 'capway_aptic',
    status: 'incomplete', readiness_issues: [], updated_at: ORIGINAL_REVISION,
  }
  io.guard.mockReset().mockImplementation(async () => ({ userId: 'operator', companyId: io.companyId,
    isPlatformAdmin: io.platform, roles: [], permissions: ['billing_underlay.export', 'pricing.write'] }))
  io.legacy.mockReset().mockResolvedValue({ companyId: 'legacy-B', companyName: 'Legacy B' })
  io.provider.mockReset().mockResolvedValue(undefined)
  io.dispatch.mockReset().mockResolvedValue(undefined)
  io.clientId.mockReset().mockResolvedValue(undefined)
  io.selection.mockReset().mockResolvedValue({ billing_provider_environment: 'production' })
  io.retry.mockReset().mockResolvedValue({ processed: 1, stillNeedsReview: 0, failed: 0 })
  io.config.mockReset().mockResolvedValue({ authMode: 'oauth' })
  io.ping.mockReset().mockResolvedValue({ ok: true })
  io.audit.mockReset().mockResolvedValue(undefined)
})

async function call(action: () => Promise<void>, redirect: string | null) {
  if (redirect) await expect(action()).rejects.toThrow('NEXT_REDIRECT:/admin/billing/integrations?provider=' + redirect)
  else await expect(action()).resolves.toBeUndefined()
}
it('PROD-274: knappen tar högst 100 händelser för valt bolag upp till 365 dagar bakåt', async () => {
  await reprocessInvoiceProviderEventsAction()
  expect(io.retry).toHaveBeenCalledExactlyOnceWith({ companyId: 'guard-A', limit: 100, maxAgeDays: 365 })
  expect(io.audit).toHaveBeenCalledWith(expect.objectContaining({
    companyId: 'guard-A', actorUserId: 'operator', action: 'invoice_provider_events_reprocessed',
  }))
})

it.each(actions)('%s writes only to the company authorized by the tenant guard', async (_name, action, redirect, writer) => {
  await call(action, redirect)
  expect(writer).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'guard-A' }))
  expect(io.guard).toHaveBeenCalledWith({ anyOf: ['billing_underlay.export', 'pricing.write'] })
  expect(io.legacy).not.toHaveBeenCalled()
  expect(io.filters.filter(([key]) => key === 'company_id').every(([, value]) => value === 'guard-A')).toBe(true)
})

it.each(actions)('%s retains the explicitly selected platform company', async (_name, action, redirect, writer) => {
  io.platform = true
  await call(action, redirect)
  expect(writer).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'guard-A' }))
  expect(io.legacy).not.toHaveBeenCalled()
})

it.each([false, true])('refuses a missing canonical company before provider writes (platform=%s)', async platform => {
  io.companyId = null; io.platform = platform
  await expect(selectInvoiceProviderAction(form({ provider: 'capway_aptic' }))).rejects.toThrow()
  expect(io.provider).not.toHaveBeenCalled()
  expect(io.legacy).not.toHaveBeenCalled()
})

it('keeps the existing authenticated-user check before changing provider settings', async () => {
  io.user = false
  await expect(selectInvoiceProviderAction(form({ provider: 'capway_aptic' }))).rejects.toThrow('Unauthorized')
  expect(io.provider).not.toHaveBeenCalled()
})

it('propagates the action permission refusal before any provider write', async () => {
  io.guard.mockRejectedValue(new Error('permission_denied'))
  await expect(selectInvoiceProviderAction(form({ provider: 'capway_aptic' }))).rejects.toThrow('permission_denied')
  expect(io.provider).not.toHaveBeenCalled()
})

it('preserves provider business-readiness errors while applying them to the authorized company', async () => {
  io.dispatch.mockRejectedValue(new InvoiceProviderConfigError('invoice_provider_connection_not_ready', 'not ready'))
  await expect(setInvoiceDispatchEnabledAction(form({ enabled: 'true' }))).rejects.toThrow('NEXT_REDIRECT:/admin/billing/integrations?provider=invoice_provider_connection_not_ready')
  expect(io.dispatch).toHaveBeenCalledWith({ companyId: 'guard-A', enabled: true, actorUserId: 'operator' })
})

it('does not let an unrelated legacy selection failure redirect a canonical company write', async () => {
  io.legacy.mockRejectedValue(new Error('legacy_membership_unavailable'))
  await call(() => selectInvoiceProviderAction(form({ provider: 'capway_aptic' })), 'selected')
  expect(io.provider).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'guard-A' }))
  expect(io.legacy).not.toHaveBeenCalled()
})

it.each(['paused', 'disabled'])('preserves %s after a successful diagnostic', async status => {
  io.connection.status = status
  await testCapwayConnectionAction()
  expect(io.connection.status).toBe(status)
  expect(io.connection.last_test_result).toMatchObject({ ok: true, billing_activation_allowed: false })
})

it.each(['paused', 'disabled'])('preserves %s after a failed diagnostic', async status => {
  io.connection.status = status
  io.ping.mockRejectedValue(new Error('Synthetic diagnostic failed'))
  await testCapwayConnectionAction()
  expect(io.connection.status).toBe(status)
  expect(io.connection.last_test_result).toMatchObject({ ok: false, billing_activation_allowed: false })
})

it.each([true, false])('preserves a concurrent pause regardless of diagnostic success (%s)', async ok => {
  io.connection.status = 'ready'
  const paused = { status: 'paused', updated_at: CHANGED_REVISION }
  io.ping.mockImplementationOnce(async () => {
    Object.assign(io.connection, paused)
    if (!ok) throw new Error('Synthetic diagnostic failed')
    return { ok: true }
  })
  await testCapwayConnectionAction()
  expect(io.connection).toMatchObject(paused)
  expect(io.connection.last_test_result).toBeUndefined()
  expect(io.audit).not.toHaveBeenCalled()
})

it('preserves a concurrent settings revision even if its status is unchanged', async () => {
  io.ping.mockImplementationOnce(async () => {
    io.connection.updated_at = CHANGED_REVISION
    return { ok: true }
  })
  await testCapwayConnectionAction()
  expect(io.connection).toMatchObject({ status: 'incomplete', updated_at: CHANGED_REVISION })
  expect(io.connection.last_test_result).toBeUndefined()
  expect(io.audit).not.toHaveBeenCalled()
})

it('records a successful diagnostic and makes a stable incomplete connection ready', async () => {
  const unrelated = { code: 'provider_configuration_review', message: 'Separat kontroll' }
  io.connection.readiness_issues = [
    { code: 'connection_test_required' },
    { code: 'connection_test_failed' },
    unrelated,
  ]
  await testCapwayConnectionAction()
  expect(io.connection.status).toBe('ready')
  expect(io.connection.last_test_result).toMatchObject({ ok: true, billing_activation_allowed: false })
  expect(io.connection.readiness_issues).toEqual([unrelated])
  expect(io.config).toHaveBeenCalledWith({
    companyId: 'guard-A', environment: 'production', allowIncompleteStatus: true,
    expectedConnection: { id: 'connection', status: 'incomplete', updatedAt: ORIGINAL_REVISION },
  })
})

it('does not send Ping or persist a diagnostic if the resolver cannot select the original revision', async () => {
  io.config.mockRejectedValue(new CapwayConnectionChangedError())
  await testCapwayConnectionAction()
  expect(io.ping).not.toHaveBeenCalled()
  expect(io.connection).toMatchObject({ status: 'incomplete', updated_at: ORIGINAL_REVISION })
  expect(io.connection.last_test_result).toBeUndefined()
  expect(io.audit).not.toHaveBeenCalled()
})
