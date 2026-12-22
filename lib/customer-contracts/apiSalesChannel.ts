// How a contract from the website or the partner API was sold (N37, lag 2005:59 2 kap. 2, 2 a, 3 a
// and 5 §§). The same rules as when staff register it (./salesChannel.ts); the database checks them
// again (20261224930000 and 20261224991000). The caller states the channel; it is never assumed.
import { customerWithdrawalRight } from '@/lib/customer-legal/portalWithdrawal'
import { supabaseService } from '@/lib/supabase/service'
import { API_ORDER_SOURCES, OFFER_SENT_METHODS, type ApiOrderSource, type OfferSentMethod, type SalesChannelCustomerKind, type SigningSalesChannel } from './salesChannel'

/** What the caller states about the sale; the evidence fields are null when not stated. */
export type ApiSalesStatement = {
  order_source: ApiOrderSource
  call_at: string | null
  offer_sent_at: string | null
  offer_sent_method: OfferSentMethod | null
  invalidity_notice_confirmed: boolean
  information_form: 'paper' | 'digital_consent' | null
}

/** The customer orders on the company's own website. */
export const WEBSITE_ORDER: ApiSalesStatement = {
  order_source: 'web', call_at: null, offer_sent_at: null, offer_sent_method: null, invalidity_notice_confirmed: false, information_form: null,
}

export class ApiSalesChannelError extends Error {
  constructor(message: string, readonly code: string, readonly field: string) {
    super(message)
    this.name = 'ApiSalesChannelError'
  }
}

const FIELDS = ['channel', 'call_at', 'offer_sent_at', 'offer_sent_method', 'invalidity_notice_confirmed', 'information_form']
const refuse = (message: string, code: string, field?: string): never => {
  throw new ApiSalesChannelError(message, code, field ? `sales_channel.${field}` : 'sales_channel')
}

/** ISO 8601 with time zone, not in the future. */
function instant(value: unknown, field: string, now: Date): string | null {
  if (value === undefined || value === null) return null
  const parsed = typeof value === 'string' && /T.+(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim()) ? Date.parse(value.trim()) : NaN
  if (!Number.isFinite(parsed)) return refuse(`sales_channel.${field} must be an ISO 8601 timestamp with time zone.`, 'sales_channel_time_invalid', field)
  if (parsed > now.getTime()) return refuse(`sales_channel.${field} cannot be in the future.`, 'sales_channel_time_in_future', field)
  return new Date(parsed).toISOString()
}

/** The same rule as the database: an unknown customer type is protected as a consumer. */
export function apiSalesCustomerKind(customer: { customer_type: string | null; org_number: string | null }): SalesChannelCustomerKind {
  return customerWithdrawalRight(customer)
    ?? (customer.customer_type === 'business' || customer.customer_type === 'association' ? 'business' : 'consumer')
}

/** Reads sales_channel of a partner request; throws ApiSalesChannelError when it is missing or wrong. */
export function parseApiSalesChannel(value: unknown, customerKind: SalesChannelCustomerKind, now: Date = new Date()): ApiSalesStatement {
  const channels = Object.keys(API_ORDER_SOURCES).join(', ')
  if (value === undefined || value === null) {
    return refuse(`sales_channel is required: state how the contract was sold in sales_channel.channel (${channels}).`, 'sales_channel_required')
  }
  if (typeof value !== 'object' || Array.isArray(value)) return refuse('sales_channel must be an object.', 'sales_channel_invalid')
  const input = value as Record<string, unknown>
  const unknown = Object.keys(input).find((key) => !FIELDS.includes(key))
  if (unknown) return refuse(`Unsupported field: sales_channel.${unknown}`, 'unsupported_field', unknown)
  const source = input.channel
  if (typeof source !== 'string' || !Object.hasOwn(API_ORDER_SOURCES, source)) {
    return refuse(`sales_channel.channel must be one of ${channels}.`, 'sales_channel_required', 'channel')
  }
  const method = input.offer_sent_method ?? null
  if (method !== null && !(OFFER_SENT_METHODS as readonly unknown[]).includes(method)) {
    return refuse(`sales_channel.offer_sent_method must be one of ${OFFER_SENT_METHODS.join(', ')}.`, 'sales_channel_invalid', 'offer_sent_method')
  }
  const form = input.information_form ?? null
  if (form !== null && form !== 'paper' && form !== 'digital_consent') {
    return refuse('sales_channel.information_form must be paper or digital_consent.', 'sales_channel_invalid', 'information_form')
  }
  const notice = input.invalidity_notice_confirmed ?? false
  if (typeof notice !== 'boolean') return refuse('sales_channel.invalidity_notice_confirmed must be boolean.', 'sales_channel_invalid', 'invalidity_notice_confirmed')

  const phone = source === 'telephone_company_initiative'
  // Evidence for another channel than the stated one is a contradiction, never dropped in silence.
  const foreign = FIELDS.slice(1).find((key) => input[key] !== undefined && input[key] !== null
    && !(key === 'information_form' ? source === 'off_premises' : phone))
  if (foreign) return refuse(`sales_channel.${foreign} does not belong to the channel ${source}.`, 'sales_channel_invalid', foreign)
  const statement: ApiSalesStatement = {
    order_source: source as ApiOrderSource,
    call_at: instant(input.call_at, 'call_at', now), offer_sent_at: instant(input.offer_sent_at, 'offer_sent_at', now),
    offer_sent_method: method as OfferSentMethod | null, invalidity_notice_confirmed: notice, information_form: form,
  }
  if (phone && customerKind === 'consumer' && !statement.call_at) {
    return refuse('sales_channel.call_at is required when the company or its partner called the consumer.', 'sales_channel_call_time_required', 'call_at')
  }
  if (statement.call_at && statement.offer_sent_at && statement.offer_sent_at < statement.call_at) {
    return refuse('sales_channel.offer_sent_at cannot be before the call.', 'sales_channel_offer_before_call', 'offer_sent_at')
  }
  return statement
}

export type ApiSalesEvidenceGap = 'sales_channel_offer_required' | 'sales_channel_invalidity_notice_required'
  | 'sales_channel_signed_before_offer' | 'sales_channel_information_form_required'

/**
 * Why an acceptance outside the signing link does not bind a consumer; null when it does. The
 * customer then signs on the link, which is the written offer (3 a §) and asks for the consent to a
 * digital form (5 §).
 */
export function apiSalesEvidenceGap(sale: ApiSalesStatement, customerKind: SalesChannelCustomerKind, acceptedAt: string): ApiSalesEvidenceGap | null {
  if (customerKind !== 'consumer') return null
  if (sale.order_source === 'telephone_company_initiative') {
    if (!sale.offer_sent_at || !sale.offer_sent_method) return 'sales_channel_offer_required'
    if (!sale.invalidity_notice_confirmed) return 'sales_channel_invalidity_notice_required'
    if (Date.parse(acceptedAt) < Date.parse(sale.offer_sent_at)) return 'sales_channel_signed_before_offer'
  }
  if (sale.order_source === 'off_premises' && !sale.information_form) return 'sales_channel_information_form_required'
  return null
}

export type ApiSalesRegistration = { method: 'signing_link' | 'api_agreement'; registration: Record<string, unknown> }

/** The customer signs on the ordinary signing link. */
export const signingLinkSale = (sale: ApiSalesStatement): ApiSalesRegistration =>
  ({ method: 'signing_link', registration: { order_source: sale.order_source, call_at: sale.call_at } })

/** The customer accepted at the website or partner, after the pre-contract information with the withdrawal form was shown. */
export const acceptedSale = (sale: ApiSalesStatement, acceptedAt: string): ApiSalesRegistration => {
  const signedAt = new Date(acceptedAt).toISOString()
  return { method: 'api_agreement', registration: { ...sale, withdrawal_information_confirmed: true,
    customer_signed_at: signedAt } }
}

/** Stores how the contract was sold (append-only and audited). The same facts again change nothing. */
export async function registerApiContractSale(input: {
  companyId: string; customerId: string; contractId: string; apiClientId: string; sale: ApiSalesRegistration
}): Promise<{ customerKind: SalesChannelCustomerKind }> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }>
  const { data, error } = await rpc('gridex_register_api_contract_sales_channel_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId,
    p_api_client_id: input.apiClientId, p_method: input.sale.method, p_registration: input.sale.registration,
  })
  if (error) throw new Error(`sales_channel_registration_failed:${error.message ?? 'unknown'}`)
  return { customerKind: (data as { customer_kind: SalesChannelCustomerKind }).customer_kind }
}

/** What the mail with the signing link has to tell the customer. */
export const signingSalesChannel = (sale: ApiSalesStatement, customerKind: SalesChannelCustomerKind): SigningSalesChannel =>
  ({ sales_channel: API_ORDER_SOURCES[sale.order_source], customer_kind: customerKind, call_at: sale.call_at })
