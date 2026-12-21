// R9: an offer states its notice period in days or in months, never both. The days
// follow the offer from the form through the save command and back into the form, and an
// offer in days is not published where only months can be shown.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = '03000000-0000-4000-8000-000000000001'
const OFFER = '03000000-0000-4000-8000-000000000002'
const port = vi.hoisted(() => ({
  rpc: vi.fn(),
  offer: null as null | Record<string, unknown>,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } })) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: vi.fn(), rpc: vi.fn() },
  createSupabaseServiceRequestClient: () => ({ rpc: port.rpc }),
}))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: vi.fn(async (_user: string, company: string) => company) }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: vi.fn() }))
vi.mock('@/lib/contracts/permissions', () => ({ requireContractPermissionAction: vi.fn(async () => ({ userId: 'actor' })) }))
vi.mock('@/lib/contracts/adminMutations', () => ({ archiveContractProduct: vi.fn(), deleteContractProduct: vi.fn() }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: vi.fn() }))
vi.mock('@/lib/customer-contracts/db', () => ({
  getContractOfferById: vi.fn(async (id: string, company: string) =>
    port.offer && port.offer.id === id && port.offer.company_id === company ? port.offer : null),
}))
vi.mock('@/lib/errors/safeActionErrors', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/errors/safeActionErrors')>()
  return { ...original, toSafeContractErrorPersisted: async (error: unknown, context: Parameters<typeof original.toSafeContractError>[1]) => original.toSafeContractError(error, context) }
})

import { saveContractOfferAction } from '@/app/admin/contracts/actions'
import ContractOfferAdminForm from '@/components/admin/contracts/ContractOfferAdminForm'
import { publishContractChannel } from '@/lib/contracts/channelPublication'
import { offerNoticeDays, offerNoticeText } from '@/lib/contracts/offerNotice'
import { toSafeContractError } from '@/lib/errors/safeActionErrors'
import type { ContractOfferRow } from '@/lib/customer-contracts/types'

function form(fields: Record<string, string>, optionMonths: number): FormData {
  const data = new FormData()
  const values: Record<string, string> = {
    company_id: COMPANY, name: 'Syntetiskt rörligt', contract_type: 'variable_monthly', customer_type: 'both',
    price_areas: 'SE3', invoice_fee_sek: '0', vat_rate: '25', spot_markup_ore_per_kwh: '5',
    price_options_json: JSON.stringify([{
      price_option_reference: 'test_price_option', option_code: 'test_option', customer_name: 'Standardpris', customer_type: 'both',
      default: true, selection_required: false, internal_description: null, contract_type: 'variable_monthly', binding_months: 0,
      notice_months: optionMonths, auto_renew_enabled: false, renewal_term_months: null, valid_from: null, valid_to: null,
      earliest_start_date: null, latest_start_date: null, status: 'active', sort_order: 0, version_number: 1, area_prices: [], metadata: {},
    }]),
    commercial_components_json: '[]', invoice_delivery_methods_json: '["email"]', ...fields,
  }
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}
const save = (data: FormData) => saveContractOfferAction({ status: 'idle', message: null }, data)

function offerRow(overrides: Partial<ContractOfferRow>): ContractOfferRow {
  return { id: OFFER, company_id: COMPANY, assignment_id: 'assignment', name: 'Syntetiskt', status: 'draft', lifecycle_status: 'draft',
    contract_type: 'variable_monthly', customer_type: 'both', default_binding_months: 0, default_notice_months: 1,
    commercial_snapshot: {}, ...overrides } as ContractOfferRow
}
const renderForm = (offer: ContractOfferRow) =>
  renderToStaticMarkup(createElement(ContractOfferAdminForm, { companyId: COMPANY, offer, portfolios: [] }))
const input = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0]

beforeEach(() => {
  port.rpc.mockReset().mockResolvedValue({ data: null, error: { message: 'stop after capture' } })
  port.offer = null
})

describe('saving an offer', () => {
  it('stores days in the price snapshot and no months anywhere', async () => {
    await save(form({ default_notice_days: '30' }, 0))
    expect(port.rpc).toHaveBeenCalledTimes(1)
    const [command, args] = port.rpc.mock.calls[0]
    expect(command).toBe('gridex_upsert_internal_contract_offer_v3')
    expect(args.p_company_id).toBe(COMPANY)
    expect(args.p_pricing_snapshot.notice_days).toBe(30)
    expect(args.p_pricing_snapshot.notice_months).toBeNull()
    expect(args.p_payload.default_notice_months).toBeNull()
    expect(args.p_pricing_snapshot.price_options[0].notice_months).toBe(0)
  })

  it('leaves an offer in months exactly as before, without the new key', async () => {
    await save(form({ default_notice_months: '1' }, 1))
    const [, args] = port.rpc.mock.calls[0]
    expect(args.p_payload.default_notice_months).toBe(1)
    expect(args.p_pricing_snapshot.notice_months).toBe(1)
    expect('notice_days' in args.p_pricing_snapshot).toBe(false)
  })

  it.each([
    ['both units', { default_notice_days: '30', default_notice_months: '1' }, 0, /dagar eller i månader, inte båda/],
    ['an option with months', { default_notice_days: '30' }, 1, /egen uppsägningstid i månader måste vara 0/],
    ['a negative number', { default_notice_days: '-1' }, 0, /mellan 0 och 3650/],
    ['too many days', { default_notice_days: '3651' }, 0, /mellan 0 och 3650/],
    ['a fraction', { default_notice_days: '14.5' }, 0, /heltal/],
  ] as Array<[string, Record<string, string>, number, RegExp]>)('refuses %s with a readable message and saves nothing', async (_label, fields, months, message) => {
    const state = await save(form(fields, months))
    expect(state.status).toBe('error')
    expect(state.message).toMatch(message)
    expect(port.rpc).not.toHaveBeenCalled()
  })
})

describe('the offer form', () => {
  it('opens a stored offer in days with its days and posts no months', () => {
    const html = renderForm(offerRow({ default_notice_months: null, commercial_snapshot: { notice_days: 45 } }))
    expect(input(html, 'default_notice_days')).toContain('value="45"')
    expect(input(html, 'default_notice_months')).toBeUndefined()
    const options = input(html, 'price_options_json')!.match(/value="([^"]*)"/)![1].replaceAll('&quot;', '"')
    expect(JSON.parse(options)[0].notice_months).toBe(0)
    expect(html).toContain('45 dagar uppsägning')
  })

  it('opens an offer in months as before', () => {
    const html = renderForm(offerRow({ default_notice_months: 3 }))
    expect(input(html, 'default_notice_months')).toContain('value="3"')
    expect(input(html, 'default_notice_days')).toBeUndefined()
    expect(html).toContain('3 mån uppsägning')
  })
})

describe('showing and publishing an offer', () => {
  it('writes the period in the unit the offer states', () => {
    expect(offerNoticeText(offerRow({ default_notice_months: null, commercial_snapshot: { notice_days: 30 } }))).toBe('30 dagar')
    expect(offerNoticeText(offerRow({ default_notice_months: 1 }))).toBe('1 mån')
    expect(offerNoticeText(offerRow({ default_notice_months: null }))).toBeNull()
    expect(offerNoticeDays(offerRow({ commercial_snapshot: { notice_days: '30' } }))).toBeNull()
  })

  it.each(['website', 'api'] as const)('refuses the %s channel for an offer in days', async channel => {
    port.offer = offerRow({ default_notice_months: null, commercial_snapshot: { notice_days: 30 } }) as unknown as Record<string, unknown>
    await expect(publishContractChannel({ companyId: COMPANY, offerId: OFFER, channel, actorUserId: 'actor' })
      .catch(error => toSafeContractError(error, { action: 'publish' }))).resolves.toMatch(/uppsägningstid i dagar.*kan bara säljas internt/)
    expect(port.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['internal', { notice_days: 30 }],
    ['website', {}],
  ] as const)('still sends the %s publication to the database', async (channel, snapshot) => {
    port.offer = offerRow({ commercial_snapshot: { ...snapshot } }) as unknown as Record<string, unknown>
    await expect(publishContractChannel({ companyId: COMPANY, offerId: OFFER, channel, actorUserId: 'actor' })).rejects.toEqual({ message: 'stop after capture' })
    expect(port.rpc).toHaveBeenCalledWith('gridex_publish_contract_channel', expect.objectContaining({ p_company_id: COMPANY, p_channel: channel }))
  })
})
