import { matchesInitialSupplySource, provisionalBrpNotice } from '@/lib/ediel/operations/switchDeadlines'
import type { BrpChangeBasis } from '@/lib/ediel/production/brpChangeSource'
import { prodatDate203 } from '@/lib/ediel/prodat/render/dates'
import { assertZ09Object } from '@/lib/ediel/prodat/z09Object'
import { instant, stockholmDatum } from '@/lib/ediel/rules/tid'
import { checkProductionScope, type ProductionScope } from './noticePlan'

type Scope = ProductionScope & Pick<BrpChangeBasis,'environment'|'eventId'>
type Approval = Scope & { issuer:string; reference:string; verified:boolean; brpEdielId:string; effectiveAt:string }
type Evidence = Scope & (
  | {kind:'Z04D'; messageId:string; reportedBrp:string; start:string; receivedAt:string; snapshot:unknown}
  | {kind:'ordinary'; approval?:Approval}
  | {kind:'supplier_switch'; snapshot:unknown}
)

function matches(scope:Scope, evidence:Scope) {
  return (['companyId','customerId','productionId','environment','eventId'] as const)
    .every(key => scope[key]?.trim() && scope[key] === evidence[key])
}

// PM.02: use a verified production BRP, including when there is no separate
// purchase contract. This decision does not change the outbound gateway.
export function planProductionBrp(scope:Scope,basis:BrpChangeBasis,evidence:Evidence,now:string) {
  assertZ09Object(basis)
  checkProductionScope(scope,{...basis,productionId:basis.pointId})
  const minute = prodatDate203(basis.effectiveAt)
  const effective = instant(basis.effectiveAt)
  if (basis.status !== 'authorized' || basis.environment !== scope.environment || basis.eventId !== scope.eventId
      || !matches(scope,evidence) || !minute || effective.epochMs % 60000 !== 0 || /\.\d*[1-9]/.test(basis.effectiveAt)
      || !/^\d{5}$/.test(basis.brpEdielId) || !basis.registryGroundId?.trim() || !basis.brpActorId?.trim()
      || !/^[a-f0-9]{64}$/.test(basis.registrySha256) || !/^[a-f0-9]{64}$/.test(basis.sourceDigest)) {
    throw new Error('production_brp_source_mismatch')
  }
  const today = stockholmDatum(now)
  const proposal = {status:'proposed', code:'Z09B', eventId:basis.eventId, point:basis.pointId,
    gridArea:basis.gridArea, fields:{'216':minute,'262':basis.brpEdielId}} as const
  if (evidence.kind === 'Z04D') {
    if (evidence.messageId !== basis.supplySourceMessageId || !evidence.messageId?.trim()
        || !/^\d{5}$/.test(evidence.reportedBrp) || evidence.start !== minute
        || instant(evidence.receivedAt).epochMs > instant(now).epochMs
        || matchesInitialSupplySource(basis,evidence.snapshot) !== true) throw new Error('production_brp_z04d_mismatch')
    if (basis.brpEdielId === evidence.reportedBrp) return {status:'unchanged'} as const
    return {...proposal,immediate:true,receivedAt:evidence.receivedAt,sourceMessageId:evidence.messageId}
  }
  if (evidence.kind === 'supplier_switch') {
    if (matchesInitialSupplySource(basis,evidence.snapshot) === true && effective.epochMs >= instant(now).epochMs) return proposal
    return {status:'held'} as const
  }
  if (evidence.kind !== 'ordinary') throw new Error('production_brp_evidence_required')
  const approval = evidence.approval
  if (approval && matches(scope,approval) && approval.verified === true && approval.issuer === 'Svenska kraftnät'
     && approval.reference?.trim() && approval.effectiveAt === basis.effectiveAt && approval.brpEdielId === basis.brpEdielId) {
    return {...proposal, approvalReference:approval.reference}
  }
  const deadline = provisionalBrpNotice(basis.effectiveAt).brpNoticeWatch?.nominalDate
  return deadline && today <= deadline ? {...proposal,deadline} : {status:'held'} as const
}
