import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import GridOwnerAgreementsPage from '@/app/admin/agreements/grid-owners/page'

type Agreement = {
  id: string
  status: string
  valid_from: string | null
  valid_to: string | null
  updated_at: string
  signed_at?: string | null
  external_agreement_number?: string | null
}

const fixture = vi.hoisted(() => ({
  agreements: [] as Agreement[],
  reads: [] as URL[],
  failCount: false,
  countHeader: undefined as string | null | undefined,
  pageRemoved: false,
  authorize: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: fixture.authorize }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/agreements/GridOwnerAgreementForm', () => ({ default: () => null }))
vi.mock('@/app/admin/agreements/grid-owners/actions', () => ({ archiveGridOwnerAgreementAction: async () => {}, completeGridOwnerAgreementEvidenceAction: async () => {} }))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: string }) => createElement('a', { href }, children),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'local-test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input))
          if (!url.pathname.endsWith('/grid_owner_access_agreements') && !url.pathname.endsWith('/gridex_grid_owner_party_register_v1')) return Response.json([])
          fixture.reads.push(url)
          const status = url.searchParams.get('status')?.replace(/^eq\./, '')
          let rows = fixture.agreements.filter((row) => !status || row.status === status)
          for (const value of url.searchParams.getAll('or')) {
            const match = /^\((valid_from|valid_to)\.is\.null,\1\.(lte|gte)\.(\d{4}-\d{2}-\d{2})\)$/.exec(value)
            if (!match) throw new Error('Unexpected validity filter in the request')
            const key = match[1] as 'valid_from' | 'valid_to'
            rows = rows.filter((row) => row[key] === null || (
              match[2] === 'lte' ? row[key] <= match[3] : row[key] >= match[3]
            ))
          }
          const total = rows.length
          if (init?.method === 'HEAD') {
            if (fixture.failCount) return new Response(null, { status: 400 })
            const countHeader = fixture.countHeader === undefined ? `*/${total}` : fixture.countHeader
            return new Response(null, { headers: countHeader === null ? {} : { 'content-range': countHeader } })
          }
          const order = (url.searchParams.get('order') ?? '').split(',')
          rows = rows.toSorted((left, right) => {
            for (const part of order) {
              const key = part.split('.')[0] as 'updated_at' | 'id'
              const compared = String(right[key]).localeCompare(String(left[key]))
              if (compared) return compared
            }
            return 0
          })
          const offset = Number(url.searchParams.get('offset') ?? '0')
          if (fixture.pageRemoved && offset > 0) {
            return Response.json({ code: 'PGRST103', message: 'Requested range is not satisfiable' }, { status: 416 })
          }
          return Response.json(rows.slice(offset, offset + Number(url.searchParams.get('limit') ?? '1000')))
        },
      },
    }),
  }
})

function agreement(id: string, status: string, options: Partial<Agreement> = {}): Agreement {
  return { id, status, updated_at: '2026-12-12T10:00:00Z', valid_from: null, valid_to: null, signed_at: '2026-01-02', external_agreement_number: 'AVTAL-1', ...options }
}

async function render(page?: string | string[]) {
  const result = await GridOwnerAgreementsPage({ searchParams: Promise.resolve({ page }) })
  return renderToStaticMarkup(result)
}

describe('platform grid owner agreements', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-12T14:00:00Z'))
    fixture.agreements = []
    fixture.reads = []
    fixture.failCount = false
    fixture.countHeader = undefined
    fixture.pageRemoved = false
    fixture.authorize.mockReset()
    fixture.authorize.mockResolvedValue({ email: 'operator@example.invalid' })
  })

  it('counts every registered, genuinely current, and blocked agreement irrespective of page', async () => {
    fixture.agreements = [
      ...Array.from({ length: 253 }, (_, i) => agreement(`draft-${String(i).padStart(3, '0')}`, 'draft')),
      agreement('older-active', 'active', { updated_at: '2026-11-30T08:00:00Z' }),
      agreement('older-blocked', 'blocked', { updated_at: '2026-11-30T08:00:00Z' }),
    ]
    const html = await render()
    expect(html.split('</section>')[0]).toMatch(/>255<\/p>.*Totalt registrerade nätägaravtal/)
    expect(html.split('</section>')[0]).toMatch(/>1<\/p>.*Aktiv status inom dagens giltighetsperiod/)
    expect(html.split('</section>')[0]).toMatch(/>1<\/p>.*Ska inte användas för automatiska utskick/)
    expect(html).toContain('href="/admin/agreements/grid-owners?page=2"')
    expect(html).not.toContain('value="older-active"')
    const second = await render('2')
    expect(second).toContain('value="older-active"')
    expect(second).not.toContain('value="draft-252"')
    expect(second).toContain('href="/admin/agreements/grid-owners"')
    expect(fixture.reads.some((url) => url.searchParams.get('order') === 'updated_at.desc,id.desc')).toBe(true)
  })

  it('keeps inclusive dates, open dates, future state, and past state distinct', async () => {
    fixture.agreements = [
      agreement('same-day', 'active', { valid_from: '2026-12-12', valid_to: '2026-12-12' }),
      agreement('open', 'active'),
      agreement('future', 'active', { valid_from: '2026-12-13' }),
      agreement('past', 'active', { valid_to: '2026-12-11' }),
      agreement('draft', 'draft'),
    ]
    const html = await render()
    expect(html.split('</section>')[0]).toMatch(/>2<\/p>.*Aktiv status inom dagens giltighetsperiod/)
    expect(html).toContain('Gäller senare')
    expect(html).toContain('Giltighetstiden har gått ut')
  })

  it('PROD-320: lists current agreements to complete, wherever they are in the register', async () => {
    fixture.agreements = [
      ...Array.from({ length: 251 }, (_, i) => agreement(`draft-${i}`, 'draft')),
      agreement('incomplete', 'active', { updated_at: '2026-11-30T08:00:00Z', signed_at: null }),
      agreement('ended', 'active', { valid_to: '2026-12-11', signed_at: null }),
      agreement('complete', 'active'),
    ]
    const html = await render()
    const tasks = html.slice(html.indexOf('Att fylla i: 1 avtal')).split('</section>')[0]
    expect(tasks).toContain('value="incomplete"')
    expect(tasks).not.toMatch(/value="(ended|complete)"/)
    expect(await render('2')).toContain('Signeringsdag eller underlag saknas')
    fixture.agreements = [agreement('complete', 'active')]
    expect(await render()).not.toContain('Att fylla i')
  })

  afterEach(() => vi.useRealTimers())

  it('handles malformed, repeated and out-of-range page values', async () => {
    fixture.agreements = [agreement('only-row', 'draft')]
    for (const value of ['1.2', '9', '0999', ['1', '2']]) {
      const html = await render(value)
      expect(html).toContain('value="only-row"')
      expect(html).not.toContain('?page=')
    }
  })

  it('allows back navigation when a deletion empties the current page', async () => {
    fixture.agreements = Array.from({ length: 251 }, (_, i) => agreement(String(i), 'draft'))
    fixture.pageRemoved = true
    const html = await render('2')
    expect(html).toContain('Inga avtal på den här sidan.')
    expect(html).toContain('href="/admin/agreements/grid-owners"')
  })

  it('preserves the authorization boundary and surfaces count errors', async () => {
    fixture.authorize.mockRejectedValueOnce(new Error('access denied'))
    await expect(render()).rejects.toThrow('access denied')
    expect(fixture.reads).toHaveLength(0)
    fixture.failCount = true
    await expect(render()).rejects.toBeDefined()
  })

  it.each([null, '*/unknown', '*/-1', '*/9007199254740992'])('refuses an unavailable or invalid exact count (%j)', async (countHeader) => {
    fixture.countHeader = countHeader
    await expect(render()).rejects.toThrow('Kunde inte räkna nätägaravtalen.')
    expect(fixture.reads).toHaveLength(3)
  })
})
