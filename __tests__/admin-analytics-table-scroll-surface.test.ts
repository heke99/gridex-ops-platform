// masterplan: GUI-015 (regression for 1053: analystabeller når alla kolumner på 320-390 px)
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({ default: 'a' }))

import { DeviationsTable, ForecastTable, GridOwnerForecastTable } from '@/app/admin/analytics/_components'

const surfaces = [
  ['Prognos per elområde', ForecastTable],
  ['Prognos per nätägare', GridOwnerForecastTable],
  ['Avvikelser', DeviationsTable],
] as const

it.each(surfaces)('%s wraps the table in a focusable, horizontally scrollable named region', (label, Component) => {
  const html = renderToStaticMarkup((Component as (props: { rows: never[] }) => ReactElement)({ rows: [] }))
  const wrapper = html.match(/^<div ([^>]*)><table/)?.[1] ?? ''
  expect(wrapper).toContain('role="region"')
  expect(wrapper).toContain(`aria-label="${label}"`)
  expect(wrapper).toContain('tabindex="0"')
  expect(wrapper).toMatch(/class="[^"]*\boverflow-x-auto\b/)
  expect(wrapper).toMatch(/class="[^"]*\bmax-w-full\b/)
  expect(html).toMatch(/<table class="[^"]*\bmin-w-full\b/)
})
