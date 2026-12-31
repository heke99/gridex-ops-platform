// Aktörstestet görs under uppstarten. Då måste bolaget gå att välja, men stängda bolag ska inte synas.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ companies: [] as Row[] }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({}) }))
vi.mock('@/app/admin/ediel/test-center/actions', () => ({ prepareEdielTestCenterRunAction: vi.fn(), releaseEdielTestRunLockAction: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  let rows = table === 'companies' ? io.companies : []
  const keep = (test: (row: Row) => boolean) => { rows = rows.filter(test); return query }
  const query = {
    select: () => query, order: () => query, is: () => query,
    eq: (key: string, value: unknown) => keep(row => row[key] === value),
    in: (key: string, values: unknown[]) => keep(row => values.includes(row[key])),
    not: (key: string, _op: string, list: string) => keep(row => !list.slice(1, -1).split(',').includes(String(row[key]))),
    or: (text: string) => keep(row => text.split(',').some(part => { const [key, , value] = part.split('.'); return String(row[key]) === value })),
    limit: (count: number) => { rows = rows.slice(0, count); return query },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return query
} } }))
const page = async () => renderToStaticMarkup(await (await import('@/app/admin/ediel/test-center/page')).default({}))
const company = (id: string, status: string, lifecycle_status: string, is_active: boolean) => ({ id, name: `Bolag ${id}`, status, lifecycle_status, is_active })

it('visar bolag under uppstart men inte stängda eller pausade', async () => {
  io.companies = [company('aktivt', 'active', 'active', true), company('nytt', 'onboarding', 'onboarding', false),
    company('stangt', 'closed', 'closed', false), company('stoppat', 'onboarding', 'suspended', false), company('pausat', 'paused', 'active', true)]
  const html = await page()
  expect(html).toContain('value="aktivt"')
  expect(html).toContain('Bolag nytt (under uppstart)')
  for (const id of ['stangt', 'stoppat', 'pausat']) expect(html).not.toContain(`value="${id}"`)
})
it('visar fler än hundra bolag', async () => {
  io.companies = Array.from({ length: 150 }, (_, i) => company(`b${i}`, 'active', 'active', true))
  expect(await page()).toContain('value="b149"')
})
it('certifieringssidan kallar inte kodprov för godkännanden', async () => {
  const html = renderToStaticMarkup(await (await import('@/app/admin/ediel/certification/page')).default())
  expect(html).toContain('Skyddad regression')
  expect(html).toContain('href="/admin/platform/actor-testing"')
  expect(html).not.toMatch(/>Godkända<|>Godkänd</)
})
