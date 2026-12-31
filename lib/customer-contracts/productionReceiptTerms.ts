import { z } from 'zod'

const word = z.string().refine(value => Boolean(value.trim()))
const version = z.literal('payment_obligation_v1')
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const receipt = z.strictObject({
  id: z.string().uuid(), sequence_number: z.string().regex(/^[1-9]\d*$/),
  sha256: digest, valid_from: word, created_at: word, terms_text: word,
  examples: word.optional(), optional_payment: word.optional(),
  price_model: z.strictObject({
    kind: z.enum(['quarter_hour', 'fixed']), negativePrice: z.enum(['floor_zero', 'pay_negative_spot_only']),
    adjustmentOrePerKwh: word, monthlyFeeSekExVat: word, fixedOrePerKwh: word.optional(),
    monthlyFeePartialMonth: z.enum(['per_day', 'full']).optional(), sharedUnusedCompensated: z.boolean().optional(),
  }),
}).refine(value => value.price_model.negativePrice === 'pay_negative_spot_only'
  ? Boolean(value.examples && value.optional_payment) : value.optional_payment === undefined)

export const orderTerms = z.strictObject({
  payment_obligation: z.strictObject({ version, text: word, button: word }),
  production_receipt_terms: receipt.optional(),
})

export type OrderTerms = z.infer<typeof orderTerms>

const answer = z.strictObject({
  payment_obligation: z.strictObject({ version, accepted: z.literal(true) }),
  production_receipt_terms: z.strictObject({ id: z.string().uuid(), sha256: digest, accepted: z.boolean() }).optional(),
})

export function confirmOrder(terms: OrderTerms, input: unknown) {
  const submitted = answer.safeParse(input)
  if (!submitted.success) return null
  const offered = terms.production_receipt_terms
  const chosen = submitted.data.production_receipt_terms
  if (offered?.id !== chosen?.id || offered?.sha256 !== chosen?.sha256 ||
      (chosen?.accepted && !offered?.optional_payment)) return null
  return submitted.data
}

// The public site only receives the content digest. Internal ids stay
// server-side, including when a customer submits a stale offer.
export function publicWebsiteTerms(terms: OrderTerms) {
  const { payment_obligation, production_receipt_terms } = terms
  if (!production_receipt_terms) return { payment_obligation }
  const { id, ...published } = production_receipt_terms
  void id
  return { payment_obligation, production_receipt_terms: published }
}

export const websiteOrderAnswer = z.strictObject({
  payment_obligation: answer.shape.payment_obligation,
  production_receipt_terms: z.strictObject({ sha256: digest, accepted: z.boolean() }).optional(),
})

export function confirmWebsiteOrder(terms: OrderTerms, input: unknown) {
  const submitted = websiteOrderAnswer.safeParse(input)
  if (!submitted.success) return null
  const offered = terms.production_receipt_terms
  const chosen = submitted.data.production_receipt_terms
  if (offered?.sha256 !== chosen?.sha256) return null
  return confirmOrder(terms, {
    payment_obligation: submitted.data.payment_obligation,
    ...(chosen && offered ? { production_receipt_terms: { ...chosen, id: offered.id } } : {}),
  })
}

export async function websiteOrderTerms(companyId: string, offerId: string) {
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error, status } = await supabaseService.rpc('gridex_website_order_terms_v1', {
    p_company_id: companyId, p_offer_id: offerId,
  })
  if (error || (status != null && (status < 200 || status >= 300))) throw new Error('order_terms_unavailable')
  return orderTerms.parse(data)
}
