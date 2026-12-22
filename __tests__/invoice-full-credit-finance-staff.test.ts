import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import FullCreditFinanceReviewPage from '@/app/admin/billing/full-credit-reviews/page'

const id = 'f91c0075-0000-4000-8000-000000000001'
const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), fetch: vi.fn(), redirect: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }))
vi.mock('@/lib/auth/requirePermissionServer', () => ({ requirePermissionServer: mocks.requirePermission }))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requirePermission.mockResolvedValue({ email: null, permissions: ['billing_adjustment.full_credit_decide', 'billing_underlay.read'] })
  mocks.redirect.mockImplementation(() => { throw new Error('redirected to Staff') })
  vi.stubGlobal('fetch', mocks.fetch)
})
afterEach(() => vi.unstubAllGlobals())

async function render(intent?: string | string[]) {
  return renderToStaticMarkup(await FullCreditFinanceReviewPage({ searchParams: Promise.resolve({ intent }) }))
}

it('opens the dedicated Staff lookup using finance authority and no speculative review call', async () => {
  const html = await render()
  expect(mocks.requirePermission).toHaveBeenCalledExactlyOnceWith('billing_adjustment.full_credit_decide')
  expect(html).toContain('Ekonomigranskning av helkredit')
  expect(html).toContain('href="/admin/billing"')
  expect(html).toContain('method="get"')
  expect(html).toContain('action="/admin/billing/full-credit-reviews"')
  expect(html).toContain('name="intent"')
  expect(html).not.toContain('Läser ekonomigranskningen')
  expect(html).not.toContain('Registrera ekonomibeslut')
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('boots a case-specific finance reader for the valid passed intent', async () => {
  const html = await render(id.toUpperCase())
  expect(html).toContain(id.toUpperCase())
  expect(html).toContain('Läser ekonomigranskningen')
  expect(html).not.toContain('Registrera ekonomibeslut')
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it.each(['invalid id', [id, id], '', id + 'suffix'])('does not mount the review reader for bad or ambiguous input (%j)', async intent => {
  const html = await render(intent)
  expect(html).toContain('Ange ett giltigt ärende-ID från helkreditbegäran.')
  expect(html).not.toContain('Läser ekonomigranskningen')
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('does not render even a known intent when the Staff permission guard denies navigation', async () => {
  mocks.requirePermission.mockRejectedValueOnce(new Error('synthetic finance permission denied'))

  await expect(render(id)).rejects.toThrow('synthetic finance permission denied')
  expect(mocks.fetch).not.toHaveBeenCalled()
})


it('does not rely on a platform-role bypass for the dedicated finance page', async () => {
  mocks.requirePermission.mockResolvedValueOnce({ email: null, permissions: [], isPlatformAdmin: true })
  await expect(render(id)).rejects.toThrow('redirected to Staff')
  expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith('/admin')
  expect(mocks.fetch).not.toHaveBeenCalled()
})

it('gives a finance-only Staff member a valid return path', async () => {
  mocks.requirePermission.mockResolvedValueOnce({ email: null, permissions: ['billing_adjustment.full_credit_decide'] })
  const html = await render(id)
  expect(html).toContain('href="/admin"')
  expect(html).toContain('Till översikten')
  expect(html).toContain('Läser ekonomigranskningen')
})
