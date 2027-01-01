// API-157, API-158 (+ accepted_at variant): portal pages must use the keyset index order and a bounded range.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; company_id: string; customer_id: string; created_at: string; status: string }
const io = vi.hoisted(() => ({ rows: [] as Row[], reads: [] as URLSearchParams[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: async () => undefined }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          const table = url.pathname.split('/').at(-1)!
          if (init?.method === 'POST') return new Response('[]', { status: 201 })
          if (table !== 'customer_invoices' && table !== 'customer_legal_acceptances') throw new Error(`Unexpected read: ${table}`)
          io.reads.push(url.searchParams)
          let rows = [...io.rows]
          for (const [field, expression] of url.searchParams) {
            if (['select', 'order', 'limit'].includes(field)) continue
            if (field === 'or') {
              const c = expression.match(/^\((?:created_at|accepted_at)\.lt\.([^,]+),and\((?:created_at|accepted_at)\.eq\.([^,]+),id\.lt\.([^)]+)\)\)$/)
              if (!c) throw new Error(`Unexpected cursor filter: ${expression}`)
              rows = rows.filter(row => row.created_at < c[1] || (row.created_at === c[2] && row.id < c[3]))
              continue
            }
            const dot = expression.indexOf('.')
            const op = expression.slice(0, dot)
            const value = expression.slice(dot + 1)
            const key = (field === 'accepted_at' ? 'created_at' : field) as keyof Row
            rows = rows.filter(row => {
              if (op === 'eq') return row[key] === value
              if (op === 'in') return value.slice(1, -1).split(',').includes(row[key])
              if (op === 'lte') return row[key] <= value
              throw new Error(`Unexpected filter: ${op}`)
            })
          }
          rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
          // Acceptance rows expose the same synthetic timestamp as accepted_at (NOT NULL).
          return Response.json(rows.slice(0, Number(url.searchParams.get('limit'))).map(row => ({ ...row, accepted_at: row.created_at })))
        },
      },
    }),
  }
})

import { listPortalInvoicesPage, listPortalLegalAcceptancesPage, portalContextFromResolved } from '@/lib/customer-portal/apiData'

const company = '00000000-0000-4000-8000-000000000001'
const customer = '00000000-0000-4000-8000-0000000000c1'
const context = portalContextFromResolved({ companyId: company, customerId: customer })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

beforeEach(() => {
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'synthetic-service-key')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321')
  io.reads = []
  io.rows = Array.from({ length: 9 }, (_, n) => ({
    id: id(n), company_id: company, customer_id: customer,
    // Two rows share a timestamp so the id tiebreak is exercised across a page edge.
    created_at: `2026-11-0${Math.min(n, 7) + 1}T00:00:00.000Z`,
    status: n === 4 ? 'draft' : 'paid',
  }))
  io.rows.push({ ...io.rows[0], id: id(50), customer_id: id(99) })
})

describe('portal invoice keyset reads', () => {
  it('orders like the non-null keyset index and bounds continuation pages', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page = await listPortalInvoicesPage(context, { limit: 3, cursor })
      seen.push(...page.items.map(row => String(row.id)))
      cursor = page.page.next_cursor
    } while (cursor)

    expect(seen).toEqual([8, 7, 6, 5, 3, 2, 1, 0].map(id))
    const pages = io.reads.filter(read => read.has('order'))
    const links = io.reads.filter(read => !read.has('order'))
    expect(pages).toHaveLength(3)
    expect(links.map(read => Object.fromEntries(read))).toEqual([[8, 7, 6], [5, 3, 2], [1, 0]].map(ids => ({
      company_id: `eq.${company}`, id: `in.(${ids.map(id).join(',')})`,
      select: 'id,invoice_export_item_id,canonical_export_item_id',
    })))
    for (const read of pages) {
      expect(read.get('order')).toBe('created_at.desc,id.desc')
      expect(read.get('company_id')).toBe(`eq.${company}`)
      expect(read.get('customer_id')).toBe(`eq.${customer}`)
    }
    const [, ...continuations] = pages
    for (const read of continuations) {
      const bound = read.get('created_at')
      expect(bound).toMatch(/^lte\./)
      expect(read.get('or')).toContain(`created_at.lt.${bound!.slice(4)}`)
    }
  })

  it('orders legal acceptances like the non-null accepted_at keyset index', async () => {
    io.rows = io.rows.filter(row => row.status === 'paid')
    let cursor: string | null = null
    do {
      const page = await listPortalLegalAcceptancesPage(context, { limit: 3, cursor })
      cursor = page.page.next_cursor
    } while (cursor)
    expect(io.reads.length).toBeGreaterThan(1)
    for (const read of io.reads) expect(read.get('order')).toBe('accepted_at.desc,id.desc')
    for (const read of io.reads.slice(1)) expect(read.get('accepted_at')).toMatch(/^lte\./)
  })
})
