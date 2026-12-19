import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { addCalendarDays, strictIsoDate } from '@/lib/time/stockholm'
import { approvalWatch } from '@/lib/ediel/rulebook/companyLifecycle'
import { boundDay, boundTime, present, type ReviewEvent, type ReviewScope } from './deadlineEvidence'

type RecordProof = ReviewEvent & { basis:string }
type Notice = RecordProof & { recipient:string }
type Format = { format:string, version:string }
type Process = { process:'measurementAccess', pointFunction:'consumption' | 'production' }
export type AgreementEvent = { trigger:ReviewEvent } & (
  | { rule:'A02', role:'DDQ', kind:'start'|'takeover', brp:string, fixedPower:boolean,
      pointOperator?:ReviewEvent & { kind:'pointSystemOperator', verified:boolean, operator:string },
      receipt?:Notice & { brp:string }, obligatedSupplier?:string, supplier?:Notice, balance?:Notice }
  | (Format & { rule:'V26', edition:'A26', scopeDecision:string, affected:boolean,
      approval?:RecordProof & Format & { approved:boolean },
      exception?:RecordProof & Format & { issuer:'SvK', deadline:string } })
  | { rule:'V30', edition:'A26', kind:'publication'|'retest'|'formatPenalty'|'correction'|'termination'|'wrongAgent',
      reason:string, decision:string, svkObstacle:boolean, order?:RecordProof & { clause:'3.7', deadline:string } }
  | (Process & { rule:'V32', participant:boolean, scopeDecision:string,
      report?:RecordProof & { process:string, pointFunction:string, prodat:string, aperak:string, role:string,
        purpose:string, minutes:number, decision:string } })
)

// Qualified events only. An observation records evidence, never authority or
// compliance with an unquantified duty. No fallback to a previous EDI profile.
export function reviewAgreementEvent(scope:ReviewScope, input:AgreementEvent) {
  const review = (status:'held'|'outside'|'watch'|'observed'|'late', date:string|null=null, observedAt:string|null=null) => ({
    rule:input.rule, status, date, observedAt, canSend:false, canCharge:false, canTerminate:false, externalApproval:false,
    immediate:input.rule === 'A02' && input.fixedPower === false && status !== 'outside' && status !== 'held',
  })
  const held = review('held')
  try {
    const trigger = input.trigger
    const day = boundDay(scope,trigger)
    const at = boundTime(scope,trigger)
    const linked = (proof:RecordProof, prior=false) =>
      proof.basis === trigger.reference && proof.reference !== trigger.reference
      && (prior ? boundTime(scope,proof) < at : boundTime(scope,proof) >= at)
    switch (input.rule) {
      // L 12:3, I 1 §. Fastkraft has two independent prior notices.
      case 'A02': {
        if (day < '2027-01-01') return review('outside')
        if (input.role !== 'DDQ' || !['start','takeover'].includes(input.kind) || !present(input.brp)) return held
        const { supplier, balance, receipt } = input
        if (input.fixedPower === true) {
          if (receipt !== undefined || !present(input.obligatedSupplier)) return held
          if (supplier === undefined && balance === undefined) return review('watch')
          if (!supplier || !balance || !linked(supplier,true) || !linked(balance,true)
            || supplier.reference === balance.reference || supplier.recipient !== input.obligatedSupplier
            || balance.recipient !== input.brp) return held
          return review('observed',null,boundTime(scope,supplier) > boundTime(scope,balance) ? supplier.at : balance.at)
        }
        // A02 binds the responsible system operator at the triggering instant
        // to the withdrawal point, not just a network or transport address.
        const assignment = input.pointOperator
        if (input.fixedPower !== false || supplier !== undefined || balance !== undefined
          || !assignment || assignment.kind !== 'pointSystemOperator' || assignment.verified !== true
          || !present(assignment.operator) || assignment.reference === trigger.reference
          || assignment.reference === receipt?.reference || boundTime(scope,assignment) !== at) return held
        if (receipt === undefined) return review('watch')
        return linked(receipt) && receipt.recipient === assignment.operator && receipt.brp === input.brp
          ? review('observed',null,receipt.at) : held
      }
      // A26 3.7–8. Approval may already exist at introduction.
      case 'V26': {
        if (input.edition !== 'A26' || !present(input.scopeDecision) || !present(input.format) || !present(input.version)) return held
        if (input.affected !== true) return input.affected === false ? review('outside') : held
        const matches = (proof:RecordProof & Format) => proof.format === input.format && proof.version === input.version
          && proof.basis === trigger.reference && proof.reference !== trigger.reference
        const { exception, approval } = input
        let date = addCalendarDays(day,14)
        if (exception !== undefined) {
          if (!matches(exception) || exception.issuer !== 'SvK') return held
          boundTime(scope,exception)
          date = strictIsoDate(exception.deadline)
        }
        if (approval === undefined) return review('watch',date)
        if (!matches(approval) || approval.approved !== true || approval.reference === exception?.reference) return held
        return review(boundDay(scope,approval) > date ? 'late' : 'observed',date,approval.at)
      }
      // A26 13–14. Only review the actual order. No default 30-day notice.
      case 'V30': {
        if (input.edition !== 'A26' || !present(input.reason) || !present(input.decision) || input.svkObstacle !== false) return held
        if (input.kind === 'publication' && input.order === undefined) return review('watch',approvalWatch(day,day).dueOn)
        if (input.kind !== 'formatPenalty' || !input.order || !linked(input.order) || input.order.clause !== '3.7') return held
        const date = strictIsoDate(input.order.deadline)
        return date < boundDay(scope,input.order) ? held : review('watch',date)
      }
      // NY27, P27 36. January DGI readiness is a separate question (J09).
      case 'V32': {
        if (day < '2027-04-01') return review('outside')
        if (!present(input.scopeDecision)) return held
        if (input.participant === false) return review('outside')
        if (input.participant !== true || input.process !== 'measurementAccess'
          || !['consumption','production'].includes(input.pointFunction)) return held
        const r = input.report
        if (r === undefined) return review('watch')
        if (!linked(r) || !present(r.decision) || r.process !== input.process || r.pointFunction !== input.pointFunction
          || r.role !== 'DGI' || r.purpose !== 'S19' || r.minutes !== 15
          || r.prodat !== registeredAssociation('PRODAT', '27-A') || r.aperak !== registeredAssociation('APERAK', '27-A')) return held
        return review('observed',null,r.at)
      }
      default: return held
    }
  } catch { return held }
}
