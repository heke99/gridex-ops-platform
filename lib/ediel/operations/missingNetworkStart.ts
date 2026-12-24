// Q2. A missing contract date in a verified ordinary request is for follow-up.
// The request's access decision remains with the permission owner.
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'

type OrdinaryRequest = Pick<ServicePermissionOriginBasis,'companyId'|'assignmentId'|'permissionId'|'environment'|'code'|'mode'> & {
  requestTiming?: { networkStart:string|null }
}

export async function reviewMissingNetworkStart(basis:OrdinaryRequest) {
  if (basis.code!=='Z13' || basis.mode!=='V' || basis.requestTiming?.networkStart!==null) return
  try {
    const { recordRuleReview }=await import('@/lib/ediel/reviews/ruleReviewStore')
    await recordRuleReview(basis.companyId,null,{
      ruleId:'Q2',environment:basis.environment,subjectType:'permission_network_start',
      subjectKey:basis.permissionId,status:'action_required',
      inputRefs:{assignmentId:basis.assignmentId,permissionId:basis.permissionId},
      outcome:{result:'network_contract_start_missing'},
    })
  } catch {
    console.warn('[ediel] permission_network_review_failed',{permissionId:basis.permissionId})
  }
}
