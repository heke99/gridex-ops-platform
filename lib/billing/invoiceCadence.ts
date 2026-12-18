import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { strictIsoDate } from '@/lib/time/stockholm'

export type EvidenceScope = {
  role: string, issuer: string, company: string, customer: string, contract: string, point: string, environment: 'test' | 'production'
}
type Proof = { scope: EvidenceScope, source: string }
export type FrequencyBasis = Proof & {
  assessedOn: string, remote: boolean, consumer: boolean, ek: boolean,
  monthlyOffered: boolean, monthlyChosen: boolean, requested: boolean, electronicInvoice: boolean,
  invoiceWindow: string, usageWindow: string, internet: boolean, maximumFrequencyVerified: boolean
}
type Occurrence = Proof & { on: string } & (
  | { kind: 'issued' }
  | { kind: 'actual_usage', free: boolean }
)
const keys = ['role', 'issuer', 'company', 'customer', 'contract', 'point', 'environment'] as const
const present = (v: unknown) => typeof v === 'string' && v.trim().length > 0
function matches(scope: EvidenceScope, proof: Proof) {
  return scope?.role === 'DDQ' && present(proof?.source) && ['test', 'production'].includes(scope.environment)
    && keys.every(key => present(scope[key]) && scope[key] === proof.scope?.[key])
}
function valid(value: unknown): value is string {
  try { return strictIsoDate(value) === value } catch { return false }
}
const edition = (on: string) => on < '2027-01-01' ? 'FL' : 'FJAN'

// A06–08, A15. One explicit period per duty, supplied by a verified contract
// review. No initial due date inferred from creation, billing run or export.
// "observed" describes one qualifying event, never overall compliance.
export function reviewFrequency(scope: EvidenceScope, on: string, b: FrequencyBasis, events: readonly Occurrence[]) {
  if (!matches(scope, b) || !valid(on) || b.assessedOn !== on
    || ![b.remote, b.consumer, b.ek, b.monthlyOffered, b.monthlyChosen, b.requested,
      b.electronicInvoice, b.internet, b.maximumFrequencyVerified].every(value => typeof value === 'boolean')
    || (b.ek && !b.consumer)
    || ![b.invoiceWindow, b.usageWindow].every(start => valid(start) && start >= '2026-01-01' && start <= on)) return null

  function period(kind: Occurrence['kind'], start: string, months: number) {
    const untilExclusive = addMonthsIso(start, months)
    if (!valid(untilExclusive)) return { months, status: 'investigate' as const }
    const observed = events.filter(event => matches(scope, event) && valid(event.on)
      && event.on >= start && event.on < untilExclusive && event.on <= on
      && event.kind === kind && (event.kind === 'issued' || event.free === true))
      .sort((a, b) => a.on.localeCompare(b.on))[0]
    const onlineReview = kind === 'actual_usage' && b.remote && b.internet && !b.maximumFrequencyVerified
    return {
      months, start, untilExclusive, edition: observed ? edition(observed.on) : null,
      observedOn: observed?.on ?? null, onlineReview,
      status: observed ? (onlineReview ? 'investigate' : 'observed') : on < untilExclusive ? 'open' : 'missing',
    }
  }
  const minimumFrequencyMonths = b.ek || b.remote ? 3 : 12
  const billingMonths = b.monthlyChosen ? 1 : minimumFrequencyMonths
  const informationMonths = b.remote ? 1 : b.requested || b.electronicInvoice ? 3 : 6
  return {
    minimumFrequencyMonths,
    invoice: period('issued', b.invoiceWindow, billingMonths),
    usage: period('actual_usage', b.usageWindow, informationMonths),
    monthlyOfferMissing: b.ek && !b.monthlyOffered,
  }
}

const E54_EFFECTIVE = '2026-02-01'

// A10 concerns the first invoice AFTER July 1 and subsequent invoices.
// Without the actual date, a two-year-old disclosure cannot be qualified.
export function disclosureYearMatches(year: number | null, invoiceYear: number, invoiceOn?: string) {
  if (!Number.isInteger(invoiceYear) || invoiceYear < 2026 || invoiceYear > 9999) return false
  if (invoiceYear === 2026 && invoiceOn === undefined) return false
  if (invoiceOn !== undefined && (!valid(invoiceOn) || invoiceOn < E54_EFFECTIVE || !invoiceOn.startsWith(invoiceYear + '-'))) return false
  return year === invoiceYear - 1
    || (year === invoiceYear - 2 && invoiceOn !== undefined && invoiceOn <= invoiceYear + '-07-01')
}

type AnnualProof = Proof & {
  year: number, usesGuarantee: boolean, cancelledInSwedenOn: string | null, publishedOn: string | null,
}
type OriginProof = AnnualProof & {
  invoiceOn: string, disclosedYear: number | null, disclosure: 'details' | 'reference' | null
}

// A09/A10. Never use the system clock or infer cancellation from publication.
export function reviewAnnualOrigin(scope: EvidenceScope, asOf: string, proof: AnnualProof) {
  if (!matches(scope, proof) || !Number.isInteger(proof.year) || proof.year < 2025 || proof.year > 9998
    || typeof proof.usesGuarantee !== 'boolean' || !valid(asOf) || asOf < E54_EFFECTIVE || asOf < proof.year + '-01-01') return null
  const cancellationBy = (proof.year + 1) + '-03-31'
  const publicationBy = (proof.year + 1) + '-07-01'
  // An annual disclosure cannot be verified before the year is complete.
  // Dates outside the evidence period require review, not an external rejection.
  const compare = (day: string | null, earliest: number, limit: string) =>
    !valid(day) || day < E54_EFFECTIVE || day < earliest + '-01-01' || day > asOf
      ? 'investigate' : day <= limit ? 'observed' : 'late'
  return {
    cancellationBy, publicationBy,
    cancellation: proof.usesGuarantee ? compare(proof.cancelledInSwedenOn, proof.year, cancellationBy) : 'not_applicable',
    publication: compare(proof.publishedOn, proof.year + 1, publicationBy),
  }
}

export function reviewOrigin(scope: EvidenceScope, proof: OriginProof) {
  const annual = reviewAnnualOrigin(scope, proof?.invoiceOn, proof)
  if (!annual) return null
  const invoiceYear = Number(proof.invoiceOn.slice(0, 4))
  if (!disclosureYearMatches(proof.year, invoiceYear, proof.invoiceOn)) return null
  // A later publication deadline does not suspend an existing disclosure duty.
  const disclosed = disclosureYearMatches(proof.disclosedYear, invoiceYear, proof.invoiceOn)
    && (proof.disclosure === 'details' || proof.disclosure === 'reference')
  return {
    ...annual,
    invoice: disclosed ? 'observed' : 'investigate',
  }
}
