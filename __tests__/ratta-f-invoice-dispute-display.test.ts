// PROD-121: fakturalistan visar tvist, och en faktura som åter är obetald har ingen gammal betaltid.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const transport = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://f.invalid', 'k', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } }) }
})
import { withPublicInvoiceDisputes, withInvoiceDisputes } from '@/lib/customer-portal/invoiceDisputes'
import { portalInvoiceStatusLabel } from '@/lib/customer-portal/format'
import { PREVIOUS_CAPTURE, schemaBefore } from './helpers/forwardMigration'

beforeEach(() => { transport.mockReset(); vi.spyOn(console, 'warn').mockImplementation(() => undefined) })
const invoices = [{ id: 'a', status: 'overdue' }, { id: 'b', status: 'overdue' }, { id: 'c', status: 'credited' }]
it('märker bara den bestridda fakturan i rätt bolag', async () => {
  transport.mockImplementation(async (request) => {
    const url = new URL(String(request))
    expect(url.searchParams.get('company_id')).toBe('eq.bolag')
    return Response.json(url.pathname.endsWith('/customer_invoices') ? [{ id: 'a', canonical_export_item_id: 'i-a' }, { id: 'b', canonical_export_item_id: 'i-b' }] : [{ id: 'i-a' }])
  })
  expect((await withPublicInvoiceDisputes('bolag', invoices)).map(row => row.status)).toEqual(['disputed', 'overdue', 'credited'])
  expect((await withInvoiceDisputes('bolag', invoices)).map(portalInvoiceStatusLabel)).toEqual(['Bestridd', 'Förfallen', 'Krediterad'])
})
it('visar fakturorna som tidigare när tvistläget inte går att läsa', async () => {
  transport.mockImplementation(async () => Response.json({ message: 'nere' }, { status: 400 }))
  expect(await withInvoiceDisputes('bolag', invoices)).toEqual(invoices)
})

it('betaltiden nollställs när fakturan åter är obetald, men inte vid kredit eller samma betalning', async () => {
  const schema = schemaBefore('20270120679406_reopened_invoice_clears_paid_at.sql', PREVIOUS_CAPTURE.ref)
  const table = (name: string) => { const i = schema.indexOf(`CREATE TABLE public.${name} (`); return schema.slice(i, schema.indexOf('\n);', i) + 3) }
  const db = new PGlite()
  await db.exec(`create table public.invoice_export_items(id uuid, company_id uuid, status_payload jsonb);`)
  await db.exec(table('customer_invoices').replace(/^ {4}CONSTRAINT.*$/gm, '').replace(/,\s*\n\s*\n*\);/, '\n);'))
  await db.exec('alter table public.customer_invoices alter invoice_reference drop not null')
  await db.exec('create unique index on public.customer_invoices(company_id, invoice_export_item_id)')
  await db.exec(readFileSync('supabase/migrations/20270120679406_reopened_invoice_clears_paid_at.sql', 'utf8'))
  const id = '87000000-0000-4000-8000-000000000001'
  await db.query(`insert into public.invoice_export_items values ($1, $1, '{"last_provider_event_id":"e"}')`, [id])
  const mirror = async (status: string, paid: string | null) => {
    await db.query(`select public.gridex_mirror_invoice_provider_portal_status($1, $1, 'e', $2)`, [id, JSON.stringify({ customer_id: id, customer_contract_id: id, status, paid_at: paid })])
    return (await db.query<{ status: string; paid: boolean }>('select status, paid_at is not null paid from public.customer_invoices')).rows[0]
  }
  expect(await mirror('paid', '2026-10-01T10:00:00Z')).toEqual({ status: 'paid', paid: true })
  expect(await mirror('paid', null)).toEqual({ status: 'paid', paid: true })
  expect(await mirror('overdue', null)).toEqual({ status: 'overdue', paid: false })
  await mirror('paid', '2026-11-01T10:00:00Z')
  expect(await mirror('credited', null)).toEqual({ status: 'credited', paid: true })
  await db.close()
}, 60_000)
