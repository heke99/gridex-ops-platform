import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ effects: [] as string[] }))
const company = '11111111-1111-4111-8111-111111111111'
const foreign = '22222222-2222-4222-8222-222222222222'
vi.mock('@/lib/tenant/scope', () => ({
  assertUserCanOperateCompany: vi.fn(async (_actor: string, target: string) => target),
  requireOperationalCompanyId: vi.fn(async () => foreign),
}))
vi.mock('@/lib/admin/apiGuards', async original => ({
  ...await original<typeof import('@/lib/admin/apiGuards')>(),
  requireAdminApiAccess: vi.fn(async () => ({ guard: { userId: 'actor', companyId: company, roles: ['finance'], permissions: ['billing.write', 'pricing.write'], isAdmin: true, isPlatformAdmin: false, email: null } })),
}))
vi.mock('@/lib/billing/manualUnderlayGeneration', () => ({ generateManualUnderlaysForCompany: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return {} } }))
vi.mock('@/lib/billing/invoiceReadiness', () => ({
  getBillingPeriodLock: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return null },
  lockBillingPeriod: async ({ companyId, status }: { companyId: string; status: string }) => { state.effects.push(companyId); return { status } },
  unlockBillingPeriod: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return { status: 'reopened' } },
}))
vi.mock('@/lib/pricing/engine', () => ({
  calculatePricingPreviewForUnderlay: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return { status: 'success' } },
  calculatePricingPreviewForBillingMonth: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return { underlays: 1, errors: [] } },
}))
vi.mock('@/lib/pricing/lockFreshPreview', () => ({
  lockFreshPricingPreview: async ({ companyId }: { companyId: string }) => { state.effects.push(companyId); return { ok: true, pricingRunId: 'run' } },
}))
import { POST as generate } from '@/app/api/internal/billing/generate-underlay/route'
import { GET as readLock, POST as writeLock } from '@/app/api/internal/billing/period-locks/route'
import { POST as preview } from '@/app/api/internal/pricing/preview/route'
import { POST as reprice } from '@/app/api/internal/pricing/reprice/route'
import { POST as lockPreview } from '@/app/api/internal/pricing/lock-preview/route'
import { assertCompanyAccessForGuard } from '@/lib/tenant/entityGuards'
import { requireOperationalCompanyId } from '@/lib/tenant/scope'
beforeEach(() => { state.effects = []; vi.clearAllMocks() })
describe('Internal operations use the company whose permissions were checked', () => {
  it.each([generate, writeLock, preview, reprice, lockPreview])('keeps writes in the guard company despite another default membership order', async handler => {
    const response = await handler(new Request('https://example.invalid/internal', { method: 'POST', body: JSON.stringify({ billing_month: '2026-10', billing_underlay_id: 'underlay', pricing_run_id: 'run' }) }))
    expect(response.status).toBe(200); expect(state.effects).toEqual([company]); expect(requireOperationalCompanyId).not.toHaveBeenCalled()
  })
  it('keeps reads in the guard company', async () => {
    expect((await readLock(new Request('https://example.invalid/internal?billing_month=2026-10'))).status).toBe(200)
    expect(state.effects).toEqual([company]); expect(requireOperationalCompanyId).not.toHaveBeenCalled()
  })
  it('rejects a foreign document company even if a second membership resolver would select it', async () => {
    await expect(assertCompanyAccessForGuard(foreign, { userId: 'actor', companyId: company, roles: ['finance'], permissions: ['billing.read'], isPlatformAdmin: false })).rejects.toThrow('behörighet')
    expect(requireOperationalCompanyId).not.toHaveBeenCalled()
  })
})

describe('billing period lock validates its calendar period', () => {
  it.each(['2026-00', '2026-13', '1999-12'])('rejects invalid month %s on reads and writes', async billingMonth => {
    const read = await readLock(new Request('https://example.invalid/internal?billing_month=' + billingMonth))
    const write = await writeLock(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billingMonth }),
    }))

    expect(read.status).toBe(400)
    expect(write.status).toBe(400)
    expect(state.effects).toEqual([])
  })

  it.each([
    { selector: { action: 'unlok' }, error: 'action måste vara lock, unlock eller reopen.' },
    { selector: { action: 7 }, error: 'action måste vara lock, unlock eller reopen.' },
    { selector: { action: 'lock', status: 'close' }, error: 'status måste vara locked, exported eller closed.' },
    { selector: { status: false }, error: 'status måste vara locked, exported eller closed.' },
  ])('does not replace invalid operation selectors with a lock: $selector', async ({ selector, error }) => {
    const response = await writeLock(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billing_month: '2026-10', ...selector }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(state.effects).toEqual([])
  })

  it.each([
    { selector: {}, status: 'locked' },
    { selector: { action: 'lock', status: 'exported' }, status: 'exported' },
    { selector: { action: 'lock', status: 'closed' }, status: 'closed' },
    { selector: { action: 'unlock' }, status: 'reopened' },
    { selector: { action: 'reopen' }, status: 'reopened' },
  ])('keeps the previous transition for valid selectors: $selector', async ({ selector, status }) => {
    const response = await writeLock(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billing_month: '2026-10', ...selector }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: { lock: { status } } })
    expect(state.effects).toEqual([company])
  })

  it('rejects a null JSON payload without applying a period lock', async () => {
    const response = await writeLock(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: 'null',
    }))

    expect(response.status).toBe(400)
    expect(state.effects).toEqual([])
  })
})

describe('pricing routes reject invalid input before pricing effects', () => {
  it.each([preview, reprice, lockPreview])('rejects null JSON', async handler => {
    const response = await handler(new Request('https://example.invalid/internal', { method: 'POST', body: 'null' }))
    expect(response.status).toBe(400)
    expect(state.effects).toEqual([])
  })

  it.each(['2026-00', '2026-13'])('rejects invalid preview month %s', async billingMonth => {
    const response = await preview(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billingMonth }),
    }))
    expect(response.status).toBe(400)
    expect(state.effects).toEqual([])
  })

  it.each([
    { billingMonth: '1999-12' },
    { billing_month: '2201-01', persist: false },
  ])('rejects out-of-range preview year before calling the pricing engine: %o', async body => {
    const response = await preview(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify(body),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'billing_underlay_id eller billing_month måste anges.' })
    expect(state.effects).toEqual([])
  })

  it('still previews an explicit underlay before considering the month', async () => {
    const response = await preview(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billing_underlay_id: 'underlay', billingMonth: '1999-12', billing_month: '2201-01' }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ data: { status: 'success' } })
    expect(state.effects).toEqual([company])
  })
})


describe('billing month aliases identify one write period', () => {
  it.each([
    { route: 'generate-underlay', handler: generate },
    { route: 'period-locks', handler: writeLock },
    { route: 'pricing preview', handler: preview },
  ])('rejects disagreement before $route writes', async ({ handler }) => {
    const response = await handler(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billing_month: '2026-09', billingMonth: '2026-10' }),
    }))

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'billing_month och billingMonth måste ange samma fakturamånad.' })
    expect(state.effects).toEqual([])
  })

  it.each([generate, writeLock, preview])('accepts matching aliases without changing existing billing authority', async handler => {
    const response = await handler(new Request('https://example.invalid/internal', {
      method: 'POST',
      body: JSON.stringify({ billing_month: '2026-09', billingMonth: '2026-09' }),
    }))

    expect(response.status).toBe(200)
    expect(state.effects).toEqual([company])
  })
})
