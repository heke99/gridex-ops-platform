// H34: partneranrop ska kosta som motsvarande kund- och webbplatsanrop, inte alltid 10.
import { describe, expect, it } from 'vitest'
import { publicRouteCost } from '@/lib/api/publicRouteRegistry'
import { partnerPublicOpenApi } from '@/lib/partner-api/businessOpenApi'

const cost = (method: string, path: string) => publicRouteCost(method, `/api/partner/v1${path}`)

describe('kostnad per partneranrop', () => {
  it('120 läsningar ryms i en gräns på 120 per minut', () => {
    expect(120 * cost('GET', '/customer/kund_1')).toBeLessThanOrEqual(120)
    expect(120 * cost('GET', '/contract/avtal_1/state')).toBeLessThanOrEqual(120)
  })

  it('varje dokumenterad partnerväg har en medvetet vald klass', () => {
    const costs = Object.entries(partnerPublicOpenApi.paths as Record<string, Record<string, unknown>>).flatMap(([path, item]) =>
      Object.keys(item).filter((method) => ['get', 'post', 'delete'].includes(method))
        .map((method) => [`${method.toUpperCase()} ${path}`, cost(method.toUpperCase(), path.replace(/\{[^}]+\}/g, 'ref_1'))] as const))
    expect(costs.length).toBeGreaterThan(10)
    const expensive = costs.filter(([, value]) => value === 10).map(([route]) => route).sort()
    expect(expensive).toEqual(['GET /customer/{customer_id}/site/{site_id}/measurement', 'GET /location', 'POST /price'])
    for (const [route, value] of costs.filter(([name]) => !expensive.includes(name))) {
      expect(value, route).toBe(route.startsWith('GET ') ? 1 : 3)
    }
  })

  it('äldre vägar i plural kostar lika mycket', () => {
    expect(cost('GET', '/customers/a')).toBe(1)
    expect(cost('GET', '/customers/a/invoices')).toBe(1)
    expect(cost('GET', '/sites/a')).toBe(1)
    expect(cost('GET', '/sites/a/measurements')).toBe(10)
    expect(cost('POST', '/contracts')).toBe(3)
    expect(cost('DELETE', '/webhooks/subscriptions/a')).toBe(3)
  })

  it('okända vägar och metoder får den högsta kostnaden', () => {
    expect(cost('GET', '/nagot-annat')).toBe(10)
    expect(cost('DELETE', '/customer/a')).toBe(10)
    expect(publicRouteCost('GET', '/api/partner/v2/customer/a')).toBe(10)
  })
})
