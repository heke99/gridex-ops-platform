// R44.3 internal review of already qualified events. Results are not
// authorizations, dispatch instructions, registry writes or external errors.
import { evaluateRule } from '@/lib/ediel/rules/registry'
export { reviewE66Product } from '@/lib/ediel/utilts/e66OutboundProfile'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import { EIFS_2025_1_SOURCE, type RegulationAmendment } from '@/lib/ediel/rulebook/eifs20251'
import { boundDay, boundTime, present, type ReviewEvent, type ReviewScope } from './deadlineEvidence'
import { searchCaseGuide } from './r443CaseGuide'

type MoveIn = {
  scenario: 'ordinary' | 'existingAssignment' | 'balanceLoss'
  move: ReviewEvent
  networkContract: ReviewEvent | null
  supplyContract: ReviewEvent | null
  sent?: ReviewEvent
  notice: ReviewEvent | null
}

// J04 • BRZ and I 21–26. T02 concerns Z03LK. T04 withdrawal requires a separate Z03C review.
export function reviewMoveIn(scope: ReviewScope, input: MoveIn) {
  const held = { status:'held', message:null, date:null, canSend:false } as const
  try {
    const date = boundDay(scope,input.move)
    if (date < '2027-07-01' || input.scenario === 'balanceLoss' || input.scenario === 'existingAssignment') {
      return { ...held, status:'outside' } as const
    }
    if (input.scenario !== 'ordinary') return held
    const { networkContract, supplyContract, notice } = input
    for (const event of [networkContract,supplyContract,notice,input.sent]) if (event) boundTime(scope,event)
    const review = { ...held, status:'review', date } as const
    if (!networkContract || !supplyContract || networkContract.reference === supplyContract.reference) return review
    if (boundDay(scope,networkContract) > date || boundDay(scope,supplyContract) > date) return held
    const references = new Set([networkContract.reference,supplyContract.reference])
    for (const observation of [input.sent,notice]) {
      if (!observation) continue
      if (references.has(observation.reference)) return held
      references.add(observation.reference)
    }
    const expected = { ...review, message:'Z03LK' } as const
    const sent = input.sent
    if (!notice || !sent) return expected
    if (boundTime(scope,sent) > boundTime(scope,notice) || boundTime(scope,supplyContract) > boundTime(scope,sent)) return held
    if (boundDay(scope,notice) > date) return expected
    const check = evaluateRule('Z03LK-SANDFONSTER', { leveransstart:date, sanddag:boundDay(scope,sent) }, new Date(sent.at))
    return check.utfall.status === 'pass' ? { ...expected, status:'observed' } as const : expected
  } catch { return held }
}

// J12 • Ei. A calendar transition alone never proves continued applicability.
// The date and the edition come from the stored source. Caller: regulationSourceReview.ts.
export function reviewDelegation(scope: ReviewScope, input: {
  checked: ReviewEvent, regulation:string, transfer:string, applicable:boolean, amendment:RegulationAmendment
}) {
  try {
    if (boundDay(scope,input.checked) < EIFS_2025_1_SOURCE.transfer.effectiveFrom) return 'outside'
    return input.regulation === EIFS_2025_1_SOURCE.designation && present(input.transfer) && input.applicable === true
      && input.amendment === 'none' ? 'continue_review' : 'held'
  } catch { return 'held' }
}

// C07 • T 45, 52, 54. One case per certificate even during overlap.
// Record explicit metadata only, never copy a key or the whole source event.
export function renewalOrderWindow(expiresAt: string, reviewedAt: string) {
  const lastOrderDay = addCalendarDays(stockholmDatum(expiresAt), -14)
  const today = stockholmDatum(reviewedAt)
  return { lastOrderDay, overdue: today > lastOrderDay, dueToday: today === lastOrderDay }
}

type Renewal = {
  reviewedAt: string,
  issued: ReviewEvent, expiresAt:string, certificate:string, handler:string, edition:string,
  address:string, nextAddress:string, opened:ReviewEvent, ordered:ReviewEvent | null
}
export function reviewRenewal(scope:ReviewScope,input:Renewal) {
  const held = { status:'held' } as const
  try {
    const { issued,expiresAt,certificate,handler,edition,address,nextAddress,opened,ordered } = input
    if (![handler,edition,address,nextAddress,certificate,expiresAt].every(present) || certificate !== issued.reference) return held
    const issuedAt = boundTime(scope,issued)
    const openedAt = boundTime(scope,opened)
    const expires = boundTime(scope,{ ...issued, at:expiresAt })
    const reviewed = boundTime(scope,{ ...issued, at:input.reviewedAt })
    const orderedAt = ordered ? boundTime(scope,ordered) : null
    if (expires <= issuedAt || openedAt < issuedAt || reviewed < openedAt ||
        (orderedAt !== null && (orderedAt < openedAt || orderedAt > reviewed))) return held
    const { lastOrderDay, overdue } = renewalOrderWindow(expiresAt, input.reviewedAt)
    const orderedOn = ordered ? boundDay(scope,ordered) : null
    const openedOn = boundDay(scope,opened)
    const late = openedOn >= lastOrderDay || (orderedOn === null ? overdue : orderedOn > lastOrderDay)
    const status = late ? 'escalate' : address !== nextAddress ? 'new_address_required' : ordered ? 'install_promptly' : 'order'
    return { status, certificate, handler, edition, issuedAt:issued.at, expiresAt, lastOrderDay, openedOn, orderedOn,
      addressChange:address !== nextAddress }
  } catch { return held }
}

// G24 • compare a manual proposal with the exact original question and profile.
export function reviewManualChange(scope:ReviewScope,rule:string,profile:string,on:string,input:{
  recorded:ReviewEvent, source:string, rule:string, profile:string, edition:string, from:string, through:string, control:string
}) {
  try {
    if (![rule,profile,on,input.source,input.edition,input.from,input.through,input.control].every(present)
      || rule !== input.rule || profile !== input.profile || !searchCaseGuide(rule).some(row => row.id === rule)) return 'held'
    const day = strictIsoDate(on)
    if (boundDay(scope,input.recorded) > day || strictIsoDate(input.from) > day || strictIsoDate(input.through) < day) return 'held'
    return 'ready_for_review'
  } catch { return 'held' }
}
