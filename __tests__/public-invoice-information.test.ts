// N18 / FK-07 (2)(3): the public page and the admin action, through the real loader, page and action
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b'
const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  error: null as null | { message: string }, allowed: true }))

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => { if (!io.allowed) throw new Error('Forbidden'); return { userId: 'actor' } } }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: A }) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => ({}) }))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    let rows = io.tables[table] ?? []
    const query = {
      select: () => query, order: () => query, limit: () => query, in: () => query, gte: () => query, lte: () => query,
      eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return query },
      or: (filter: string) => { const slug = filter.split(',')[0].replace('slug.eq.', ''); rows = rows.filter(row => row.slug === slug); return query },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
    }
    return query
  }
  return { supabaseService: { from, rpc: async (name: string, args: Record<string, unknown>) => { io.rpc.push({ name, args }); return { data: io.error ? null : { revision: 1, changed: true }, error: io.error } } } }
})
vi.mock('@/lib/supabase/tenantDb', async () => {
  const { supabaseService } = await import('@/lib/supabase/service')
  return { tenantDb: (companyId: string) => ({
    unscoped: () => supabaseService,
    from: (table: string) => ({ select: () => supabaseService.from(table).select().eq('company_id', companyId) }),
  }) }
})

import Page from '@/app/fakturainformation/[bolag]/page'
import { saveEnergyMixAction } from '@/app/admin/billing/invoice-information/actions'

const company = (id: string, slug: string, extra = {}) => ({ id, slug, status: 'active', name: `${slug} AB`, legal_name: `${slug} AB`, org_number: '5560000000', phone: '010-1', support_email: `${slug}@example.invalid`,
  address_line_1: 'Gatan 1', postal_code: '11122', city: 'Ort', metadata: { secret_note: 'internt' }, billing_settings: { provider: 'hemlig' }, ...extra })
beforeEach(() => {
  io.rpc = []; io.error = null; io.allowed = true
  const year = new Date().getUTCFullYear() - 1
  io.tables = {
    companies: [company(A, 'alfa', { complaints_email: 'klagomal@example.invalid' }), company(B, 'beta'), company('c', 'pausad', { status: 'paused' })],
    company_invoice_information: [{ company_id: A, revision: 1, other_services: 'Vi säljer laddboxar.', compensation_terms: 'Du får pengarna tillbaka.' }],
    company_energy_mixes: [{ company_id: A, energy_year: year, revision: 1, no_sales: false, renewable_percent: '49.50', nuclear_percent: '30.00', fossil_percent: '20.50', co2_g_per_kwh: '150.400', nuclear_waste_g_per_kwh: '0.801', guarantees_of_origin_percent: '60.00', disclosure_basis: 'guarantees_of_origin', source: 'Ursprungsgarantier' }],
  }
})
const render = async (bolag: string) => renderToStaticMarkup(await Page({ params: Promise.resolve({ bolag }) }))

describe('the public page', () => {
  it('shows every point the invoice may refer to, without internal data', async () => {
    const html = await render('alfa')
    for (const expected of ['Säga upp ditt elavtal', 'Byta elleverantör', 'elpriskollen.se', 'Förnybart 49,5 %', '60 % av den sålda elen bygger på annullerade ursprungsgarantier', '0,801 g/kWh', 'Vi säljer laddboxar.', 'Du får pengarna tillbaka.',
      'klagomal@example.invalid', 'Dina rättigheter som konsument', 'energimarknadsbyran.se', 'Box 174, 101 23 Stockholm', 'energiochklimatradgivningen.se', 'ei.se/kundflex', '010-1']) expect(html).toContain(expected)
    for (const hidden of [A, 'internt', 'hemlig', 'beta AB']) expect(html).not.toContain(hidden)
  })
  it('keeps companies apart and says when something is not published', async () => {
    const html = await render('beta')
    expect(html).toContain('inte publicerade ännu')
    expect(html).not.toContain('laddboxar')
  })
  it.each(['okand', 'pausad', 'a,b.eq.1'])('is not found for %s', async (slug) => { await expect(render(slug)).rejects.toThrow('NEXT_NOT_FOUND') })
})

describe('saving the energy mix', () => {
  const form = (values: Record<string, string> = {}) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ expected_company_id: A, expected_revision: '0', energy_year: '2025', renewable_percent: '49,5', nuclear_percent: '30', fossil_percent: '20,5',
      co2_g_per_kwh: '150,4', nuclear_waste_g_per_kwh: '0,801', guarantees_of_origin_percent: '60', disclosure_basis: 'guarantees_of_origin', source: 'Ursprungsgarantier', ...values })) data.set(key, value)
    return data
  }
  const idle = { status: 'idle' as const, message: '' }
  it('writes Swedish decimals for the selected company', async () => {
    expect((await saveEnergyMixAction(idle, form())).status).toBe('saved')
    expect(io.rpc).toEqual([{ name: 'gridex_save_company_energy_mix_v1', args: expect.objectContaining({ p_company_id: A, p_actor_user_id: 'actor', p_energy_year: 2025, p_expected_revision: 0,
      p_values: { no_sales: false, renewable_percent: 49.5, nuclear_percent: 30, fossil_percent: 20.5, co2_g_per_kwh: 150.4, nuclear_waste_g_per_kwh: 0.801, guarantees_of_origin_percent: 60, disclosure_basis: 'guarantees_of_origin', source: 'Ursprungsgarantier' } }) }])
  })
  it.each([[{ fossil_percent: '40' }], [{ co2_g_per_kwh: '' }], [{ renewable_percent: 'abc' }], [{ source: '' }], [{ disclosure_basis: '' }], [{ disclosure_basis: 'residual_mix' }], [{ guarantees_of_origin_percent: '' }], [{ energy_year: '2999' }], [{ expected_company_id: B }]])('refuses %j without writing', async (values) => {
    expect((await saveEnergyMixAction(idle, form(values as unknown as Record<string, string>))).status).toBe('error')
    expect(io.rpc).toEqual([])
  })
  it('refuses without permission and explains a conflict', async () => {
    io.allowed = false
    expect((await saveEnergyMixAction(idle, form())).message).toContain('behörighet')
    io.allowed = true; io.error = { message: 'invoice_information_revision_conflict' }
    expect((await saveEnergyMixAction(idle, form())).message).toContain('ändrats av någon annan')
  })
})
