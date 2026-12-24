// r4456: V32 G17. Only for point-scoped rows returned by the authenticated
// evidence reader. Recording an individual result never enables S mode.
import { registeredAssociation } from '@/lib/ediel/rulebook/registeredAssociation'
import { present } from '@/lib/ediel/operations/statutoryReview'
import { strictIsoDate } from '@/lib/time/stockholm'

export type PointTest={
  point_id:string
  case_id:string
  company_id:string
  environment:'test'|'production'
  evidence:Record<string,unknown>
  recorded_at:string
}
export function pointTestState(row:PointTest|null,pointType:string,today:string) {
  if (strictIsoDate(today)<'2027-04-01') return 'outside'
  if (!row) return 'undecided'
  const e=row.evidence
  if (!present(e.scopeDecision)||typeof e.participant!=='boolean') return 'held'
  if (!e.participant) return 'outside'
  const expected=pointType==='uttag'?'consumption':pointType==='inmatning'?'production':null
  if (!expected) return 'held'
  if (Object.keys(e).length===2) return 'watch'
  return e.process==='measurementAccess' && e.pointFunction===expected && e.role==='DGI'
    && e.purpose==='S19' && e.minutes===15 && present(e.decision) && present(e.reference)
    && e.prodat===registeredAssociation('PRODAT','27-A') && e.aperak===registeredAssociation('APERAK','27-A')
    ? 'observed' : 'held'
}
