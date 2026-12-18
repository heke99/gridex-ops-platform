// OPS-1711-06 (port of #1218): the consumption list shows customer-facing
// reading type and quality labels, never the stored raw codes.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import PortalConsumptionPage from '@/app/portal/forbrukning/page'

const rows = vi.hoisted(() => ({ values: [] as Record<string, unknown>[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'c', customerIds: ['k'], branding: { brandName: 'Testbolaget' } }),
  listPortalConsumptionPage: async () => ({ values: rows.values, months: [] }),
}))

function value(id: string, readingType: string | null, quality: string | null) {
  return {
    id, customer_id: 'k', metering_point_id: '00000000-0000-4000-8000-000000000001', meter_point_id: '735999000000000001',
    value_kwh: 5.25, reading_type: readingType, quality_code: quality,
    period_start: '2026-10-01T00:00:00Z', period_end: '2026-10-01T01:00:00Z', created_at: '2026-10-02T00:00:00Z',
  }
}

async function render() {
  return renderToStaticMarkup(await PortalConsumptionPage())
}

it('labels known reading types and quality codes in Swedish', async () => {
  rows.values = [
    value('a', 'consumption', 'measured'),
    value('b', 'production', 'estimated'),
    value('c', 'consumption', 'calculated'),
    value('d', 'consumption', 'preliminary'),
  ]
  const html = await render()
  for (const label of ['Förbrukning', 'Produktion', 'Uppmätt värde', 'Uppskattat värde', 'Beräknat värde', 'Preliminärt värde']) {
    expect(html).toContain(label)
  }
  expect(html).toContain('Mätpunkts-ID 735999000000000001')
})

it('never exposes unknown or missing raw codes', async () => {
  rows.values = [value('x', 'provider_unknown_reading', 'provider_unknown_quality'), value('y', null, null)]
  const html = await render()
  expect(html).not.toContain('provider_unknown_reading')
  expect(html).not.toContain('provider_unknown_quality')
  expect(html).not.toContain('ingen kvalitetskod')
  expect(html).toContain('Okänd mättyp')
  expect(html).toContain('Okänd kvalitet')
  expect(html).toContain('Mättyp ej angiven')
  expect(html).toContain('Kvalitet ej angiven')
})
