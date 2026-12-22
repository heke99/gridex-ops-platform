// The page about changed terms shows, per contract, whether the new price applies, waits, can be approved or is stopped
// and why. The actions check pricing.write and say in Swedish which contracts keep the earlier price.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyScopedActionAccess: vi.fn(), requireCompanyOperationalActionAccess: io.access }))
vi.mock('@/lib/customer-legal/termsChange', () => ({ registerTermsChangeNotice: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: () => ({ insert: async () => ({ error: null }) }) } }))

import { applyTermsChangePricesAction, planTermsChangePriceAction } from '@/app/admin/contracts/villkorsandring/actions'
import { TermsChangePrices } from '@/app/admin/contracts/villkorsandring/TermsChangePrices'
import { listTermsChangePrices, type TermsChangePriceRow } from '@/lib/contract-renewals/termsChangePrice'

const A = '00000000-0000-4000-8000-0000000000a1', N1 = '00000000-0000-4000-8000-000000000001', N2 = '00000000-0000-4000-8000-000000000002'
const row = (extra: Partial<TermsChangePriceRow>): TermsChangePriceRow => ({ company_id: A, notice_id: N1, contract_id: 'c', customer_id: 'k', contract_number: 'AV-1', contract_name: 'Rörligt',
  sent_on: '2026-07-20', effective_on: '2026-10-01', problem: null, current: { fixed_price_ore_per_kwh: 89.5, monthly_fee_sek: 49, spot_markup_ore_per_kwh: 6 },
  rights: { fixed_price_ore_per_kwh: false, monthly_fee_sek: true, spot_markup_ore_per_kwh: true }, planned: null, valid_from: null, state: 'price_missing', ...extra })
const html = (rows: TermsChangePriceRow[], canWrite = true) => renderToStaticMarkup(TermsChangePrices({ rows, companyId: A, canWrite }))
const form = (values: Array<[string, string]>) => { const f = new FormData(); f.set('company_id', A); for (const [key, value] of values) f.append(key, value); return f }
const shown = async (action: (f: FormData) => Promise<void>, f: FormData) => {
  const target = await action(f).then(() => '', (error: Error) => error.message.replace('REDIRECT:', ''))
  const url = new URL(target, 'http://x')
  return [url.searchParams.get('status'), url.searchParams.get('message')]
}
beforeEach(() => { io.rpc.mockReset(); io.access.mockReset().mockResolvedValue({ userId: 'u' }); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('status per contract', () => {
  it('offers only the parts the signed contract lets the company change', () => {
    const page = html([row({})])
    expect(page).toContain('Inget nytt pris är angivet. Det tidigare priset gäller.')
    expect(page).toContain('name="spot_markup_ore_per_kwh"')
    expect(page).not.toContain('name="fixed_price_ore_per_kwh"')
    expect(html([row({})], false)).not.toContain('<form')
  })
  it('lets staff approve only when the day has come', () => {
    const planned = { fixed_price_ore_per_kwh: null, monthly_fee_sek: null, spot_markup_ore_per_kwh: 8.5 }
    expect(html([row({ state: 'waiting', planned })])).toMatch(/Väntar till 1 oktober 2026(?![\s\S]*Godkänn det nya priset)/)
    expect(html([row({ state: 'ready', planned })])).toMatch(/Påslag, öre\/kWh: 8,5[\s\S]*Klart att godkänna[\s\S]*Godkänn valda priser/)
    expect(html([row({ state: 'applied', planned, valid_from: '2026-11-01' })])).toContain('Nytt pris gäller från 1 november 2026.')
  })
  it('explains why a price cannot be entered', () => {
    expect(html([row({ state: 'blocked', problem: 'terms_change_price_right_missing', current: undefined })])).toContain('Det signerade avtalet ger inte rätt att ändra')
    expect(html([row({ state: 'blocked', problem: 'terms_change_price_renewal_unsettled' })])).toContain('/admin/contracts/forlangningar/priser')
  })
  it('refuses rows of another company', async () => {
    io.rpc.mockResolvedValue({ data: [row({ company_id: 'other' })], error: null })
    await expect(listTermsChangePrices(A)).rejects.toThrow('scope_mismatch')
  })
})

describe('actions', () => {
  it('saves the entered price as numbers', async () => {
    io.rpc.mockResolvedValue({ data: { company_id: A, notice_id: N1, effective_on: '2026-10-01' }, error: null })
    const fields: Array<[string, string]> = [['notice_id', N1], ['spot_markup_ore_per_kwh', '8,5'], ['monthly_fee_sek', '']]
    expect(await shown(planTermsChangePriceAction, form(fields))).toEqual(['error', 'Bekräfta att priset är detsamma som i meddelandet till kunden.'])
    expect((await shown(planTermsChangePriceAction, form([...fields, ['price_in_notice', 'yes']])))[0]).toBe('ok')
    expect(io.access).toHaveBeenLastCalledWith(A, { allOf: ['contracts.read', 'pricing.write'] })
    expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_plan_terms_change_price_v1', { p_company_id: A, p_actor_user_id: 'u', p_notice_id: N1, p_fixed_price_ore_per_kwh: null, p_monthly_fee_sek: null, p_spot_markup_ore_per_kwh: 8.5 })
  })
  it('approves each contract on its own and says which reason stopped the rest', async () => {
    io.rpc.mockResolvedValueOnce({ data: { company_id: A, notice_id: N1, valid_from: '2026-10-01' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: '23514', message: 'terms_change_price_contract_bound' } })
    const [status, message] = await shown(applyTermsChangePricesAction, form([['notice_id', N1], ['notice_id', N2]]))
    expect(status).toBe('error')
    expect(message).toMatch(/^Nytt pris är godkänt för 1 avtal\. 1 avtal har kvar det tidigare priset: Avtalet har bindningstid/)
    expect(await shown(applyTermsChangePricesAction, form([]))).toEqual(['error', 'Markera minst ett avtal att godkänna.'])
  })
})
