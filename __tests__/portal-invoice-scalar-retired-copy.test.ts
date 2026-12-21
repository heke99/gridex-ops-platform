import { createHash } from 'node:crypto'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { LinkedPortalIdentity } from '@/lib/customer-portal/externalApi'
import type { CustomerPortalContext } from '@/lib/customer-portal/types'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  reads: [] as string[],
  priceSeriesDocumentProof: null as { kind: 'ready'; bodyBase64: string; sha256: string } | null,
  readGates: {} as Partial<Record<string, Promise<void>>>,
  fileChecks: [] as Row[],
  documentBatches: [] as Row[],
  retired: new Set<string>(),
  fileError: null as { code: string; message: string } | null,
  sourceErrors: {} as Record<string, { code: string; message: string }>,
  webSignedIn: true,
  apiAllowed: true,
  requestedScopes: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`redirect:${url}`) },
  notFound: () => { throw new Error('notFound') },
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...props }, children),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: io.webSignedIn ? { id: user, email: 'synthetic@example.test' } : null }, error: null }) },
  }),
}))
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/customer-portal/externalApi')>()
  return {
    ...actual,
    // Only the external credential/resolved-identity port is supplied. The
    // actual route, response formatter, error handler and audit adapters execute.
    requireCustomerPortalApiContext: async (_request: NextRequest, scopes: unknown) => {
      io.requestedScopes.push(scopes)
      return io.apiAllowed
        ? { ok: true, client, identity, requestId: 'synthetic-request', startedAt: Date.now() }
        : { ok: false, response: actual.customerPortalJson({ error: 'Synthetic access denied', code: 'scope_denied' }, { status: 403 }) }
    },
  }
})
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        // Actual retained copy helper and SDK serialize exact company/class/id.
        // This finite transport has no bytes, Storage or business write port.
        fetch: async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          const resource = url.pathname.split('/').at(-1)!
          const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
            status, headers: { 'content-type': 'application/json' },
          })
          if (url.pathname.includes('/rpc/')) {
            if (resource === 'ediel_require_portal_retention_access_v1'
              || resource === 'gridex_read_portal_captured_invoice_pdf_v1') return reply(null)
            const args = JSON.parse(String(init?.body)) as Row
            if (resource === 'gridex_read_consolidated_invoice_customer_document_v1') {
              if (io.priceSeriesDocumentProof) {
                expect(args).toEqual({ p_company_id: company, p_customer_ids: [customer], p_invoice_id: invoiceId })
              }
              return reply(io.priceSeriesDocumentProof)
            }
            if (resource === 'gridex_portal_invoice_document_availability_v1') {
              io.documentBatches.push(args)
              if (io.fileError) return reply(io.fileError, 500)
              const rows = io.tables.customer_invoice_documents.filter(row => row.company_id === args.p_company_id &&
                row.invoice_id === args.p_invoice_id && (args.p_document_ids as string[]).includes(String(row.id)))
              return reply([...new Set(rows.map(row => row.id))].map(documentId => {
                const check = { p_company_id: args.p_company_id, p_retention_class: 'customer_invoice_document_pdf_bytes', p_target_id: documentId }
                io.fileChecks.push(check)
                return { document_id: documentId, retired: io.retired.has(JSON.stringify(Object.values(check))) }
              }))
            }
            if (resource === 'gridex_invoice_credit_totals_v1' || resource === 'gridex_invoice_credit_totals_v2') {
              const ids = args.p_invoice_ids as string[]
              return reply((io.tables.customer_invoices ?? [])
                .filter(row => row.company_id === args.p_company_id && ids.includes(String(row.id)))
                .map(row => ({ invoice_id: row.id, credited_amount_inc_vat: 0, remaining_amount_inc_vat: row.amount_inc_vat ?? null })))
            }
            if (resource !== 'ediel_require_invoice_file_copy_available_v1') throw new Error(`Unexpected RPC: ${resource}`)
            io.fileChecks.push(args)
            if (io.fileError) return reply(io.fileError, 500)
            const key = JSON.stringify([args.p_company_id, args.p_retention_class, args.p_target_id])
            return io.retired.has(key)
              ? reply({ code: '23514', message: 'invoice_file_copy_retention_tombstoned' }, 400)
              : reply(null)
          }
          if (init?.method === 'POST') {
            if (!['customer_portal_api_access_logs', 'integration_api_requests'].includes(resource)) throw new Error(`Unexpected write: ${resource}`)
            return reply([], 201)
          }
          if (init?.method && init.method !== 'GET') throw new Error(`Unexpected mutation: ${resource}`)
          io.reads.push(resource)
          if (io.readGates[resource]) await io.readGates[resource]
          if (io.sourceErrors[resource]) return reply(io.sourceErrors[resource], 500)
          if (!Object.hasOwn(io.tables, resource)) throw new Error(`Unexpected data/Storage read: ${resource}`)
          let rows = [...io.tables[resource]]
          for (const [field, expression] of url.searchParams) {
            if (['select', 'order', 'limit', 'offset'].includes(field)) continue
            if (field === 'or' && resource === 'customer_invoice_documents') {
              const ownCustomer = expression.match(/^\(customer_id\.eq\.([0-9a-f-]{36}),customer_id\.is\.null\)$/)
              if (!ownCustomer) throw new Error(`Unexpected document customer scope: ${expression}`)
              rows = rows.filter(row => row.customer_id == null || row.customer_id === ownCustomer[1])
              continue
            }
            const dot = expression.indexOf('.')
            const operator = expression.slice(0, dot), value = expression.slice(dot + 1)
            rows = rows.filter(row => {
              if (row[field] == null) return false
              if (operator === 'eq') return String(row[field]) === value
              if (operator === 'in') return value.slice(1, -1).split(',').includes(String(row[field]))
              throw new Error(`Unexpected filter: ${operator}`)
            })
          }
          const order = url.searchParams.get('order')?.split(',') ?? []
          rows.sort((a, b) => {
            for (const term of order) {
              const [field, direction, nullOrder] = term.split('.')
              const left = a[field], right = b[field]
              if (left == null && right == null) continue
              if (left == null) return nullOrder === 'nullslast' ? 1 : -1
              if (right == null) return nullOrder === 'nullslast' ? -1 : 1
              const difference = String(left).localeCompare(String(right)) * (direction === 'desc' ? -1 : 1)
              if (difference) return difference
            }
            return 0
          })
          const total = rows.length
          const offset = Number(url.searchParams.get('offset') ?? 0)
          const limit = url.searchParams.get('limit')
          rows = rows.slice(offset, limit ? offset + Number(limit) : undefined)
          const select = url.searchParams.get('select')
          if (select && select !== '*') rows = rows.map(row => Object.fromEntries(select.split(',').map(field => [field, row[field] ?? null])))
          // PostgREST reports the exact total in Content-Range when Prefer: count=exact is sent.
          if (new Headers(init?.headers).get('prefer')?.includes('count=exact')) {
            return new Response(JSON.stringify(rows), { status: 200, headers: {
              'content-type': 'application/json',
              'content-range': `${rows.length ? `${offset}-${offset + rows.length - 1}` : '*'}/${total}`,
            } })
          }
          return reply(rows)
        },
      },
    }),
  }
})

import { getPortalInvoiceDetail } from '@/lib/customer-portal/db'
import InvoicePage from '@/app/(portal-detail)/portal/fakturor/[id]/page'
import { GET as openInvoicePdf } from '@/app/portal/fakturor/[id]/pdf/route'
import { GET as downloadInvoiceUnderlay } from '@/app/portal/fakturor/[id]/underlag/route'
import { GET } from '@/app/api/v1/customer/invoices/[id]/route'
import { publicReference } from '@/lib/integrations/publicReferences'
import { requireInvoiceFileCopyAvailable } from '@/lib/ediel/retention/invoiceFileRetention'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), user = uuid(3), invoiceId = uuid(4), documentId = uuid(5)
const timestamp = '2026-10-01T12:00:00.000Z'
const primaryUrl = 'https://files.example.test/primary.pdf'
const retiredUrl = 'https://files.example.test/retired.pdf'
const alternateUrl = 'https://files.example.test/alternate.pdf'
const client: IntegrationApiClient = {
  id: uuid(6), company_id: company, name: 'Synthetic API client', status: 'active',
  key_prefix: 'synthetic', secret_hash: 'synthetic-not-a-credential', scopes: ['customer_invoices.read'],
  allowed_ips: [], rate_limit_per_minute: 30, expires_at: null,
}
const identity: LinkedPortalIdentity = {
  id: null, company_id: company, customer_id: customer, external_customer_id: null,
  email: 'synthetic@example.test', customer_number: 'TEST-1', auth_user_id: null,
  customer_portal_user_id: null, match_strength: 'exact', match_method: 'resolved-account', provider: null,
  customer: { id: customer, company_id: company, status: 'active' },
}
const context: CustomerPortalContext = {
  companyId: company, customerIds: [customer], customers: [], userEmail: identity.email,
  branding: { companyId: company, brandName: 'Testbolag', portalName: 'Kundportal', supportEmail: null, websiteUrl: null, logoUrl: null, primaryColor: '#047857' },
}
function retire(retentionClass: string, targetId: string) {
  io.retired.add(JSON.stringify([company, retentionClass, targetId]))
}
function document(id = documentId, overrides: Row = {}): Row {
  return {
    id, company_id: company, invoice_id: invoiceId, document_type: 'invoice_pdf', title: 'Historisk fakturakopia',
    public_url: retiredUrl, file_path: `companies/${company}/invoices/document.pdf`,
    source_system: 'synthetic-provider', status: 'retained', created_at: timestamp, ...overrides,
  }
}
async function web() { return getPortalInvoiceDetail(context, invoiceId) }
async function page() { return renderToStaticMarkup(await InvoicePage({ params: Promise.resolve({ id: invoiceId }) })) }
async function expectPdfLink(html: string, expectedLocation: string) {
  const path = `/portal/fakturor/${invoiceId}/pdf`
  expect(html).toContain(`href="${path}"`)
  expect(html).not.toContain(expectedLocation)
  const result = await openInvoicePdf(new Request(`http://127.0.0.1:3000${path}`), { params: Promise.resolve({ id: invoiceId }) })
  expect(result.status).toBe(303)
  expect(result.headers.get('location')).toBe(expectedLocation)
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  expect(result.headers.get('referrer-policy')).toBe('no-referrer')
}
async function api() {
  return GET(new NextRequest('http://127.0.0.1:54321/api/v1/customer/invoices/synthetic-invoice-reference'), {
    params: Promise.resolve({ id: 'synthetic-invoice-reference' }),
  })
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.stubEnv('PORTAL_INVOICE_PDF_ALLOWED_HOSTS', 'files.example.test')
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.reads = []; io.fileChecks = []; io.documentBatches = []; io.retired = new Set(); io.fileError = null; io.sourceErrors = {}
  io.readGates = {}
  io.priceSeriesDocumentProof = null
  io.webSignedIn = true; io.apiAllowed = true; io.requestedScopes = []
  io.tables = {
    customer_portal_accounts: [{ user_id: user, company_id: company, customer_id: customer, is_active: true, activated_at: timestamp }],
    customers: [{ id: customer, company_id: company, full_name: 'Anna Test', status: 'active', created_at: timestamp }],
    companies: [{ id: company, name: 'Testbolag', branding: {} }],
    customer_invoices: [{
      id: invoiceId, company_id: company, customer_id: customer, invoice_reference: 'synthetic-invoice-reference',
      invoice_number: 'TEST-1', status: 'paid', total_kwh: 120, amount_ex_vat: 800, vat_amount: 200,
      amount_inc_vat: 1000, currency: 'SEK', issued_at: timestamp, paid_at: timestamp,
      period_start: '2026-09-01', period_end: '2026-10-01', pdf_url: primaryUrl,
      pdf_path: `companies/${company}/invoices/primary.pdf`, created_at: timestamp,
    }],
    customer_invoice_lines: [{ id: uuid(7), company_id: company, invoice_id: invoiceId, line_type: 'consumption', description: 'Elförbrukning', quantity: 120, unit: 'kWh', unit_price: 1, amount_ex_vat: 800, vat_amount: 200, amount_inc_vat: 1000, sort_order: 1, created_at: timestamp }],
    customer_invoice_documents: [],
  }
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('actual invoice scalar reads retain history while exact copies retire', () => {
  it('keeps the ordinary published amount/status/lines control and current link', async () => {
    const data = await web()
    expect(data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000, pdf_url: primaryUrl })
    expect(data.lines).toMatchObject([{ description: 'Elförbrukning', quantity: 120 }])
    await expectPdfLink(await page(), primaryUrl)
  })

  it('masks retired primary URL/path while retaining the invoice and its lines without changing stored history', async () => {
    retire('customer_invoice_pdf_bytes', invoiceId)
    const stored = structuredClone(io.tables.customer_invoices[0])
    const data = await web()
    expect(data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000, total_kwh: 120, pdf_url: null, pdf_path: null })
    expect(data.lines).toMatchObject([{ description: 'Elförbrukning', amount_ex_vat: 800 }])
    expect(io.tables.customer_invoices[0]).toEqual(stored)
    const html = await page()
    expect(html).toContain('Elförbrukning')
    expect(html).toContain('Betald')
    expect(html).not.toContain(primaryUrl)
    expect(html).not.toContain(String(stored.pdf_path))
    expect(html).not.toContain('Öppna faktura-PDF')
    expect(html).not.toContain('blir tillgänglig inom kort')
  })

  it('masks a retired document independently and retains its historical scalar attributes', async () => {
    io.tables.customer_invoice_documents = [document()]
    retire('customer_invoice_document_pdf_bytes', documentId)
    const data = await web()
    expect(data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000, pdf_url: primaryUrl })
    expect(data.documents).toMatchObject([{ id: documentId, title: 'Historisk fakturakopia', source_system: 'synthetic-provider', public_url: null, file_path: null }])
    const html = await page()
    await expectPdfLink(html, primaryUrl)
    expect(html).not.toContain(retiredUrl)
  })

  it('preserves a separately permitted document copy even when it shares the retired primary target UUID', async () => {
    retire('customer_invoice_pdf_bytes', invoiceId)
    io.tables.customer_invoice_documents = [document(invoiceId, { public_url: alternateUrl })]
    const html = await page()
    expect(html).not.toContain(primaryUrl)
    await expectPdfLink(html, alternateUrl)
    expect(io.fileChecks).toEqual(expect.arrayContaining([
      { p_company_id: company, p_retention_class: 'customer_invoice_pdf_bytes', p_target_id: invoiceId },
      { p_company_id: company, p_retention_class: 'customer_invoice_document_pdf_bytes', p_target_id: invoiceId },
    ]))
  })

  it('prefers a permitted link over a newer pending path or retired document', async () => {
    io.tables.customer_invoices[0].pdf_url = null; io.tables.customer_invoices[0].pdf_path = null
    io.tables.customer_invoice_documents = [
      document(documentId, { created_at: '2026-10-03T00:00:00Z' }),
      document(uuid(8), { public_url: null, file_path: 'pending-document.pdf', created_at: '2026-10-02T00:00:00Z' }),
      document(uuid(9), { public_url: alternateUrl }),
    ]
    retire('customer_invoice_document_pdf_bytes', documentId)
    const html = await page()
    await expectPdfLink(html, alternateUrl)
    expect(html).not.toContain(retiredUrl)
    expect(html).not.toContain('href="pending-document.pdf"')
  })

  it('does not turn a successful negative predicate into a bytes or download claim when no file reference exists', async () => {
    io.tables.customer_invoices[0].pdf_url = null; io.tables.customer_invoices[0].pdf_path = null
    const html = await page()
    expect(html).not.toContain('Öppna faktura-PDF')
    // FK-07: without a stored copy the customer downloads a copy built from the frozen invoice instead.
    expect(html).toContain('Ladda ner faktura (PDF)')
    expect(html).not.toContain('Ingen PDF finns')
  })

  it.each(['web', 'API'])('keeps only explicitly owned children of the authorized invoice on %s', async channel => {
    io.tables.customer_invoices[0].pdf_url = null; io.tables.customer_invoices[0].pdf_path = null
    // The document FK permits a different/null company for this invoice.
    // The foreign line is an SDK-boundary control; the native composite FK
    // rejects it, so this fixture does not claim that such a line is installed.
    io.tables.customer_invoice_lines.push({
      ...io.tables.customer_invoice_lines[0], id: uuid(20), company_id: uuid(100), description: 'Foreign line',
    })
    io.tables.customer_invoice_documents = [
      document(documentId, { public_url: alternateUrl }),
      document(uuid(21), { company_id: uuid(100), title: 'Foreign document', public_url: 'https://files.example.test/foreign.pdf' }),
      document(uuid(22), { company_id: null, title: 'Unqualified document', public_url: 'https://files.example.test/unqualified.pdf' }),
      document(uuid(23), { invoice_id: uuid(101), title: 'Another invoice document', public_url: 'https://files.example.test/another-invoice.pdf' }),
    ]
    if (channel === 'web') {
      io.tables.customer_invoice_documents.push(document(uuid(24), {
        customer_id: uuid(102), title: 'Other customer document', public_url: 'https://files.example.test/other-customer.pdf',
      }))
    }
    const stored = structuredClone(io.tables)
    if (channel === 'web') {
      const data = await web()
      expect(data.documents).toMatchObject([{ id: documentId, title: 'Historisk fakturakopia', public_url: alternateUrl }])
      expect(data.lines).toMatchObject([{ description: 'Elförbrukning' }])
      const html = await page()
      await expectPdfLink(html, alternateUrl)
      expect(html).not.toContain('Foreign line')
      expect(html).not.toContain('foreign.pdf')
      expect(html).not.toContain('unqualified.pdf')
      expect(html).not.toContain('another-invoice.pdf')
      expect(html).not.toContain('other-customer.pdf')
    } else {
      const response = await api()
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.data.lines).toMatchObject([{ description: 'Elförbrukning' }])
      expect(body.data.documents).toMatchObject([{ title: 'Historisk fakturakopia', secure_url: alternateUrl }])
    }
    expect(new Set(io.fileChecks
      .filter(check => check.p_retention_class === 'customer_invoice_document_pdf_bytes')
      .map(check => check.p_target_id))).toEqual(new Set([documentId]))
    expect(io.fileChecks.every(check => check.p_company_id === company)).toBe(true)
    expect(io.tables).toEqual(stored)
  })

  it.each(['web', 'API'])('does not let out-of-company children consume the owned invoice selection on %s', async channel => {
    const ownLine = io.tables.customer_invoice_lines[0]
    io.tables.customer_invoice_lines = [
      ...Array.from({ length: 500 }, (_, index) => ({
        ...ownLine, id: uuid(1000 + index), company_id: uuid(100), sort_order: 0, description: 'Foreign line',
      })), ownLine,
    ]
    io.tables.customer_invoice_documents = [
      ...Array.from({ length: 100 }, (_, index) => document(uuid(2000 + index), {
        company_id: uuid(100), created_at: '2026-10-02T00:00:00.000Z', title: 'Foreign document',
      })),
      document(uuid(3000), { company_id: null, created_at: '2026-10-02T00:00:00.000Z' }),
      document(documentId, { public_url: alternateUrl }),
    ]
    const data = channel === 'web' ? await web() : (await (await api()).json()).data
    expect(data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000 })
    expect(data.documents).toHaveLength(1)
    expect(data.documents[0]).toMatchObject({ title: 'Historisk fakturakopia' })
    expect(data.lines).toMatchObject([{ description: 'Elförbrukning', amount_ex_vat: 800 }])
    expect(io.fileChecks.filter(check => check.p_retention_class === 'customer_invoice_document_pdf_bytes'))
      .toEqual([{ p_company_id: company, p_retention_class: 'customer_invoice_document_pdf_bytes', p_target_id: documentId }])
  })

  it.each([1, 40])('checks %i invoice documents in one scoped batch', async count => {
    io.tables.customer_invoice_documents = Array.from({ length: count }, (_, index) =>
      document(uuid(4000 + index), { public_url: retiredUrl }))
    retire('customer_invoice_document_pdf_bytes', uuid(4000))
    const response = await api()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.documents).toHaveLength(count)
    expect(body.data.documents[0].secure_url).toBeNull()
    expect(io.documentBatches).toEqual([{
      p_company_id: company, p_invoice_id: invoiceId,
      p_document_ids: Array.from({ length: count }, (_, index) => uuid(4000 + index)),
    }])
  })

  it('does not claim PDF absence when only foreign or unqualified document references exist', async () => {
    io.tables.customer_invoices[0].pdf_url = null; io.tables.customer_invoices[0].pdf_path = null
    io.tables.customer_invoice_documents = [
      document(documentId, { company_id: null }),
      document(uuid(21), { company_id: uuid(100) }),
    ]
    const html = await page()
    // FK-07: the frozen-data copy, never a foreign or unqualified document.
    expect(html).toContain('Ladda ner faktura (PDF)')
    expect(html).not.toContain('Ingen PDF finns')
    expect(html).not.toContain('Öppna faktura-PDF')
    expect(html).not.toContain(retiredUrl)
    expect(io.fileChecks.filter(check => check.p_retention_class === 'customer_invoice_document_pdf_bytes')).toEqual([])
  })

  it('starts invoice line and document reads together after the owned invoice has resolved', async () => {
    const invoiceRead = Promise.withResolvers<void>()
    const lineRead = Promise.withResolvers<void>()
    io.readGates.customer_invoices = invoiceRead.promise
    io.readGates.customer_invoice_lines = lineRead.promise
    const pending = api()
    try {
      await vi.waitFor(() => expect(io.reads).toContain('customer_invoices'))
      expect(io.reads).not.toContain('customer_invoice_lines')
      expect(io.reads).not.toContain('customer_invoice_documents')
      invoiceRead.resolve()

      await vi.waitFor(() => {
        expect(io.reads).toContain('customer_invoice_lines')
        expect(io.reads).toContain('customer_invoice_documents')
      })
    } finally {
      invoiceRead.resolve()
      lineRead.resolve()
      expect((await pending).status).toBe(200)
    }
  })

  it.each(['customer_invoice_lines', 'customer_invoice_documents'])('keeps child read failures visible for %s', async resource => {
    const error = { code: '08006', message: 'Synthetic child read failure' }
    io.sourceErrors[resource] = error
    await expect(web()).rejects.toMatchObject(error)
    expect((await api()).status).toBe(500)
  })

  it.each([
    { code: '23514', message: 'another_check_violation' },
    { code: '08006', message: 'invoice_file_copy_retention_tombstoned' },
    { code: '42501', message: 'Synthetic copy access denied' },
    { code: '42P01', message: 'Synthetic missing retention dependency' },
  ])('propagates every non-exact retirement failure on web: %j', async error => {
    io.fileError = error
    await expect(web()).rejects.toMatchObject(error)
  })

  it('keeps the original exact-copy helper rejecting retired bytes outside the scalar adapter', async () => {
    retire('customer_invoice_pdf_bytes', invoiceId)
    await expect(requireInvoiceFileCopyAvailable({ companyId: company, retentionClass: 'customer_invoice_pdf_bytes', targetId: invoiceId }))
      .rejects.toMatchObject({ code: '23514', message: 'invoice_file_copy_retention_tombstoned' })
  })

  it('returns an ordinary API scalar DTO without PDF pointer or new wire fields', async () => {
    const response = await api()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(Object.keys(body.data).sort()).toEqual(['documents', 'invoice', 'lines'])
    expect(body.data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000, total_kwh: 120 })
    expect(body.data.invoice).not.toHaveProperty('pdf_url')
    expect(body.data.invoice).not.toHaveProperty('pdf_path')
    expect(body.data.lines).toMatchObject([{ description: 'Elförbrukning', amount_ex_vat: 800 }])
  })

  it('keeps API invoice/lines/document scalars and masks only the retired document secure_url', async () => {
    io.tables.customer_invoice_documents = [document()]
    retire('customer_invoice_document_pdf_bytes', documentId)
    const response = await api()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.invoice).toMatchObject({ status: 'paid', amount_inc_vat: 1000 })
    expect(body.data.lines).toMatchObject([{ description: 'Elförbrukning' }])
    expect(body.data.documents).toMatchObject([{ title: 'Historisk fakturakopia', document_type: 'invoice_pdf', status: null, secure_url: null }])
    expect(JSON.stringify(body)).not.toContain(retiredUrl)
    expect(body.data.documents[0]).not.toHaveProperty('fileAvailability')
  })

  it('keeps an API permitted alternate URL while suppressing the separate retired copy', async () => {
    io.tables.customer_invoice_documents = [document(), document(uuid(8), { public_url: alternateUrl })]
    retire('customer_invoice_document_pdf_bytes', documentId)
    const response = await api()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.documents.map((row: Row) => row.secure_url)).toEqual([null, alternateUrl])
  })

  it.each([
    { code: '23514', message: 'another_check_violation' },
    { code: '08006', message: 'invoice_file_copy_retention_tombstoned' },
    { code: '42501', message: 'Synthetic copy access denied' },
    { code: '42P01', message: 'Synthetic missing retention dependency' },
  ])('retains API error status for non-exact copy failures: %j', async error => {
    io.tables.customer_invoice_documents = [document()]
    io.fileError = error
    const response = await api()
    expect(response.status).toBe(500)
    expect((await response.json()).data).toBeUndefined()
  })

  it.each(['draft', 'failed', 'foreign company', 'foreign customer'])('refuses unpublished or foreign parents before copy/child reads: %s', async mode => {
    if (mode === 'draft' || mode === 'failed') io.tables.customer_invoices[0].status = mode
    if (mode === 'foreign company') io.tables.customer_invoices[0].company_id = uuid(100)
    if (mode === 'foreign customer') io.tables.customer_invoices[0].customer_id = uuid(101)
    expect((await web()).invoice).toBeNull()
    expect((await api()).status).toBe(404)
    expect(io.fileChecks).toEqual([])
    expect(io.reads.some(read => ['customer_invoice_lines', 'customer_invoice_documents'].includes(read))).toBe(false)
  })

  it('preserves anonymous web redirect and API permission refusal before any invoice read', async () => {
    io.webSignedIn = false
    await expect(page()).rejects.toThrow('redirect:/login')
    io.apiAllowed = false
    expect((await api()).status).toBe(403)
    expect(io.requestedScopes).toEqual([['customer_invoices.read']])
    expect(io.reads).toEqual([])
    expect(io.fileChecks).toEqual([])
  })
})

describe('published TEST price series invoices have no qualified PDF producer', () => {
  beforeEach(() => {
    Object.assign(io.tables.customer_invoices[0], { source_system: 'invoice_price_series_test_v1', status: 'issued' })
  })

  it('serves the verified neutral bytes for the same issued TEST invoice while withholding PDF', async () => {
    const invoice = io.tables.customer_invoices[0]
    Object.assign(invoice, { total_kwh: 48, amount_ex_vat: 120, vat_amount: 30, amount_inc_vat: 150 })
    io.tables.customer_invoice_documents = [document()]

    const windows = [
      { from: '2026-11-26', until: '2026-11-27', net: '48', vat: '12', gross: '60', unitPrice: '2' },
      { from: '2026-11-27', until: '2026-11-28', net: '72', vat: '18', gross: '90', unitPrice: '3' },
    ]
    const frozenDocument = {
      format: 'gridex_customer_price_series_invoice_test_v1',
      environment: 'test',
      invoiceReference: invoice.invoice_reference,
      invoiceNumber: invoice.invoice_number,
      issuedDate: '2026-11-30',
      dueDate: '2026-12-30',
      currency: 'SEK',
      quantityKwh: '48',
      amountExVat: '120',
      vatAmount: '30',
      amountIncVat: '150',
      periods: windows.map(({ from, until, net, vat, gross, unitPrice }, index) => ({
        facilityReference: 'Syntetisk anläggning',
        sourceReference: `invoice_source_${'s'.repeat(31)}${index}`,
        periodStartAt: `${index === 0 ? '2026-11-25' : '2026-11-26'}T23:00:00Z`,
        periodEndExclusiveAt: `${from}T23:00:00Z`,
        periodStartDate: from,
        periodEndExclusiveDate: until,
        lastIncludedDate: from,
        priceArea: 'SE3',
        quantityKwh: '24',
        amountExVat: net,
        vatAmount: vat,
        amountIncVat: gross,
        pricing: [{ description: 'Fast pris', quantity: '24', unit: 'kWh', unitPriceExVat: unitPrice, exVat: net, vat, total: gross }],
      })),
    }
    const bytes = Buffer.from(JSON.stringify(frozenDocument))
    io.priceSeriesDocumentProof = {
      kind: 'ready',
      bodyBase64: bytes.toString('base64'),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }

    const underlayPath = `/portal/fakturor/${invoiceId}/underlag`
    const pdfPath = `/portal/fakturor/${invoiceId}/pdf`
    const html = await page()
    expect(html).toContain(`href="${underlayPath}"`)
    expect(html).toContain('2026-11-26')
    expect(html).toContain('2026-11-27')
    expect(html).not.toContain(`href="${pdfPath}"`)
    expect(html).not.toContain(primaryUrl)

    const params = Promise.resolve({ id: invoiceId })
    const neutralRequest = new Request(`http://127.0.0.1${underlayPath}`)
    const neutral = await downloadInvoiceUnderlay(neutralRequest, { params })
    const repeated = await downloadInvoiceUnderlay(neutralRequest, { params })
    expect(neutral.status).toBe(200)
    expect(repeated.status).toBe(200)
    expect(neutral.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(neutral.headers.get('content-disposition')).toBe('attachment; filename="fakturaunderlag-prisperioder-test.json"')
    expect(Buffer.from(await neutral.arrayBuffer())).toEqual(bytes)
    expect(Buffer.from(await repeated.arrayBuffer())).toEqual(bytes)

    const pdf = await openInvoicePdf(new Request(`http://127.0.0.1${pdfPath}`), { params })
    expect(pdf.status).toBe(404)
    expect(pdf.headers.get('location')).toBeNull()
    expect(pdf.headers.get('cache-control')).toBe('private, no-store')
  })

  it.each(['partner URL', 'known export path', 'invoice document URL'])('withholds a legacy %s in the web invoice and download', async locator => {
    const invoice = io.tables.customer_invoices[0]
    Object.assign(invoice, { pdf_url: null, pdf_path: null })
    if (locator === 'partner URL') invoice.pdf_url = primaryUrl
    if (locator === 'known export path') invoice.pdf_path = `billing-exports/companies/${company}/invoices/${invoiceId}.pdf`
    if (locator === 'invoice document URL') io.tables.customer_invoice_documents = [document()]

    expect(await page()).not.toContain(`/portal/fakturor/${invoiceId}/pdf`)
    const response = await openInvoicePdf(new Request('http://127.0.0.1/invoice'), { params: Promise.resolve({ id: invoiceId }) })
    expect(response.status).toBe(404)
    expect(response.headers.get('location')).toBeNull()
  })

  it('withholds the unqualified PDF document in the API while leaving other invoice documents visible', async () => {
    io.tables.customer_invoice_documents = [document(), document(uuid(8), { document_type: 'invoice_attachment', public_url: alternateUrl })]
    const response = await api()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.invoice).toMatchObject({ invoice_number: 'TEST-1' })
    expect(body.data.documents).toMatchObject([{ document_type: 'invoice_attachment', secure_url: alternateUrl }])
    expect(body.data.documents).toHaveLength(1)
  })

  it('returns not found for a direct request for the unqualified PDF document', async () => {
    io.tables.customer_invoice_documents = [document()]
    const reference = publicReference('document', company, documentId)
    const response = await GET(new NextRequest(`http://127.0.0.1/api/v1/customer/invoices/synthetic-invoice-reference?document_reference=${reference}`), {
      params: Promise.resolve({ id: 'synthetic-invoice-reference' }),
    })
    expect(response.status).toBe(404)
  })
})
