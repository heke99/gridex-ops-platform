import React, { type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  company: '00000000-0000-4000-8000-000000000001',
  customer: '00000000-0000-4000-8000-000000000002',
  sites: [] as Record<string, string | null>[],
  points: [] as Record<string, string | null>[],
  reads: [] as Array<{ table: string; query: URLSearchParams }>,
  cap: Infinity,
  repeatPoints: false,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'> & { prefetch?: boolean }) => {
  const anchor = { ...props }
  delete anchor.prefetch
  return React.createElement('a', anchor)
} }))
vi.mock('@/lib/customer-portal/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/db')>(),
  getCustomerPortalContext: async () => ({ companyId: fixture.company, customerIds: [fixture.customer] }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const client = createClient('http://127.0.0.1:54321', 'synthetic-portal-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const table = url.pathname.split('/').at(-1)!
      const query = url.searchParams
      fixture.reads.push({ table, query })
      let rows = [...(table === 'customer_sites' ? fixture.sites : fixture.points)]
      for (const [key, value] of query) {
        if (['select', 'order', 'limit'].includes(key)) continue
        if (key === 'or') {
          const cursor = /^\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.gt\.([^)]+)\)\)$/.exec(value)
          if (!cursor || cursor[1] !== cursor[2]) throw Error('Unexpected cursor filter')
          const [, time, , id] = cursor
          if (table === 'metering_points' && fixture.repeatPoints) continue
          rows = rows.filter(row => row.created_at! < time || (row.created_at === time && row.id! > id))
        } else if (value.startsWith('eq.')) rows = rows.filter(row => row[key] === value.slice(3))
        else if (value.startsWith('in.(')) rows = rows.filter(row => value.slice(4, -1).split(',').includes(row[key] ?? ''))
        else throw Error(`Unexpected filter: ${key}`)
      }
      const order = query.get('order')?.split(',') ?? []
      rows.sort((a, b) => {
        for (const column of order) {
          const [key, direction] = column.split('.')
          const comparison = String(a[key]).localeCompare(String(b[key]))
          if (comparison) return direction === 'desc' ? -comparison : comparison
        }
        return 0
      })
      const count = rows.length
      const page = rows.slice(0, Math.min(fixture.cap, Number(query.get('limit') ?? count)))
      return Response.json(page, {headers: {'Content-range': page.length ? `0-${page.length - 1}/${count}` : `*/${count}`}})
    } },
  })
  return { supabaseService: client }
})

import Page from '@/app/portal/anlaggningar/page'

function id(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
}
const createdAt = '2026-11-10T10:00:00.000001Z'
const site = (index: number) => ({ id: id(index + 10), customer_id: fixture.customer, company_id: fixture.company,
  created_at: createdAt, site_name: `Plats ${index}`, status: 'active' })
const point = (index: number, siteId: string) => ({ id: id(index + 2000), site_id: siteId, customer_id: fixture.customer,
  company_id: fixture.company, created_at: createdAt, meter_point_id: `Mätare ${index}`, status: 'active' })
async function render(search: Record<string, string> = {}) {
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(search) }))
}
function nextPage(html: string) {
  const href = html.match(/href="([^"]+)"[^>]*>Nästa sida<\/a>/)?.[1]
  if (!href) return null
  return Object.fromEntries(new URL(href.replaceAll('&amp;', '&'), 'http://localhost').searchParams)
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-portal-cursor-key')
  fixture.customer = id(2)
  fixture.sites = []
  fixture.points = []
  fixture.reads = []
  fixture.cap = Infinity
  fixture.repeatPoints = false
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

it.each([1000, 17])('keeps all 105 owned sites and 315 linked meters reachable at transport cap %i', async cap => {
  fixture.cap = cap
  const owned = Array.from({ length: 105 }, (_, i) => site(i + 1))
  fixture.sites = [...owned]
  fixture.points = owned.flatMap((row, i) => [1, 2, 3].map(n => point(i * 3 + n, row.id)))
  fixture.sites.push({ ...site(106), company_id: id(9), site_name: 'Utomstående anläggning' })
  fixture.points.push({ ...point(316, owned[0].id), company_id: id(9), meter_point_id: 'Utomstående mätare' })
  const all = []
  let params: Record<string, string> | null = {}
  for (let page = 0; params && page < 12; page++) {
    const markup = await render(params)
    all.push(markup)
    params = nextPage(markup)
  }
  const markup = all.join('')
  expect(params).toBeNull()
  expect(Array.from(markup.matchAll(/>Plats (\d+)<\/h2>/g), match => Number(match[1]))).toEqual(Array.from({ length: 105 }, (_, i) => i + 1))
  expect(Array.from(markup.matchAll(/>Mätare (\d+)<\/div>/g), match => Number(match[1]))).toEqual(Array.from({ length: 315 }, (_, i) => i + 1))
  expect(markup).not.toContain('Utomstående')
})

it('rejects a continuation issued to another customer scope before reading any rows', async () => {
  fixture.cap = 1
  fixture.sites = [site(1), site(2)]
  const next = nextPage(await render())
  expect(next).not.toBeNull()
  fixture.customer = id(7)
  fixture.reads = []
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const markup = await render(next!)
  expect(markup).toContain('Anläggningarna kan inte visas just nu. Försök igen.')
  expect(markup).toContain('Visa första sidan')
  expect(markup).not.toContain('Inga anläggningar är kopplade')
  expect(fixture.reads).toEqual([])
})

it('keeps sites visible and marks meter data unavailable if a transport page repeats', async () => {
  const owned = site(1)
  fixture.sites = [owned]
  fixture.points = [point(1, owned.id), point(2, owned.id)]
  fixture.cap = 1
  fixture.repeatPoints = true
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const markup = await render()
  expect(markup).toContain('Plats 1')
  expect(markup).toContain('Elmätarna kan inte visas just nu.')
  expect(markup).not.toContain('Inga mätpunkter är kopplade')
  expect(fixture.reads.filter(row => row.table === 'metering_points')).toHaveLength(2)
})

it('loads every meter for a selected owned site and keeps rejected site selection isolated', async () => {
  const owned = site(1), foreign = { ...site(2), customer_id: id(7) }
  fixture.sites = [owned, foreign]
  fixture.points = Array.from({ length: 271 }, (_, i) => point(i + 1, owned.id))
  const markup = await render({ site_id: owned.id })
  expect(markup.match(/>Mätare \d+<\/div>/g)).toHaveLength(271)
  expect(markup).toContain('Visa alla anläggningar')
  expect(await render({ site_id: foreign.id })).toContain('Anläggningen kunde inte öppnas')
  expect(fixture.reads.filter(row => row.table === 'metering_points').every(row => row.query.get('site_id') === `in.(${owned.id})`)).toBe(true)
})
