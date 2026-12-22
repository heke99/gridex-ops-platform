// AVT-003, 004, 005, 040, 042: ett aktivt val, jämförelse mot standard och besked från det som sparades.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ rpc: [] as Array<{ name: string; args: Row }>, answer: {} as Row, error: null as unknown, tables: {} as Record<string, Row[]>, offers: [] as Row[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }), requirePlatformAdminAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Row) => { if (name === 'gridex_published_offer_legal_status_v1') return { data: io.offers, error: null }
    io.rpc.push({ name, args }); return { data: io.error ? null : io.answer, error: io.error } },
  from: (table: string) => {
    let rows = [...(io.tables[table] ?? [])]
    const builder = { select: () => builder, order: () => builder, limit: () => builder, in: () => builder, maybeSingle: async () => ({ data: rows[0] ?? null, error: null }), eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return builder },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve) }
    return builder
  },
} }))

import { applyLegalChoiceAction, saveLegalOriginalAction } from '@/app/admin/companies/[id]/villkor/actions'
import CompanyLegalChoicesPage from '@/app/admin/companies/[id]/villkor/page'
import { contractDatabaseErrorMessage, contractLifecycleError } from '@/lib/contracts/lifecycleErrors'
import { salesChannelErrorFrom } from '@/lib/customer-contracts/salesChannel'
import { LegalChoiceForm } from '@/app/admin/companies/[id]/villkor/LegalChoiceForms'
import { GET as downloadOriginal } from '@/app/admin/companies/[id]/villkor/original/[originalId]/route'
import { compareLegalTexts, unknownLegalFields } from '@/lib/legal/textComparison'

const A = '10000000-0000-4000-8000-000000000001'
const START = { ok: false, message: '' }
const form = (fields: Record<string, string | string[] | File>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) for (const item of Array.isArray(value) ? value : [value]) data.append(key, item)
  return data
}
const own = { module_key: 'billing_terms', choice: 'own_replacement', scope: 'selected', product_ids: ['mix'], customer_type: 'business', version: '1', title: 'Villkor', body: 'Text', confirmed: 'on' }
beforeEach(() => { Object.assign(io, { offers: [], rpc: [], error: null, tables: {}, answer: { company_id: A, module_key: 'billing_terms', choice: 'own_replacement', status: 'published', version_label: '1' } }) })

describe('jämförelsen', () => {
  it('visar vad som tas bort, läggs till och är kvar', () => {
    expect(compareLegalTexts('Ett\nTvå\nTre', 'Ett\nNy\nTre')).toEqual([
      { kind: 'same', text: 'Ett' }, { kind: 'removed', text: 'Två' }, { kind: 'added', text: 'Ny' }, { kind: 'same', text: 'Tre' }])
  })
  it('hittar fält som systemet inte kan fylla i', () => {
    expect(unknownLegalFields('{{legal_name}} {{pris}} {{ legal_name }}', ['legal_name'])).toEqual(['{{pris}}', '{{ legal_name }}'])
  })
})

describe('formuläret', () => {
  it('har inget förvalt sätt, ingen förvald avtalsdel och ingen förvald omfattning', () => {
    const html = renderToStaticMarkup(createElement(LegalChoiceForm, {
      action: async (state) => state, companyName: 'Bolag A', modules: [{ value: 'billing_terms', label: 'Faktureringsvillkor' }],
      choices: [{ value: 'standard', label: 'Standardtext' }, { value: 'own_replacement', label: 'Egen' }],
      products: [], templates: [], originals: [], offers: [], knownFields: [] }))
    expect(html).not.toMatch(/ checked=""/)
    expect(html).toContain('<option value="" disabled="" selected="">Välj avtalsdel</option>')
  })
})

describe('ångertexten', () => {
  it.each(['withdrawal_right', 'withdrawal_form'])('%s kan inte bli en egen hel text, och beskedet säger varför', async (moduleKey) => {
    const result = await applyLegalChoiceAction(A, START, form({ ...own, module_key: moduleKey }))
    expect(result).toEqual({ ok: false, message: expect.stringContaining('Välj standardtexten, med eller utan tillägg.') })
    expect(io.rpc).toEqual([])
  })
  it('databasens stopp får samma besked', async () => {
    io.error = { code: '23514', message: 'withdrawal_standard_required' }
    expect((await applyLegalChoiceAction(A, START, form(own))).message).toContain('signeringslänkar inte skickas')
  })
  it('sidan säger varför signeringslänkar nekas och att erbjudandet måste publiceras om', async () => {
    io.tables.companies = [{ id: A, name: 'Bolag A', slug: 'bolag-a' }]
    io.offers = [{ company_id: A, offer_kind: 'internal', offer_id: 'o1', offer_name: 'Rörligt', contract_product_id: null, customer_type: 'private',
      required_modules: [], legal_bundle_version_id: 'b1', outdated_modules: ['withdrawal_right'], withdrawal_problem: 'own_text' }]
    const html = renderToStaticMarkup(await CompanyLegalChoicesPage({ params: Promise.resolve({ id: A }) }))
    expect(html).toContain('Måste publiceras om: Ångerrätt')
    expect(html).toContain('Signeringslänkar kan inte skickas, eftersom ångertexten är bolagets egen hela text.')
  })
})

describe('publiceringskontrollen och signeringsfelet', () => {
  it('visar orsaken om ångertexten i stället för det allmänna beskedet', () => {
    const error = contractLifecycleError({ ok: false, code: 'contract_version_not_publishable',
      blockers: [{ code: 'withdrawal_information_own_text', message: 'Avtalsdelen "Ångerrätt" har bolagets egen hela text.' }] }, 'x')
    expect(contractDatabaseErrorMessage(error)).toBe('Avtalsdelen "Ångerrätt" har bolagets egen hela text.')
  })
  it.each([['own_text', 'bolagets egen hela text'], ['outdated', 'äldre ångertext'], ['company_details', 'saknar bolagets namn, adress eller e-post'], ['incomplete', 'saknar fullständig information']])(
    'signeringslänken nekas med orsaken %s', (reason, message) => {
      expect(salesChannelErrorFrom({ message: `sales_channel_withdrawal_information_${reason}` })?.message).toContain(message)
    })
})

describe('att spara ett val', () => {
  it('skickar exakt produkt, kundslag och svensk dygnsstart, och beskriver det sparade', async () => {
    const result = await applyLegalChoiceAction(A, START, form({ ...own, valid_from: '2027-01-15' }))
    expect(result).toEqual({ ok: true, message: expect.stringContaining('Faktureringsvillkor: Bolagets egen hela text, version 1 är sparad.') })
    expect(result.message).toContain('tecknade avtal är oförändrade')
    expect(io.rpc[0].args).toMatchObject({ p_company_id: A, p_contract_product_ids: ['mix'], p_customer_type: 'business', p_valid_from: '2027-01-14T23:00:00.000Z', p_actor_user_id: 'admin' })
  })
  it.each([
    [{ choice: '' }, 'Välj om standardtexten'], [{ module_key: '' }, 'Välj avtalsdel.'], [{ scope: '' }, 'Välj om texten gäller alla produkter'],
    [{ product_ids: [] as string[] }, 'Välj minst en produkt.'], [{ confirmed: '' }, 'Bekräfta att du har läst'], [{ body: 'Pris {{pris}}' }, 'Texten har fält som inte kan fyllas i: {{pris}}'],
  ])('stoppar ett ofullständigt val %#', async (change, message) => {
    const result = await applyLegalChoiceAction(A, START, form({ ...own, ...change }))
    expect(result.ok).toBe(false)
    expect(result.message).toContain(message)
    expect(io.rpc).toEqual([])
  })
  it('säger inte att texten är publicerad när databasen svarar något annat', async () => {
    io.answer = { ...io.answer, status: 'draft' }
    expect(await applyLegalChoiceAction(A, START, form(own))).toEqual({ ok: false, message: 'Valet kunde inte bekräftas. Ladda om sidan och kontrollera vad som gäller.' })
  })
  it('förklarar en krock', async () => {
    io.error = { code: '23505', message: 'tenant_legal_version_conflict' }
    expect((await applyLegalChoiceAction(A, START, form(own))).message).toContain('Ange ett nytt versionsnamn.')
  })
})

describe('originalet', () => {
  const fields = { module_key: 'billing_terms', sender: 'Bolag A', received_on: '2026-12-01', mandate: 'Firmatecknare', file: new File(['original'], 'villkor.pdf', { type: 'application/pdf' }) }
  it('sparas med avsändare, datum och behörighet', async () => {
    expect(await saveLegalOriginalAction(A, START, form(fields))).toEqual({ ok: true, message: 'Originalet villkor.pdf är sparat.' })
    expect(io.rpc).toHaveLength(1)
    expect(io.rpc[0]).toMatchObject({ name: 'gridex_save_tenant_legal_original_v1', args: { p_company_id: A, p_content_base64: Buffer.from('original').toString('base64'), p_sender: 'Bolag A', p_received_on: '2026-12-01', p_mandate: 'Firmatecknare' } })
  })
  it('kräver vem som har godkänt', async () => {
    expect((await saveLegalOriginalAction(A, START, form({ ...fields, mandate: '' }))).message).toContain('Ange vem hos bolaget som har godkänt')
  })
  it('laddas ner oförändrat, men aldrig för ett annat bolag', async () => {
    const originalId = '10000000-0000-4000-8000-000000000009'
    io.tables.tenant_legal_originals = [{ id: originalId, company_id: A, file_name: 'villkor.pdf', content: `\\x${Buffer.from('original').toString('hex')}` }]
    const get = (id: string) => downloadOriginal(new Request('https://x.test'), { params: Promise.resolve({ id, originalId }) })
    expect(await (await get(A)).text()).toBe('original')
    expect((await get('10000000-0000-4000-8000-000000000002')).status).toBe(404)
  })
})
