// N37: the staff form rules, the customer texts of lag 2005:59 2 kap. 3 a and 5 §§, and the fields.
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  SalesChannelError, parseSalesChannelForm, salesChannelErrorFrom, salesChannelFormFrom, telephoneSalesNotice, withTelephoneSalesNotice,
  type SalesChannelValues, type SigningSalesChannel,
} from '@/lib/customer-contracts/salesChannel'
import SalesChannelFields from '@/components/admin/customers/SalesChannelFields'
import SigningSalesChannel_ from '@/app/sign/contract/[token]/SigningSalesChannel'

vi.mock('server-only', () => ({}))

const now = new Date('2026-12-22T12:00:00Z')
const PHONE: SalesChannelValues = { sales_channel: 'telephone_company_initiative', sales_call_at: '2026-12-01T10:00', sales_offer_sent_at: '2026-12-01T11:00',
  sales_offer_sent_method: 'letter', sales_invalidity_notice: 'yes', sales_withdrawal_information: 'yes' }
function parse(values: SalesChannelValues, input: Partial<Parameters<typeof parseSalesChannelForm>[1]> = {}) {
  try {
    return parseSalesChannelForm(salesChannelFormFrom(values), { method: 'uploaded_agreement', customerKind: 'consumer', signedOn: '2026-12-02', now, ...input })
  } catch (error) {
    if (error instanceof SalesChannelError) return `${error.key}:${error.field}`
    throw error
  }
}

describe('the staff form', () => {
  it('reads the times as Swedish time', () => {
    expect(parse(PHONE)).toMatchObject({ call_at: '2026-12-01T09:00:00.000Z', offer_sent_at: '2026-12-01T10:00:00.000Z', offer_sent_method: 'letter', customer_signed_on: '2026-12-02' })
  })
  it.each([
    [{}, 'required:sales_channel'],
    [{ ...PHONE, sales_call_at: '' }, 'call_time_required:sales_call_at'],
    [{ ...PHONE, sales_offer_sent_at: '' }, 'offer_required:sales_offer_sent_at'],
    [{ ...PHONE, sales_offer_sent_method: '' }, 'offer_required:sales_offer_sent_method'],
    [{ ...PHONE, sales_offer_sent_method: 'sms' }, 'offer_form_not_durable:sales_offer_sent_method'],
    [{ ...PHONE, sales_invalidity_notice: '' }, 'invalidity_notice_required:sales_invalidity_notice'],
    [{ ...PHONE, sales_offer_sent_at: '2026-12-01T09:59' }, 'offer_before_call:sales_offer_sent_at'],
    [{ ...PHONE, sales_offer_sent_at: '2026-12-03T09:00' }, 'signed_before_offer:sales_offer_sent_at'],
    [{ ...PHONE, sales_offer_sent_at: '2026-12-02T09:00' }, 'signed_time_required:sales_signed_time'],
    [{ ...PHONE, sales_offer_sent_at: '2026-12-02T09:00', sales_signed_time: '08:59' }, 'signed_before_offer:sales_offer_sent_at'],
    [{ ...PHONE, sales_withdrawal_information: '' }, 'withdrawal_information_required:sales_withdrawal_information'],
    [{ ...PHONE, sales_call_at: '2026-12-23T10:00' }, 'time_in_future:sales_call_at'],
    [{ ...PHONE, sales_call_at: 'igår' }, 'time_invalid:sales_call_at'],
    [{ sales_channel: 'off_premises', sales_withdrawal_information: 'yes' }, 'information_form_required:sales_information_form'],
  ] as Array<[SalesChannelValues, string]>)('consumer upload %j -> %s', (values, expected) => {
    expect(parse(values)).toBe(expected)
  })
  it('a link needs the channel and, for a call to a consumer, the call time', () => {
    const link = { method: 'signing_link', signedOn: null } as const
    expect(parse({ sales_channel: 'telephone_company_initiative' }, link)).toBe('call_time_required:sales_call_at')
    expect(parse({ sales_channel: 'telephone_company_initiative' }, { ...link, customerKind: 'business' })).toMatchObject({ sales_channel: 'telephone_company_initiative' })
    expect(parse({ sales_channel: 'off_premises' }, link)).toMatchObject({ information_form: null })
  })
  it('a company needs only the channel; a sole trader also the withdrawal information', () => {
    expect(parse({ sales_channel: 'off_premises' }, { customerKind: 'business' })).toMatchObject({ sales_channel: 'off_premises' })
    expect(parse({ sales_channel: 'off_premises' }, { customerKind: 'sole_trader' })).toBe('withdrawal_information_required:sales_withdrawal_information')
  })
  it('maps database refusals to a staff text and leaves other errors alone', () => {
    expect(salesChannelErrorFrom({ message: 'sales_channel_signed_before_offer' })?.message).toContain('Avtalet är då ogiltigt')
    expect(salesChannelErrorFrom({ message: 'sales_channel_something_new' })?.key).toBe('failed')
    expect(salesChannelErrorFrom(new Error('duplicate key'))).toBeNull()
  })
})

const channel = (overrides: Partial<SigningSalesChannel>): SigningSalesChannel =>
  ({ sales_channel: 'telephone_company_initiative', customer_kind: 'consumer', call_at: '2026-12-01T09:00:00Z', ...overrides })

describe('what the customer reads', () => {
  it('the notice says when the contract is made, that it is otherwise void, and that nothing is owed', () => {
    const text = telephoneSalesNotice(channel({}))!.lines.join(' ')
    expect(text).toContain('1 december 2026')
    expect(text).toContain('först när du efter samtalet godkänner anbudet skriftligt')
    expect(text).toContain('ogiltigt')
    expect(text).toContain('inte skyldig att betala')
    expect(telephoneSalesNotice(channel({ customer_kind: 'business' }))).toBeNull()
    expect(telephoneSalesNotice(channel({ sales_channel: 'distance_customer_initiative' }))).toBeNull()
  })
  it('stands first in the invitation mail, in html and text, and no other mail changes', () => {
    const mail = { subject: 'Signera', html: '<html><body class="x"><p>Hej</p></body></html>', text: 'Hej' }
    const sent = withTelephoneSalesNotice(mail, channel({}))
    expect(sent.html.indexOf('ogiltigt')).toBeGreaterThan(sent.html.indexOf('<body class="x">'))
    expect(sent.html.indexOf('ogiltigt')).toBeLessThan(sent.html.indexOf('Hej'))
    expect(sent.text).toMatch(/ogiltigt[\s\S]*Hej$/)
    for (const body of [sent.html, sent.text]) expect(body).toContain('bifogade PDF-filerna')
    expect(withTelephoneSalesNotice(mail, channel({ sales_channel: 'off_premises' }))).toBe(mail)
    expect(withTelephoneSalesNotice(mail, null)).toBe(mail)
  })

  const page = (view: Parameters<typeof SigningSalesChannel_>[0]['view'], error?: string) =>
    renderToStaticMarkup(SigningSalesChannel_({ view, token: 't', error, children: createElement('button', null, 'Teckna') }) as ReactElement)
  it('the signing page shows the notice, or an unticked required consent box, before the button', () => {
    const phone = page({ status: 'ready', channel: channel({}) })
    expect(phone).toMatch(/sales_channel_notice_version[\s\S]*ogiltigt[\s\S]*Teckna/)
    expect(phone).not.toContain('digital_form_consent')
    const visit = page({ status: 'ready', channel: channel({ sales_channel: 'off_premises' }) }, 'digital_form_consent')
    expect(visit).toMatch(/<input type="checkbox" required=""[^>]*name="digital_form_consent"/)
    expect(visit).not.toContain('checked')
    expect(visit).toContain('Avtalet är inte signerat')
  })
  it('no signing button when the channel could not be read; nothing extra when nothing applies', () => {
    expect(page({ status: 'read_failed' })).not.toContain('Teckna<')
    expect(page({ status: 'none' })).toBe('<button>Teckna</button>')
    expect(page({ status: 'ready', channel: channel({ customer_kind: 'sole_trader' }) })).toBe('<button>Teckna</button>')
  })
})

describe('the staff fields', () => {
  const fields = (props: Partial<Parameters<typeof SalesChannelFields>[0]>) =>
    renderToStaticMarkup(createElement(SalesChannelFields, { mode: 'uploaded_agreement', customerKind: 'consumer', ...props }))
  it('asks for the channel without a preselected answer', () => {
    const html = fields({})
    expect(html.match(/name="sales_channel"/g)).toHaveLength(4)
    expect(html).not.toContain('checked')
  })
  it('asks for the evidence of the chosen channel and customer', () => {
    const phone = fields({ initial: { sales_channel: 'telephone_company_initiative' } })
    for (const name of ['sales_call_at', 'sales_offer_sent_at', 'sales_offer_sent_method', 'sales_invalidity_notice', 'sales_signed_time', 'sales_withdrawal_information']) expect(phone).toContain(`name="${name}"`)
    expect(fields({ initial: { sales_channel: 'off_premises' } })).toContain('name="sales_information_form"')
    expect(fields({ mode: 'signing_link', initial: { sales_channel: 'telephone_company_initiative' } })).not.toContain('sales_offer_sent_at')
    const business = fields({ customerKind: 'business', initial: { sales_channel: 'telephone_company_initiative' } })
    expect(business).not.toContain('sales_call_at')
    expect(business).not.toContain('sales_withdrawal_information')
  })
})
