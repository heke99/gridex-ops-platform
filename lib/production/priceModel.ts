import { z } from 'zod'

/** PB.06: how the customer is paid for production. Every value is the company's own decision:
 * an empty field is an error and never becomes a standard amount. */
const decimal = z.string().trim().transform(value => value.replace(',', '.')).pipe(z.string().regex(/^-?\d{1,7}(\.\d{1,6})?$/))
/** 0 öre är ett giltigt fast pris. Ett tomt eller negativt pris är det inte. */
const nonNegative = decimal.refine(value => Number(value) >= 0)
const base = {
  name: z.string().trim().min(2).max(120),
  /** Öre per kWh. A surcharge is positive and a deduction negative. */
  adjustmentOrePerKwh: decimal,
  monthlyFeeSekExVat: nonNegative,
  monthlyFeePartialMonth: z.enum(['full', 'per_day']).optional(),
  negativePrice: z.enum(['floor_zero', 'pay_negative', 'pay_negative_spot_only']),
  /** Who approved that the customer pays when the price is negative. */
  accountingApproval: z.string().trim().min(2).max(200).optional(),
  sharedUnusedCompensated: z.boolean().default(false),
}
export const productionPriceModelSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.literal('fixed'), fixedOrePerKwh: nonNegative }),
  z.strictObject({ ...base, kind: z.literal('quarter_hour') }),
]).superRefine((model, context) => {
  if (Number(model.monthlyFeeSekExVat) > 0 && !model.monthlyFeePartialMonth) context.addIssue({ code: 'custom', path: ['monthlyFeePartialMonth'], message: 'required' })
  if (model.negativePrice === 'pay_negative_spot_only') {
    if (model.kind !== 'quarter_hour') context.addIssue({ code: 'custom', path: ['kind'], message: 'quarter_hour_required' })
    if (Number(model.adjustmentOrePerKwh) !== -2) context.addIssue({ code: 'custom', path: ['adjustmentOrePerKwh'], message: 'deduction_required' })
    if (Number(model.monthlyFeeSekExVat) !== 0) context.addIssue({ code: 'custom', path: ['monthlyFeeSekExVat'], message: 'zero_required' })
  }
  if (model.negativePrice !== 'floor_zero' && !model.accountingApproval) context.addIssue({ code: 'custom', path: ['accountingApproval'], message: 'required' })
})
export type ProductionPriceModel = z.output<typeof productionPriceModelSchema>

const FIELDS: Record<string, string> = {
  kind: 'typ av pris', name: 'namn', fixedOrePerKwh: 'fast pris', adjustmentOrePerKwh: 'påslag eller avdrag', monthlyFeeSekExVat: 'månadsavgift',
  monthlyFeePartialMonth: 'månadsavgift för del av månad', negativePrice: 'vad som gäller vid negativt pris', accountingApproval: 'vem på ekonomi som godkänt negativt pris',
}
/** Reads the price model part of a form. Returns null when the whole part is empty. */
export function priceModelFromForm(form: FormData): { model: ProductionPriceModel | null; missing: string[] } {
  const text = (key: string) => String(form.get(`price_${key}`) ?? '').trim()
  if (!text('kind')) return { model: null, missing: ['name', 'fixed', 'adjustment', 'monthly_fee', 'approval'].some(text) ? [FIELDS.kind] : [] }
  // Påslag och avdrag är två val, så att ingen behöver tänka på minustecken.
  const direction = text('adjustment_direction'), amount = text('adjustment')
  const adjustment = !direction ? amount : direction === 'none' ? '0'
    : /^\d/.test(amount) && (direction === 'surcharge' || direction === 'deduction') ? (direction === 'deduction' && Number(amount.replace(',', '.')) > 0 ? '-' : '') + amount : ''
  const parsed = productionPriceModelSchema.safeParse({
    kind: text('kind'), ...(text('kind') === 'fixed' ? { fixedOrePerKwh: text('fixed') } : {}), name: text('name'), adjustmentOrePerKwh: adjustment,
    monthlyFeeSekExVat: text('monthly_fee'), negativePrice: text('negative') || undefined, sharedUnusedCompensated: text('shared') === 'yes',
    ...(text('partial_month') ? { monthlyFeePartialMonth: text('partial_month') } : {}), ...(text('approval') ? { accountingApproval: text('approval') } : {}),
  })
  if (parsed.success && parsed.data.negativePrice === 'pay_negative_spot_only' && form.get('kind') !== 'receipt_terms') {
    return { model: null, missing: [FIELDS.negativePrice] }
  }
  return parsed.success ? { model: parsed.data, missing: [] }
    : { model: null, missing: [...new Set(parsed.error.issues.map(issue => FIELDS[String(issue.path[0])] ?? 'okänt fält'))] }
}
