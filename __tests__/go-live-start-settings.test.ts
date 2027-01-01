import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rpc: vi.fn(), admin: vi.fn(), redirect: vi.fn((to: string) => { throw Error(`redirect:${to}`) }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.admin }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: io.redirect }))

import { setCompanyMeteringMailAction } from '@/app/admin/platform/go-live/metering-mail-actions'
import { CompanyStartSettings } from '@/components/admin/go-live/CompanyStartSettings'
import { OwnerDecisionNotice } from '@/components/admin/go-live/OwnerDecisionNotice'
import PricingCalculationBaseField, { PRICING_CALCULATION_BASES } from '@/components/admin/contracts/PricingCalculationBaseField'
import { readCompanyBrpStatus, type CompanyBrpStatus } from '@/lib/ediel/production/companyBrpStatus'
import { readFileSync } from 'node:fs'

const company = '10000000-0000-4000-8000-000000000001', user = '10000000-0000-4000-8000-000000000002'
const brp = (status: CompanyBrpStatus['status'], id: string | null = '11111'): CompanyBrpStatus => ({ status, brpEdielId: id, brpName: id && 'Syntetisk Balans', validFrom: null })
const html = (b: CompanyBrpStatus | null, mail: boolean | null) => renderToStaticMarkup(CompanyStartSettings({ companyId: company, brp: b, meteringMail: mail }))
const form = (...values: string[]) => { const f = new FormData(); for (const v of values) f.append('enabled', v); return f }
beforeEach(() => { vi.clearAllMocks(); io.admin.mockResolvedValue({ userId: user }) })

it('säger på vanlig svenska att balansansvarig saknas och länkar till valet i just det bolaget', () => {
  const page = html(brp('missing', null), false)
  expect(page).toContain('Balansansvarig saknas.')
  expect(page).toContain(`href="/admin/companies/${company}#brp"`)
  expect(page).not.toMatch(/BRP|ediel_|production/)
  expect(html(brp('ready'), false)).toContain('Balansansvarig är klar.')
  for (const status of ['ended', 'not_verified', 'not_started', 'not_registered'] as const) {
    const held = html(brp(status), true)
    expect(held).toContain('Kundens byte kan inte anmälas')
    expect(held).not.toContain('Balansansvarig är klar.')
  }
  expect(html(null, null)).not.toMatch(/är klar|Slå på|Stäng av/)
})

it('läser bara svaret för det bolag som frågades', async () => {
  io.rpc.mockResolvedValue({ data: { ...brp('ready'), companyId: company, environment: 'production' }, error: null })
  expect(await readCompanyBrpStatus(company)).toEqual(brp('ready'))
  await expect(readCompanyBrpStatus(user)).rejects.toThrow('company_brp_status_invalid')
  io.rpc.mockResolvedValue({ data: null, error: Error('fel') })
  await expect(readCompanyBrpStatus(company)).rejects.toThrow('fel')
})

it('slår på och av mejlen för bolaget med samma kontroll som kundkortet', async () => {
  expect(html(brp('ready'), false)).toContain('Slå på mejl till nätägaren')
  expect(html(brp('ready'), true)).toContain('Stäng av mejl till nätägaren')
  for (const [value, enabled, code] of [['on', true, 'matmejl-pa'], ['off', false, 'matmejl-av']] as const) {
    io.rpc.mockResolvedValue({ data: enabled, error: null })
    await expect(setCompanyMeteringMailAction(company, form(value))).rejects.toThrow(`redirect:/admin/platform/go-live/${company}?beslut=${code}#matvardesmejl`)
    expect(io.rpc).toHaveBeenLastCalledWith('gridex_metering_mail_set_sending_v1', { p_company_id: company, p_actor_user_id: user, p_enabled: enabled })
    expect(renderToStaticMarkup(OwnerDecisionNotice({ code })!)).toContain('Mejl till nätägaren är')
  }
})

it('ändrar inget utan behörighet, giltigt val eller svar från databasen', async () => {
  await expect(setCompanyMeteringMailAction(company, form('on', 'off'))).rejects.toThrow('matmejl-oklart')
  await expect(setCompanyMeteringMailAction('x', form('on'))).rejects.toThrow('metering_mail_company_required')
  io.admin.mockRejectedValue(Error('nekad'))
  await expect(setCompanyMeteringMailAction(company, form('on'))).rejects.toThrow('nekad')
  expect(io.rpc).not.toHaveBeenCalled()
  io.admin.mockResolvedValue({ userId: user })
  io.rpc.mockResolvedValue({ data: null, error: { message: 'metering_mail_forbidden' } })
  await expect(setCompanyMeteringMailAction(company, form('on'))).rejects.toThrow('matmejl-oklart')
})

it('rabattens förval finns i listan', () => {
  const field = renderToStaticMarkup(PricingCalculationBaseField({ name: 'discount_calculation_base' }))
  const chosen = /<option value="([^"]+)" selected/.exec(field)?.[1]
  expect(PRICING_CALCULATION_BASES.map(([value]) => value)).toContain(chosen)
  // Formuläret får inte ange ett eget förval som saknas i listan.
  const source = readFileSync('components/admin/contracts/ContractOfferAdminForm.tsx', 'utf8')
  const own = /name="discount_calculation_base" defaultValue=\{offer\?\.discount_calculation_base \?\? ([^}]+)\}/.exec(source)?.[1]
  expect(['undefined', ...PRICING_CALCULATION_BASES.map(([value]) => `"${value}"`)]).toContain(own)
})
