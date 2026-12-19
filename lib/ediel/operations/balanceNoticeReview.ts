import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import {
  boundDay, boundTime, observation, present, validScope,
  type Observation, type ReviewEvent, type ReviewScope,
} from './deadlineEvidence'

// R44.3 fristprovning B04, B06–09. Review one affected point (B06: one
// contract) at a time. The caller must qualify the original event, parties
// and evidence, including completeness of the affected population.
type Direction = 'withdrawal' | 'injection'
type Notice = ReviewEvent & { recipient: string, basis: string }
type TransitionNotice = Notice & {
  ended: boolean, newTerms: boolean, productsWithPricesAndTerms: boolean, independentComparison: boolean
}
type Loss = { kind: 'expired', replacement: 'missing' | 'timely' | null } | {
  kind: 'blocked' | 'interrupted'
  reason: 'liquidation' | 'payments_suspended' | 'bankruptcy' | 'waiver'
}
type CaseFor<Rule, Role, Trigger, N extends Notice = Notice> = {
  rule: Rule, role: Role, trigger: ReviewEvent & Trigger, notices: readonly N[]
}

export type BalanceCase =
  | (CaseFor<'B04', 'network', Loss> & {
      direction: Direction, area: string
      // EV05–06: a unique reviewed point mapping and publication, with
      // their intersected period of validity. Do not substitute F260.
      designation: ReviewEvent & {
        area: string, operator: string, supplier: string, reviewed: boolean,
        mapping: string, from: string, untilExclusive: string
      }
    })
  | (CaseFor<'B06', 'DDQ', {
      kind: 'june_close', assigned: boolean, customer: string, snapshotDay: string
    }, TransitionNotice> & {
      terms: { currentOffer: boolean, noticeDays: number, fixedPricePeriod: boolean }
    })
  | CaseFor<'B07', 'transmission', {
      kind: 'section5_end_known', counterparty: string, contractedBrp: string, supplier: string, network: string
    }>
  | CaseFor<'B08', 'BRP', {
      kind: 'supplier_agreement_end_known', contractedBrp: string, supplier: string, direction: Direction,
      transmission: string, network: string
    }>
  | CaseFor<'B09', 'network', {
      kind: 'received', section: 19 | 20, sender: string, transmission: string, contractedBrp: string, supplier: string
    }>

export function reviewBalanceNotice(scope: ReviewScope, input: BalanceCase): Observation {
  const rule = input?.rule
  const held = observation(rule, 'held', 'Utred händelse, berörd part och underlag för beskedet.')
  try {
    if (!validScope(scope) || !Array.isArray(input.notices)) return held
    const day = boundDay(scope, input.trigger)
    // For B06 trigger.at records the June snapshot, possibly days after close.
    const start = rule === 'B06'
      ? boundTime(scope, { ...input.trigger, at: '2027-07-01T00:00:00+02:00' })
      : boundTime(scope, input.trigger)
    const july = rule === 'B04' || rule === 'B06'
    if (day < (july ? '2027-07-01' : '2027-01-01')) {
      return observation(rule, 'outside', 'Händelsen föregår bestämmelsens ikraftträdande.')
    }

    let due: string | null = null
    let urgency = 'så snart som möjligt'
    let recipients: string[]
    switch (input.rule) {
      case 'B04': {
        const { trigger, designation } = input
        if (input.role !== 'network' || !['withdrawal', 'injection'].includes(input.direction)) return held
        if (trigger.kind === 'expired') {
          if (trigger.replacement === 'timely') return observation(rule, 'outside', 'Ny balansansvarig anmäldes i tid.')
          if (trigger.replacement !== 'missing') return held
          due = strictIsoDate(addCalendarDays(day, 1))
          urgency = 'dagen efter återställningsfristens utgång'
        } else if (!['blocked', 'interrupted'].includes(trigger.kind) ||
            !['liquidation', 'payments_suspended', 'bankruptcy', 'waiver'].includes(trigger.reason)) return held
        // J05: neither bankruptcy nor the direction selects the supplier.
        if (input.notices.length > 1 || designation.reviewed !== true || !present(designation.mapping) ||
            !present(input.area) || designation.area !== input.area || designation.operator !== scope.legalPartyId) return held
        const relevantDay = input.notices.length ? boundDay(scope, input.notices[0]) : due ?? day
        if (strictIsoDate(designation.from) > relevantDay || strictIsoDate(designation.untilExclusive) <= relevantDay ||
            boundDay(scope, designation) > relevantDay ||
            (input.notices.length && boundTime(scope, designation) > boundTime(scope, input.notices[0]))) return held
        recipients = [designation.supplier]
        break
      }
      case 'B06': {
        const { trigger, terms } = input
        if (input.role !== 'DDQ' || trigger.kind !== 'june_close' || trigger.snapshotDay !== '2027-06-30') return held
        if (trigger.assigned === false) return observation(rule, 'outside', 'Avtalet var inte anvisat vid utgången av juni 2027.')
        if (trigger.assigned !== true || terms.currentOffer !== true || terms.fixedPricePeriod !== false ||
            !Number.isInteger(terms.noticeDays) || terms.noticeDays < 0 || terms.noticeDays > 14) return held
        if (input.notices.some(n => n.ended !== true || n.newTerms !== true ||
            n.productsWithPricesAndTerms !== true || n.independentComparison !== true)) return held
        recipients = [trigger.customer]
        break
      }
      case 'B07': {
        const t = input.trigger
        if (input.role !== 'transmission' || t.kind !== 'section5_end_known' || !present(t.supplier) ||
            !present(t.contractedBrp) || t.counterparty !== t.contractedBrp) return held
        urgency = 'genast'
        recipients = [t.network]
        break
      }
      case 'B08': {
        const t = input.trigger
        if (input.role !== 'BRP' || t.kind !== 'supplier_agreement_end_known' || !present(t.supplier) ||
            t.contractedBrp !== scope.legalPartyId || !['withdrawal', 'injection'].includes(t.direction)) return held
        recipients = [t.transmission, t.network]
        break
      }
      case 'B09': {
        // Receipt at the network is distinct from first access by the
        // supplier under section 21. It cannot start the B01 restoration timer.
        const t = input.trigger
        if (input.role !== 'network' || t.kind !== 'received' || !present(t.sender) ||
            ![19, 20].includes(t.section) || t.sender !== (t.section === 19 ? t.transmission : t.contractedBrp)) return held
        recipients = [t.supplier]
        break
      }
      default: return held
    }
    const pending = new Set(recipients)
    if (pending.size !== recipients.length || !recipients.every(present)) return held
    for (const notice of input.notices) {
      if (notice.basis !== input.trigger.reference || notice.reference === input.trigger.reference ||
          !pending.delete(notice.recipient) || boundTime(scope, notice) < start) return held
      if (due) {
        const sent = boundDay(scope, notice)
        if (sent < due) return held
        if (sent > due) return observation(rule, 'late', 'Beskedet är daterat efter den nominella dagen.', due)
      }
    }
    if (pending.size) return observation(rule, 'watch', 'Bevaka besked ' + urgency + '.', due)
    return observation(rule, 'observed', due ? 'Besked på den nominella dagen.' :
      'Besked styrkt. Bedöm tidskravet ”' + urgency + '” separat.', due)
  } catch {
    return held
  }
}
