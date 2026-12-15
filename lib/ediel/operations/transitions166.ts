// R44.3 internal review of already qualified events. Results are not
// authorizations, dispatch instructions, registry writes or external errors.
import { evaluateRule } from '@/lib/ediel/rules/registry'
import { UTILTS_TIME_SERIES_PRODUCTS } from '@/lib/ediel/rulebook/utiltsTimeSeriesProductCatalogue'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { stockholmDatum } from '@/lib/ediel/rules/tid'
import { boundDay, boundTime, present, type ReviewEvent, type ReviewScope } from './statutoryReview'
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
export function reviewDelegation(scope: ReviewScope, input: {
  checked: ReviewEvent, regulation:string, transfer:string, applicable:boolean, amendment:'none' | 'decided' | 'unknown'
}) {
  try {
    if (boundDay(scope,input.checked) < '2027-01-01') return 'outside'
    return input.regulation === 'EIFS 2025:1' && present(input.transfer) && input.applicable === true
      && input.amendment === 'none' ? 'continue_review' : 'held'
  } catch { return 'held' }
}

// C07 • T 45, 52, 54. One case per certificate even during overlap.
// Record explicit metadata only, never copy a key or the whole source event.
type Renewal = {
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
    if (expires <= issuedAt || openedAt < issuedAt || (ordered && boundTime(scope,ordered) < openedAt)) return held
    const lastOrderDay = addCalendarDays(stockholmDatum(expiresAt),-14)
    const orderedOn = ordered ? boundDay(scope,ordered) : null
    const openedOn = boundDay(scope,opened)
    const late = openedOn >= lastOrderDay || (orderedOn !== null && orderedOn > lastOrderDay)
    const status = late ? 'escalate' : address !== nextAddress ? 'new_address_required' : ordered ? 'install_promptly' : 'order'
    return { status, certificate, handler, edition, issuedAt:issued.at, expiresAt, lastOrderDay, openedOn, orderedOn,
      addressChange:address !== nextAddress }
  } catch { return held }
}

// E51 • U 53–56, 130. Inspect each product independently across all value fields.
export function reviewE66Product(product:string,direction:'inbound' | 'outbound') {
  const rows = UTILTS_TIME_SERIES_PRODUCTS.filter(row => row.messageCode === 'E66' && row.productCode === product)
  if (!rows.length || (direction !== 'inbound' && direction !== 'outbound')) return { status:'held' }
  const fields = ['262','510'].filter(field => rows.some(row => row.identityFields.includes(field)))
  if (!fields.length) return { status:'continue_checks' }
  return { status:direction === 'outbound' ? 'blocked' : 'review_keep_ack', fields }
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
