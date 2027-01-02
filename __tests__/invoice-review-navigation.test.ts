import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { invoiceReviewPage, InvoiceReviewNavigation } from '@/app/admin/billing/InvoiceReviewNavigation'

const month = '2026-11'
const all = Array.from({ length: 5_000 }, (_, i) => i + 1)

it('covers every invoice exactly once without truncating the month or changing its order', () => {
  const snapshot = [...all]
  const first = invoiceReviewPage(all, undefined)
  expect(first).toMatchObject({ page: 1, total: 5_000, pages: 100 })
  expect(first.rows).toHaveLength(50)
  const pages = Array.from({ length: first.pages }, (_, index) => invoiceReviewPage(all, String(index + 1)))
  expect(pages.flatMap((p) => p.rows)).toEqual(snapshot)
  expect(all).toEqual(snapshot)
})

it('preserves the billing month and customer across links, with no stale action notices', () => {
  const html = renderToStaticMarkup(
    createElement(InvoiceReviewNavigation, {
      month,
      customer: 'sample&sent=1',
      total: 101,
      page: 2,
      pages: 3,
    }),
  )
  expect(html).toContain('Sida 2 av 3')
  expect(html).toContain('Föregående')
  expect(html).toContain('Nästa')
  for (const page of [1, 3]) {
    expect(html).toContain(
      '/admin/billing?month=2026-11&amp;invoice_page=' + page + '&amp;customer=sample%26sent%3D1#fakturaunderlag',
    )
  }
})

it('clamps a shrinking result set and leaves a single page without navigation', () => {
  expect(invoiceReviewPage(all.slice(0, 51), '100')).toMatchObject({ page: 2, rows: [51] })
  for (const invalid of ['0', '-1', '1e3', '2.7', ['2'], '1'.repeat(90)]) {
    expect(invoiceReviewPage(all, invalid).page).toBe(1)
  }
  expect(invoiceReviewPage([], '3')).toEqual({ page: 1, pages: 1, total: 0, rows: [] })
  expect(
    renderToStaticMarkup(
      createElement(InvoiceReviewNavigation, {
        month,
        customer: null,
        total: 50,
        pages: 1,
        page: 1,
      }),
    ),
  ).toBe('')
})
