import type { PriceComponent } from '@/lib/pricing/types'

/**
 * Ellagen 9 kap. 12 § / elmarknadslagen 12 kap. 8 §. A fee for early termination may only be charged
 * when a time-limited contract with electricity wholly or partly at a fixed price is terminated early.
 * It must be reasonable and never exceed the direct economic loss the early termination causes.
 *
 * The law protects consumers and small companies. OPS does not record whether a company is small, so
 * the rule applies to every customer. The stored amount is therefore a cap, never a price.
 */
export const BREAK_FEE_LABEL = 'Brytavgift, högsta belopp (kr)'
export const BREAK_FEE_HELP =
  'Högsta belopp vid förtida uppsägning av ett tidsbestämt avtal med fast pris. Kunden betalar aldrig mer än er direkta ekonomiska förlust.'
export const BREAK_FEE_NOT_ALLOWED =
  'Brytavgift får bara finnas i avtal där elen helt eller delvis har fast pris (9 kap. 12 § ellagen). Ta bort beloppet.'
const BREAK_FEE_NEEDS_TERM =
  'Brytavgift får bara finnas i tidsbestämda avtal (9 kap. 12 § ellagen). Ange bindningstid eller ta bort beloppet.'

type Numeric = number | string | null | undefined
const positive = (value: Numeric) => Number(value ?? 0) > 0

/** True when some or all of the electricity is sold at a fixed price. `fixedPercent` is the fixed share of a mixed contract. */
export function hasFixedPriceShare(contractType: string | null | undefined, fixedPercent?: Numeric): boolean {
  return contractType === 'fixed' || (contractType === 'mixed' && positive(fixedPercent))
}

/** A Swedish refusal when the contract may not have the amount, else null. No amount, or 0, is always allowed. */
export function breakFeeProblem(input: {
  breakFeeSek: Numeric
  contractType: string | null | undefined
  fixedPercent?: Numeric
  bindingMonths?: Numeric
  endsAt?: string | null
}): string | null {
  if (!positive(input.breakFeeSek)) return null
  if (!hasFixedPriceShare(input.contractType, input.fixedPercent)) return BREAK_FEE_NOT_ALLOWED
  return positive(input.bindingMonths) || input.endsAt ? null : BREAK_FEE_NEEDS_TERM
}

/** What a customer or staff member reads about the fee of a contract. */
export function breakFeeText(input: { breakFeeSek: Numeric; contractType: string | null | undefined; fixedPercent?: Numeric }): string {
  // A mixed contract whose fixed share is not known is described with the cap, not as fee-free.
  const none = !positive(input.breakFeeSek)
    || !(hasFixedPriceShare(input.contractType, input.fixedPercent) || (input.contractType === 'mixed' && input.fixedPercent == null))
  if (none) return 'Ingen'
  const amount = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 2 }).format(Number(input.breakFeeSek))
  return `Högst ${amount} kr vid förtida uppsägning, aldrig mer än vår direkta ekonomiska förlust`
}

/**
 * The fee as it may be invoiced: the smaller of the cap and the documented direct loss, and only for a
 * time-limited contract with a fixed price share. Null means that nothing may be charged.
 */
export function billableBreakFee(component: PriceComponent, input: { fixedPriceShare: boolean; timeLimited: boolean; directLossSek: number | null }): PriceComponent | null {
  if (!input.fixedPriceShare || !input.timeLimited || input.directLossSek === null || !(input.directLossSek > 0)) return null
  const cap = Number(component.amount)
  if (!(cap > 0)) return null
  return cap <= input.directLossSek ? component : { ...component, amount: input.directLossSek }
}
