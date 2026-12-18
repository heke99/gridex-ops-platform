import { addMonthsIso } from '@/lib/customer-contracts/commitment'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { boundDay, boundTime, observation, present, type Observation, type ReviewEvent, type ReviewScope } from './deadlineEvidence'

// R44.3 GD8/GD10. The case belongs to the transferor. Each reference denotes
// independently reviewed evidence for that case, never a proposed EDIFACT value.
type Rule = 'G01' | 'G02' | 'G03' | 'G04' | 'G05'
type Basis = ReviewEvent & {
  paid: boolean
  organiserId: string
  billingAssignment: boolean
  buyerId: string
  buyerClass: 'consumer' | 'small' | 'other'
  buyerNatural: boolean
  ownerNatural: boolean
  building: 'house' | 'apartments' | 'other'
  capacityKw: number
  fixedTerm: boolean
}
type Delivery = ReviewEvent & { actorId: string, recipientId: string }
type Document = Delivery & { items: readonly string[] }
type Charged = Delivery & { feeOre: number }
type Context = {
  basis: Basis
  // Separate finding that the particular task is permitted and delegated.
  mandate?: ReviewEvent & { rule: Rule, organiserId: string, validUntil: string | null, validAtAction: boolean }
}
export type SharingCase = Context & (
  | { rule: 'G01', trigger: ReviewEvent & { kind: 'conclusion' | 'confirmation' },
      terms: Document, summary: Document & { shortAccessible: boolean } }
  | { rule: 'G02', trigger: ReviewEvent & { changeRight: boolean, priceChange: boolean },
      received: (Delivery & { special: boolean, terminationRight: boolean, reasons?: boolean, conditions?: boolean }) | null }
  | { rule: 'G03', trigger: ReviewEvent & { consumerBreach: boolean }, alternatives: Delivery }
  | { rule: 'G04', trigger: ReviewEvent & { terminatedBy: string }, invoiceReceived: (Charged & { reasonable?: boolean }) | null }
  | { rule: 'G05', trigger: ReviewEvent & { changeOfArrangement: boolean, designatedId: string | null },
      provided: (Charged & { necessaryDataComplete: boolean }) | null }
)

// AV01–13 and SU01–03 in bas/delningsavtal. Each item denotes a verified
// clause in the referenced document. The document itself stays with its owner.
function complete(input: Extract<SharingCase, { rule: 'G01' }>) {
  const { basis, terms, summary } = input
  const required = ['AV01','AV02','AV03','AV04','AV05','AV06','AV07','AV09','AV11','AV12']
  if (basis.fixedTerm) required.push('AV08','AV10')
  if (basis.buyerClass === 'consumer') required.push('AV13')
  return Array.isArray(terms.items) && required.every(id => terms.items.includes(id))
    && summary.shortAccessible === true && Array.isArray(summary.items)
    && ['SU01','SU02','SU03'].every(id => summary.items.includes(id))
}

function deliveryTime(scope: ReviewScope, input: SharingCase, delivery: Delivery, recipient = input.basis.buyerId) {
  const time = boundTime(scope, delivery)
  if (boundDay(scope, delivery) < '2027-01-01') throw new Error('Pröva leverans före LJAN.')
  if (delivery.recipientId !== recipient) throw new Error('Fel mottagare')
  if (delivery.actorId !== scope.legalPartyId) {
    const m = input.mandate
    if (!m || m.rule !== input.rule || m.organiserId !== input.basis.organiserId
      || delivery.actorId !== m.organiserId || m.validAtAction !== true || boundTime(scope, m) > time
      || (m.validUntil !== null && boundTime(scope, { ...m, at: m.validUntil }) <= time)) {
      throw new Error('Uppdrag saknas eller gäller inte vid åtgärden')
    }
  }
  return time
}

function review(scope: ReviewScope, input: SharingCase): Observation {
  const { rule, basis: b } = input
  const held = (why: string) => observation(rule, 'held', why)
  const outside = (why: string) => observation(rule, 'outside', why)
  const day = boundDay(scope, input.trigger)
  const trigger = boundTime(scope, input.trigger)
  // Basis.at is the effective start of the qualified billing assignment.
  const effective = boundTime(scope, b)
  if (day < '2027-01-01') return outside('Rättshändelsen föregår LJAN.')
  if (effective > trigger) return held('Faktureringsuppdraget är inte styrkt vid rättshändelsen.')
  if (b.paid === false || b.billingAssignment === false) return outside('Överlåtelse mot betalning med faktureringsuppdrag saknas.')
  if (b.paid !== true || b.billingAssignment !== true || !present(b.organiserId) || !present(b.buyerId)
    || !['consumer','small','other'].includes(b.buyerClass) || typeof b.fixedTerm !== 'boolean'
    || typeof b.ownerNatural !== 'boolean' || typeof b.buyerNatural !== 'boolean'
    || (b.buyerClass === 'consumer' && !b.buyerNatural)) return held('Kontrollera avtalsparter och faktureringsuppdrag.')
  if (b.ownerNatural && b.buyerNatural) {
    if (!['house','apartments','other'].includes(b.building) || !Number.isFinite(b.capacityKw) || b.capacityKw < 0) {
      return held('Byggnad eller effekt är oklar.')
    }
    if ((b.building === 'house' && b.capacityKw <= 30) || (b.building === 'apartments' && b.capacityKw <= 100)) {
      return outside('Undantag för fysiska personer enligt 14 kap. 11 §.')
    }
  }

  if (rule === 'G01') {
    if (!['conclusion','confirmation'].includes(input.trigger.kind) || !complete(input)) return held('Kontrollera avtalstillfälle, villkor och sammanfattning.')
    const terms = deliveryTime(scope, input, input.terms)
    const summary = deliveryTime(scope, input, input.summary)
    return observation(rule, terms < trigger && summary < trigger ? 'observed' : 'late', 'Villkor och kort sammanfattning jämförda med avtalstillfället.')
  }
  if (rule === 'G03') {
    if (b.buyerClass !== 'consumer' || input.trigger.consumerBreach === false) return outside('Avser en konsuments avtalsbrott.')
    if (input.trigger.consumerBreach !== true) return held('Uppsägningsgrunden är oklar.')
    const delivered = deliveryTime(scope, input, input.alternatives)
    if (delivered < effective) return held('Kontrollera faktureringsuppdraget när informationen lämnades.')
    return observation(rule, delivered < trigger ? 'observed' : 'late',
      'Information om alternativ jämförd med uppsägningen.')
  }

  // Nominal boundaries only. K08 requires separate assessment of LT and any
  // special provisions. Never move a date automatically to the next weekday.
  if (rule === 'G02') {
    if (b.fixedTerm) return outside('Ändringen avser inte tillsvidarevillkor.')
    if (input.trigger.changeRight !== true || typeof input.trigger.priceChange !== 'boolean') return held('Kontrollera ändringsrätt och ändringens art.')
    const date = strictIsoDate(b.buyerClass === 'consumer' ? addMonthsIso(day, -2) : addCalendarDays(day, -14))
    if (date < '2027-01-01') return held('Pröva övergångsregler för meddelande före LJAN.')
    const notice = input.received
    if (notice === null) return observation(rule, 'watch', 'Bevaka att meddelandet når förvärvaren.', date)
    if (deliveryTime(scope, input, notice) < effective) return held('Kontrollera faktureringsuppdraget vid mottagningen.')
    if (notice.special !== true || notice.terminationRight !== true
      || (input.trigger.priceChange && (notice.reasons !== true || notice.conditions !== true))) return held('Meddelandets innehåll är inte styrkt.')
    return observation(rule, boundDay(scope, notice) <= date ? 'observed' : 'late', 'Mottagning jämförd med nominell sista dag.', date)
  }
  if (rule !== 'G04' && rule !== 'G05') return held('Okänd delningsregel.')
  let recipient = b.buyerId
  if (rule === 'G04') {
    if (input.trigger.terminatedBy !== b.buyerId) return held('Förvärvarens uppsägning saknas.')
  } else {
    if (input.trigger.changeOfArrangement === false) return outside('Begäran avser inte byte av delningsarrangemang.')
    if (input.trigger.changeOfArrangement !== true) return held('Bytet är inte styrkt.')
    if (input.trigger.designatedId !== null) {
      if (!present(input.trigger.designatedId)) return held('Utpekad mottagare är oklar.')
      recipient = input.trigger.designatedId
    }
    if (input.provided !== null && input.provided.necessaryDataComplete !== true) return held('Nödvändiga uppgifter saknas.')
  }
  const date = strictIsoDate(addCalendarDays(day, rule === 'G04' ? 42 : 21))
  const proof = rule === 'G04' ? input.invoiceReceived : input.provided
  if (proof === null) return observation(rule, 'watch', rule === 'G04' ? 'Bevaka mottagen slutfaktura.' : 'Bevaka utlämnande av uppgifter.', date)
  if (deliveryTime(scope, input, proof, recipient) < trigger) return held('Åtgärden föregår den utlösande händelsen.')
  if (!Number.isSafeInteger(proof.feeOre) || proof.feeOre < 0 || (proof.feeOre > 0
    && (b.buyerClass !== 'other' || (rule === 'G04' && input.invoiceReceived?.reasonable !== true)))) {
    return held('Kontrollera kostnadsfrihet eller avgiftens skälighet.')
  }
  return observation(rule, boundDay(scope, proof) <= date ? 'observed' : 'late',
    rule === 'G04' ? 'Slutfakturans mottagning jämförd med uppsägningen.' : 'Utlämnande jämfört med begäran.', date)
}

export function reviewSharingAgreement(scope: ReviewScope, input: SharingCase): Observation {
  try {
    return review(scope, input)
  } catch {
    return observation(input?.rule ?? 'G01–05', 'held', 'Kontrollera tidsbevis, ärendekoppling, uppdrag och mottagare.')
  }
}
