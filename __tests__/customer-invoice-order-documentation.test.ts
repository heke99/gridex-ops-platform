import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// API-164: the invoice list and the Portal Bundle intentionally keep their existing
// orders (behaviour proven in customer-invoice-public-projection.test.ts); the guide
// must state both orders so a portal does not assume they match.
const guide = readFileSync('docs/gridex-customer-portal-api.md', 'utf8')
const section = guide.split('## Invoice ordering')[1]?.split('\n## ')[0] ?? ''

describe('invoice ordering documentation', () => {
  it('states the paginated list order with its tie-breaker', () => {
    expect(section).toContain('GET /api/v1/customer/invoices')
    expect(section).toMatch(/created_at.*descending/i)
    expect(section).toMatch(/invoice_reference|tie/i)
  })

  it('states the Portal Bundle order and that it differs', () => {
    expect(section).toMatch(/portal-bundle/)
    expect(section).toMatch(/period_start.*descending/i)
    expect(section).toMatch(/differ/i)
  })
})
