// N38: DAL (2005:59) 2 kap. 2 § p. 1 and marknadsföringslagen 10 §. The public form is an application:
// it names the company behind it and never says that a contract exists.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, error: null as unknown, result: { status: 'created' } as unknown, redirect: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'companies') throw Error(table)
  const filters: Record<string, unknown> = {}
  const q = { select: () => q, eq: (k: string, v: unknown) => { filters[k] = v; return q },
    maybeSingle: async () => ({ data: io.error ? null : io.rows.find((row) => Object.entries(filters).every(([k, v]) => row[k] === v)) ?? null, error: io.error }) }
  return q
} } }))
vi.mock('@/lib/external-contracts/intake', () => ({
  parseExternalContractFormData: () => ({ companySlug: 'bolag-a', offerReference: 'O1' }),
  createExternalContractIntake: async () => io.result,
}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { io.redirect = url; throw Error('REDIRECT') } }))

import Page from '@/app/teckna-avtal/page'
import { submitExternalContractAction } from '@/app/teckna-avtal/actions'

const company = { slug: 'bolag-a', name: 'Exempel El AB', org_number: '556000-0000', support_email: 'kund@example.test', phone: '08-000 00 00', address_line_1: 'Gatan 1', address_line_2: null, postal_code: '111 11', city: 'Staden', status: 'active', production_status: 'live', live_approved_at: '2026-01-01' }
const render = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ bolag: 'bolag-a', offer_reference: 'O1', ...params }) }))

beforeEach(() => { io.rows = [company]; io.error = null; io.redirect = ''; vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('N38 public application form', () => {
  it('names the company with its registered contact details and says that it is an application', async () => {
    const html = await render()
    for (const text of ['Exempel El AB', '556000-0000', 'kund@example.test', '08-000 00 00', 'Gatan 1, 111 11 Staden', 'Ansök om elavtal', 'Skicka ansökan']) expect(html).toContain(text)
    expect(html).toContain('Du ingår inget avtal genom att skicka formuläret')
    expect(html).not.toMatch(/>Teckna avtal<|Skicka avtalsbegäran/)
  })

  it('leaves out what is not registered instead of inventing it', async () => {
    io.rows = [{ ...company, phone: null, support_email: ' ', address_line_1: null, postal_code: null, city: null }]
    const html = await render()
    expect(html).toContain('Exempel El AB')
    expect(html).not.toMatch(/Telefon:|E-post:|Adress:|Varumärke:|>null<|>undefined</)
  })

  it('names the legal party when the company sells under a brand', async () => {
    io.rows = [{ ...company, legal_name: 'Exempel Energi Sverige AB' }]
    const html = await render()
    expect(html).toContain('Ansök om elavtal hos Exempel Energi Sverige AB')
    expect(html).toMatch(/Varumärke: <\/dt><dd[^>]*>Exempel El AB/)
  })

  it.each(['created', 'needs_review'])('after submission (%s): application received, no contract concluded, by which company', async (status) => {
    io.result = { status }
    await expect(submitExternalContractAction(new FormData())).rejects.toThrow('REDIRECT')
    const params = Object.fromEntries(new URL(io.redirect, 'https://x.test').searchParams)
    expect(params.message).toMatch(/ansökan är mottagen/)
    expect(params.message).toMatch(/Inget avtal har ingåtts/)
    const html = await render(params)
    expect(html).toContain(params.message)
    expect(html).toContain('Exempel El AB')
    expect(html).not.toMatch(/Avtalet är mottaget|tagit emot avtalet/)
    // A sent application is not offered for a second submission.
    expect(html).not.toContain('<form')
  })

  it.each([['unknown', () => { io.rows = [] }], ['not open for contracts', () => { io.rows = [{ ...company, status: 'paused' }] }], ['lookup failed', () => { io.error = { message: 'secret' } }]])('shows no form without an identified company: %s', async (_name, arrange) => {
    arrange()
    const html = await render()
    expect(html).not.toContain('<form')
    expect(html).not.toContain('secret')
    expect(html).toMatch(/Bolaget|bolaget/)
  })
})
