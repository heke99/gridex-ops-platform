// The database refuses to activate a company without two payment methods (20261224940000). The error
// carries SQLSTATE 23514, so the staff only saw "Bolagsstatus kunde inte uppdateras." The cause and
// the way to Betalsätt must be shown, and the database's own text must not.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ transition: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  unstable_rethrow: () => undefined,
}))
vi.mock('@/lib/admin/guards', async (original) => ({
  ...await original<typeof import('@/lib/admin/guards')>(),
  requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }),
  requirePlatformAdminAccess: async () => ({ userId: 'admin', email: 'admin@example.test' }),
}))
vi.mock('@/lib/tenant/governance', async (original) => ({
  ...await original<typeof import('@/lib/tenant/governance')>(),
  getCompanyById: async () => ({ id: 'co-1', name: 'Bolaget', status: 'onboarding' }),
  listCompanyGovernanceSummaries: async () => [],
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin' } }, error: null }) } }),
}))
vi.mock('@/lib/supabase/service', () => {
  const query = { select: () => query, eq: () => query, single: async () => ({ data: { lifecycle_state_version: 3 }, error: null }), maybeSingle: async () => ({ data: { id: 'co-1', name: 'Bolaget', status: 'onboarding' }, error: null }) }
  return { supabaseService: { from: () => query, rpc: io.transition } }
})
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))

import { setCompanyOperationalStatusAction } from '@/app/admin/companies/actions'
import CompaniesPage from '@/app/admin/companies/page'

const refusal = {
  code: '23514', hint: null, details: 'company_payment_methods_two_required',
  message: 'Bolaget kan inte tas i drift: välj minst två betalsätt under Bolagsinställningar, Betalsätt.',
}
const activate = () => {
  const form = new FormData()
  form.set('company_id', 'co-1'); form.set('next_status', 'active')
  return setCompanyOperationalStatusAction({ ok: false, message: '' }, form)
}

beforeEach(() => { vi.stubGlobal('React', React); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

it('tells the staff why the company cannot be activated', async () => {
  io.transition.mockResolvedValue({ data: null, error: refusal })
  const result = await activate()
  expect(result.ok).toBe(false)
  expect(result.message).toMatch(/minst två betalsätt/)
  expect(result.message).toMatch(/Bolagsinställningar, Betalsätt/)
  expect(result.refusalCode).toBe('company_payment_methods_two_required')
})

it('keeps an unknown database error hidden', async () => {
  io.transition.mockResolvedValue({ data: null, error: { code: '23514', message: 'violates check constraint "companies_x"', details: 'Failing row (secret)' } })
  expect(await activate()).toEqual({ ok: false, message: 'Bolagsstatus kunde inte uppdateras.' })
})

it('the companies page links to Betalsätt', async () => {
  const open = async (query: Record<string, string>) => renderToStaticMarkup(await CompaniesPage({ searchParams: Promise.resolve(query) }))
  expect(await open({ error: 'Orsak', orsak: 'company_payment_methods_two_required' })).toContain('href="/admin/company-settings/betalsatt"')
  // The address can only name a known code, never a page.
  for (const orsak of ['https://evil.example', 'constructor', 'signature_request_contract_state_invalid']) {
    const html = await open({ error: 'Orsak', orsak })
    expect(html).not.toContain('evil.example')
    expect(html).not.toContain('betalsatt')
  }
})
