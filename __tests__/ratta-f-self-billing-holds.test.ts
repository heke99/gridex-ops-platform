// PROD-302: en självfaktura hålls utanför filen och visas med skäl, medan övriga fakturor går vidare.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const transport = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://f.invalid', 'k', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: transport } }) }
})
import CorrectedInvoiceHolds from '@/app/admin/billing/CorrectedInvoiceHolds'
import { listCorrectedInvoiceHolds } from '@/lib/billing/correctedInvoiceHolds'

const scope = { companyId: 'bolag', billingMonth: '2026-11', provider: 'file_export', environment: 'test', actorUserId: 'person' }
let selfBilled: boolean
beforeEach(() => {
  selfBilled = true
  transport.mockReset().mockImplementation(async (request) => {
    const url = new URL(String(request)), query = url.searchParams
    if (url.pathname.includes('/rpc/')) return Response.json([{ invoiceExportItemId: 'rattad', groupInvoiceId: null, invoiceReference: null, customerId: 'k1', customerNumber: '1001' }])
    expect(query.get('company_id')).toBe('eq.bolag')
    if (url.pathname.endsWith('/billing_underlays')) {
      expect([query.get('settlement_type'), query.get('underlay_year'), query.get('underlay_month')]).toEqual(['eq.self_billing', 'eq.2026', 'eq.11'])
      return Response.json(selfBilled && !query.has('id') ? [{ id: 'u1' }] : [])
    }
    if (url.pathname.endsWith('/customers')) return Response.json([{ id: 'k2', customer_number: '1002' }])
    expect([query.get('status'), query.get('export_file_id'), query.get('metadata->approval->>status')]).toEqual(['eq.pending', 'is.null', 'eq.approved'])
    return Response.json([{ id: 'sjalv', customer_id: 'k2', provider_invoice_number: 'P-7' }])
  })
})
const html = async () => renderToStaticMarkup(createElement(CorrectedInvoiceHolds, { holds: await listCorrectedInvoiceHolds(scope) }))

it('visar vilken självfaktura som inte är med och varför, skilt från rättade mätvärden', async () => {
  const text = await html()
  expect(text).toMatch(/Rättade mätvärden \(1\).*kund 1001.*Självfakturor som inte är med i filen \(1\).*kan inte läggas i filen med kundfakturor.*Självfaktura P-7 · kund 1002/)
})
it('utan självfakturor visas ingen extra ruta', async () => {
  selfBilled = false
  expect(await html()).not.toContain('Självfaktur')
})
