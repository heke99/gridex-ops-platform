// Owner decision 2026-12-19: the staff register (Fullmakter) names what a partner
// fullmakt covers, and that the partner declared the list for its own uploaded
// document (20261219570000). Renders the real page over the real register loader.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ companyId: '11111111-1111-4111-8111-111111111111', permissions: ['poa.read'], isPlatformAdmin: false }),
  isPlatformAdminContext: () => false,
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.client }))
vi.mock('@/app/admin/powers-of-attorney/actions', () => ({ resolvePoaReplyAction: async () => {} }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))

import Page from '@/app/admin/powers-of-attorney/page'
import { POA_MOVE_OUT_CONTRACT_LABEL, POA_PURPOSE_LABELS } from '@/lib/customers/poaPurposes'
import { PARTNER_DECLARED_SCOPE_NOTE } from '@/lib/partner-api/poaScope'

type Row = Record<string, unknown>
const companyId = '11111111-1111-4111-8111-111111111111'
const otherCompany = '22222222-2222-4222-8222-222222222222'

function client(powers: Row[]) {
  const tables: Record<string, Row[]> = {
    powers_of_attorney: powers,
    customers: [{ id: 'customer-a', company_id: companyId, full_name: 'Syntetisk kund', customer_number: 'K-1' }],
    companies: [{ id: companyId, name: 'Syntetiskt bolag' }],
    grid_owner_information_requests: [],
  }
  return { from(table: string) {
    let selected = [...(tables[table] ?? [])]
    const query = {
      select() { return query },
      eq(key: string, value: unknown) { selected = selected.filter((item) => item[key] === value); return query },
      in(key: string, values: unknown[]) { selected = selected.filter((item) => values.includes(item[key])); return query },
      or() { return query },
      ilike() { return query },
      order() { return query },
      limit(value: number) { selected = selected.slice(0, value); return query },
      range(start: number, end: number) { selected = selected.slice(start, end + 1); return query },
      then(resolve: (value: { data: Row[]; error: null }) => unknown) { return Promise.resolve(resolve({ data: selected, error: null })) },
    }
    return query
  } }
}

const partnerRow = (company: string, scopes: string[]): Row => ({
  id: `poa-${company}`, company_id: company, customer_id: 'customer-a', status: 'signed', source: 'partner_api', method: 'web',
  signed_at: '2026-12-19T10:00:00Z', accepted_at: '2026-12-19T10:00:00Z', created_at: '2026-12-19T10:00:00Z', evidence_payload: {},
  signed_scope_snapshot: scopes, scope_summary: { scopes, source: 'partner_uploaded_document', scope_basis: 'partner_declared', declared_by: 'partner_api' },
})

it('lists the purposes of a partner fullmakt with facility lookup and says the partner declared them; another company\'s row is not shown', async () => {
  io.client = client([partnerRow(companyId, ['supplier_switch', 'facility_information_lookup']), partnerRow(otherCompany, ['supplier_switch'])])
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  for (const [key, label] of Object.entries(POA_PURPOSE_LABELS)) {
    if (key === 'move_out') expect(html).not.toContain(label)
    else expect(html).toContain(label)
  }
  expect(html).toContain(PARTNER_DECLARED_SCOPE_NOTE)
  expect(html.split(PARTNER_DECLARED_SCOPE_NOTE)).toHaveLength(2)
})

it('a switch-only partner fullmakt names no metering data', async () => {
  io.client = client([partnerRow(companyId, ['supplier_switch'])])
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  expect(html).toContain(POA_PURPOSE_LABELS.current_supplier_contract)
  expect(html).not.toContain(POA_PURPOSE_LABELS.metering_data)
})

it('a partner move-out fullmakt lists the move-out and the information purposes, never the switch (owner decision 2026-12-19)', async () => {
  io.client = client([partnerRow(companyId, ['move_out', 'facility_information_lookup']), partnerRow(otherCompany, ['supplier_switch'])])
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  for (const label of [POA_PURPOSE_LABELS.move_out, POA_PURPOSE_LABELS.grid_owner_data, POA_MOVE_OUT_CONTRACT_LABEL, POA_PURPOSE_LABELS.metering_data]) {
    expect(html).toContain(label)
  }
  expect(html).not.toContain(POA_PURPOSE_LABELS.supplier_switch)
  expect(html).not.toContain(POA_PURPOSE_LABELS.current_supplier_contract)
  expect(html).toContain(PARTNER_DECLARED_SCOPE_NOTE)
})
