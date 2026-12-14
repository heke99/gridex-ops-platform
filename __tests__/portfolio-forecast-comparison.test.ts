import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { PortfolioInsightsPanel } from '@/components/admin/analytics/CustomerPortfolioViews'
import type { ForecastAccuracyRow } from '@/lib/analytics/customerPortfolio'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))

function comparison(row: Partial<ForecastAccuracyRow>, unavailable = false) {
  const html = renderToStaticMarkup(createElement(PortfolioInsightsPanel, {
    insights: {
      churnReasons: [], cohorts: [], zones: [], expiringPoa: [],
      accuracy: [{ comparisonStatus: 'unverified_population', month: '2026-07-01', forecastKwh: 100, actualKwh: 25, diffKwh: -75, diffPercent: -75, ...row }],
      unavailable: unavailable ? ['accuracy'] : [],
    },
  }))
  return html.split('Prognos mot utfall')[1].split('</section>')[0]
}

afterEach(() => { vi.useRealTimers() })

it('labels the current Stockholm month as provisional and preserves the reported quantities', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-30T22:00:00Z'))
  const card = comparison({})
  expect(card).toContain('Preliminärt')
  expect(card).toContain('100 kWh')
  expect(card).toContain('25 kWh')
  expect(card).not.toContain('%')
})

it('does not publish an apparent historic deviation without a matching population and coverage', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-31T22:00:00Z'))
  const card = comparison({ actualKwh: 1000, diffKwh: 900, diffPercent: 900 })
  expect(card).not.toContain('Preliminärt')
  expect(card).not.toContain('%')
  expect(card).toContain('1 MWh')
  expect(card).toContain('mätpunkter')
})

it('keeps reported zero distinct from a missing or unavailable reading', () => {
  const zero = comparison({ actualKwh: 0, diffPercent: -100 })
  expect(zero).toContain('0 MWh')
  expect(zero).not.toContain('%')
  const missing = comparison({ actualKwh: null, diffPercent: null })
  expect(missing).not.toContain('0 MWh')
  expect(missing).toContain('–')
  expect(comparison({}, true)).toContain('Underlaget kunde inte läsas')
})
