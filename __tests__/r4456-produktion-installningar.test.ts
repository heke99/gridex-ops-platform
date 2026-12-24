// r4456: NY.53, NY.60, NY.67, PB.03, PB.04
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = '00000000-0000-4000-8000-000000000021', PLATFORM = '00000000-0000-4000-8000-000000000001'
const io = vi.hoisted(() => ({ allowed: true, calls: [] as Array<{ name: string; args: Record<string, unknown> }>, answers: {} as Record<string, unknown>, revalidated: 0 }))
vi.mock('next/cache', () => ({ revalidatePath: () => { io.revalidated++ } }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error(url), { digest: 'NEXT_REDIRECT' }) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => { if (!io.allowed) throw new Error('Forbidden'); return { userId: PLATFORM } } }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  io.calls.push({ name, args }); return io.answers[name] ?? { data: null, error: null }
} } }))
import ProductionSettingsSection from '@/app/admin/companies/[id]/ProductionSettingsSection'
import { saveProductionTermsAction, setProductionOfferAction } from '@/app/admin/companies/[id]/production-actions'
import { MANDATE_STEPS, readProductionSettings, type ProductionSettings } from '@/lib/production/companySettings'
import { productionSupplyStartIssues } from '@/lib/production/supplyStartRequirements'
import { readableProductionOfferError } from '@/lib/production/offerGate'

const counts = { runningContracts: 12, awaitingSignature: 1, pendingZ03L: 0, pendingZ03LK: 0, pendingZ09D: 0, unpaidCompensation: 0, openObjections: null }
const settings: ProductionSettings = { today: '2027-02-01', open: false, decisions: [], terms: { receipt_terms: null, production_contract: null },
  offerGaps: [], supplyStartGaps: [], shutdown: { counts, missingFlows: [] } }
const terms = { terms_text: 'Villkor', price_model: { model: 'synthetic' }, origin_guarantees_included: false, origin_guarantees_terms: null, self_billing_terms: 'S', mandate: null, valid_from: '2027-01-01' }
const form = (values: Record<string, string>) => { const data = new FormData(); for (const [key, value] of Object.entries({ company_id: A, valid_from: '2027-02-01', ...values })) data.set(key, value); return data }
const url = async (work: Promise<unknown>) => decodeURIComponent(await work.then(() => 'no redirect', (error: Error) => error.message))
const written = () => io.calls.filter(call => call.name !== 'ediel_read_production_settings_v1')
const page = (changes: Partial<ProductionSettings> = {}) => renderToStaticMarkup(React.createElement(ProductionSettingsSection, { companyId: A, settings: { ...settings, ...changes } }))
beforeEach(() => { vi.stubGlobal('React', React); Object.assign(io, { allowed: true, calls: [], answers: {}, revalidated: 0 }) })

describe('turning production contracts on and off', () => {
  it('writes nothing for a user who is not a platform administrator', async () => {
    io.allowed = false
    await expect(setProductionOfferAction(form({ enabled: 'on', reason: 'Beslut' }))).rejects.toThrow('Forbidden')
    await expect(saveProductionTermsAction(form({ kind: 'receipt_terms' }))).rejects.toThrow('Forbidden')
    expect(io.calls).toEqual([])
  })
  it('turns on with the server\'s user, never one from the form', async () => {
    expect(await url(setProductionOfferAction(form({ enabled: 'on', reason: 'Beslut', actor_user_id: 'x' })))).toContain('success=')
    expect(written()).toEqual([{ name: 'ediel_set_production_offer_v1', args: { p_company_id: A, p_actor_user_id: PLATFORM, p_enabled: true, p_valid_from: '2027-02-01', p_valid_to: null, p_reason: 'Beslut', p_acknowledged: null } }])
  })
  it('turns off only with the confirmed numbers', async () => {
    const off = { enabled: 'off', reason: 'Beslut', acknowledged_counts: JSON.stringify(counts) }
    for (const wrong of [off, { ...off, confirmed: 'yes', acknowledged_counts: '{' }, { ...off, enabled: 'maybe' }]) expect(await url(setProductionOfferAction(form(wrong)))).toContain('error=')
    expect(written()).toEqual([])
    await url(setProductionOfferAction(form({ ...off, confirmed: 'yes' })))
    expect(written()[0].args).toMatchObject({ p_enabled: false, p_acknowledged: counts })
  })
  it.each([
    [{ message: 'production_offer_gaps', details: '[{"code":"price_model_missing"},{"code":"production_brp_undecided","gridArea":"STH"}]' }, 'Prismodell för produktionsavtal saknas. Balansansvarig för produktion är inte fastställd i nätområde STH.'],
    [{ message: 'production_shutdown_flow_missing', details: '{"missingFlows":["payout"]}' }, 'sakna fungerande flöde för utbetalning'],
    [{ message: 'production_shutdown_counts_changed' }, 'Ingenting är ändrat'],
    [{ message: 'duplicate key secret_table' }, 'Ändringen kunde inte sparas. Försök igen.'],
  ])('explains the refusal %o', async (error, text) => {
    io.answers.ediel_set_production_offer_v1 = { data: null, error }
    const target = await url(setProductionOfferAction(form({ enabled: 'on', reason: 'Beslut' })))
    expect(target).toContain(text); expect(target).toContain('error='); expect(target).not.toContain('secret_table'); expect(io.revalidated).toBe(0)
  })
})

describe('saving terms', () => {
  const current = (value: unknown) => { io.answers.ediel_read_production_settings_v1 = { data: { ...settings, terms: { receipt_terms: value, production_contract: value } }, error: null } }
  it('keeps the saved price model, which the form does not show', async () => {
    current(terms); await url(saveProductionTermsAction(form({ kind: 'production_contract', terms_text: 'Nya villkor' })))
    expect(written()[0].args).toMatchObject({ p_kind: 'production_contract', p_terms: { termsText: 'Nya villkor', priceModel: { model: 'synthetic' }, mandate: null, originGuaranteesIncluded: false } })
  })
  it('saves nothing when the current version cannot be read', async () => {
    io.answers.ediel_read_production_settings_v1 = { data: null, error: { message: 'timeout' } }
    expect(await url(saveProductionTermsAction(form({ kind: 'receipt_terms', terms_text: 'X' })))).toContain('error=')
    expect(written()).toEqual([])
  })
  it('sends every step of the mandate, with a named party for the ones left out', async () => {
    current(null); await url(saveProductionTermsAction(form({ kind: 'production_contract', agent: 'yes', responsible_payout: 'Bolaget', ...Object.fromEntries(MANDATE_STEPS.slice(0, -1).map(([step]) => [`mandate_${step}`, 'included'])) })))
    expect((written()[0].args.p_terms as { mandate: unknown }).mandate).toEqual({ ...Object.fromEntries(MANDATE_STEPS.slice(0, -1).map(([step]) => [step, { included: true }])), payout: { included: false, responsible: 'Bolaget' } })
  })
  it('reads a company without saved terms as missing, not as empty terms', async () => {
    current({ terms_text: null, valid_from: null })
    expect((await readProductionSettings(A, PLATFORM)).terms).toEqual({ receipt_terms: null, production_contract: null })
  })
})

describe('the company page', () => {
  it.each([['off', {}], ['on', { open: true }], ['unread', null]] as const)('always says that receiving is on and has no control for it (%s)', (_name, changes) => {
    const html = changes ? page(changes) : renderToStaticMarkup(React.createElement(ProductionSettingsSection, { companyId: A, settings: null }))
    expect(html).toContain('Mottagningsplikt: på. Kan inte stängas av.')
    expect(html).not.toMatch(/name="[^"]*(receiv|mottag)/i)
  })
  it('shows what is missing and the numbers before a shutdown, and an unknown number as unknown', () => {
    expect(page({ offerGaps: [{ code: 'price_model_missing', gridArea: null }] })).toContain('Prismodell för produktionsavtal saknas.')
    const html = page({ open: true })
    expect(html).toContain('<dd class="font-bold">12</dd>'); expect(html).toContain('Kan inte räknas ännu'); expect(html).toContain('Stäng av nya produktionsavtal')
  })
  it('offers no shutdown button while running contracts would lose a flow', () => {
    const html = page({ open: true, shutdown: { counts, missingFlows: ['compensation', 'payout'] } })
    expect(html).toContain('beräkning av ersättning, utbetalning'); expect(html).not.toContain('Stäng av nya produktionsavtal')
  })
  it('lets a planned opening be withdrawn', () => {
    const html = page({ decisions: [{ id: '1', enabled: true, validFrom: '2027-03-01', validTo: null, reason: 'Plan', decidedAt: '' }] })
    expect(html).toContain('av, på från 2027-03-01'); expect(html).toContain('Stäng av nya produktionsavtal')
  })
})

describe('before the first supply', () => {
  const gaps = [{ code: 'receipt_terms_missing' }, { code: 'production_brp_undecided', gridArea: 'STH' }]
  it('blocks a company that has not started and only warns one that already supplies', async () => {
    io.answers.ediel_production_supply_start_gaps_v1 = { data: gaps, error: null }
    const fresh = await productionSupplyStartIssues(A, false), live = await productionSupplyStartIssues(A, true)
    expect(fresh.blocking.map(issue => issue.code)).toEqual(['receipt_terms_missing', 'production_brp_undecided:STH']); expect(fresh.warnings).toEqual([])
    expect(live).toEqual({ blocking: [], warnings: fresh.blocking })
  })
  it('passes without gaps, and never counts an unreadable answer as ready', async () => {
    io.answers.ediel_production_supply_start_gaps_v1 = { data: [], error: null }
    expect(await productionSupplyStartIssues(A, false)).toEqual({ blocking: [], warnings: [] })
    for (const answer of [{ data: null, error: { message: 'x' } }, { data: null, error: null }]) {
      io.answers.ediel_production_supply_start_gaps_v1 = answer
      expect((await productionSupplyStartIssues(A, false)).blocking.map(issue => issue.code)).toEqual(['production_supply_start_unreadable'])
    }
  })
})

it('gives staff an understandable reason and leaves other errors alone', () => {
  expect((readableProductionOfferError({ message: 'production_offers_closed', code: '23514' }) as Error).message).toContain('Nya avtal om elproduktion är avstängda')
  const other = { message: 'other' }; expect(readableProductionOfferError(other)).toBe(other)
})
