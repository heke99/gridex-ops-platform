import { expect, it, vi } from 'vitest'
import { exportActivity } from '@/lib/analytics/activityExport'
import { activityReport } from '@/lib/analytics/activityReport'
vi.mock('@/lib/analytics/activityReport', () => ({
  activityReport: vi.fn(),
  mandates: { signed: 'Signerade fullmakter' },
}))
const get = (params: string) => exportActivity('company', new URLSearchParams(params))
it('rejects missing scope, repeated format and unverified companies', async () => {
  expect((await get('format=csv')).status).toBe(400)
  expect((await get('format=csv&format=xlsx&expected_company_id=a')).status).toBe(400)
  expect(activityReport).not.toHaveBeenCalled()
  vi.mocked(activityReport).mockRejectedValueOnce(new Error('private'))
  const denied = await get('format=csv&expected_company_id=a')
  expect(denied.status).toBe(403)
  expect(await denied.text()).not.toContain('private')
})
it('exports the same selected metric and protects CSV text cells', async () => {
  vi.mocked(activityReport).mockResolvedValue({
    current: { from: '2026-03-01', to: '2026-03-31' },
    previous: { from: '2026-02-01', to: '2026-02-28' },
    lines: [{ company: '=FORMULA', key: 'Signerade fullmakter', current: 3, previous: 2 }],
  } as Awaited<ReturnType<typeof activityReport>>)
  const csv = await get('format=csv&expected_company_id=a')
  expect(csv.headers.get('cache-control')).toContain('no-store')
  expect(await csv.text()).toContain("'=FORMULA;Signerade fullmakter;3;2")
  const excel = await get('format=xlsx&expected_company_id=a')
  expect(new Uint8Array(await excel.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([80, 75]))
})

it('separates platform changes from the current company and retains the signed default', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { default: ActivityReport } = await import('@/components/admin/analytics/ActivityReport')
  vi.mocked(activityReport).mockResolvedValueOnce({
    date: '2026-03-01',
    period: 'month',
    mandate: 'signed',
    platformId: 'p1',
    companies: [{ id: 'one', name: 'Bolag A' }],
    platforms: [
      { id: 'p1', name: 'Alpha' },
      { id: 'p2', name: 'Beta' },
    ],
    current: { from: '2026-03-01', to: '2026-03-31', start: '', end: '' },
    previous: { from: '2026-02-01', to: '2026-02-28', start: '', end: '' },
    lines: [{ company: 'Bolag A', key: 'Signerade fullmakter', current: 4, previous: 2 }],
  })
  const html = renderToStaticMarkup(
    await ActivityReport({
      mode: 'whitelabel',
      searchParams: Promise.resolve({ company: 'one', platform: 'p1' }),
    }),
  )
  const forms = html
    .split('<form')
    .slice(1)
    .map((text) => text.split('</form>')[0])
  expect(forms.find((f) => f.includes('<select') && f.includes('value="p2"'))).not.toContain('name="company"')
  expect(forms.find((f) => f.includes('name="company"'))).toContain('value="signed"')
  expect(html).toContain('company=one')
})
