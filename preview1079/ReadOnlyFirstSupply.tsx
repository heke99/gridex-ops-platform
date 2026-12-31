import 'server-only'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { FirstSupplyReview, type Scope } from './FirstSupplyReview'

const uuid=z.string().uuid()
const status=z.object({
  companyId:uuid, allowed:z.literal(false), pending:z.literal(false), bindingId:uuid,
  choice:z.object({bindingId:uuid, version:uuid, enabled:z.boolean()}).strict(),
}).strict()
const draft=z.object({
  selected:z.literal(true), unique:z.literal(true), company:uuid, customer:uuid, contract:uuid,
  customerReference:z.string().regex(/^customer_[0-9a-f]{32}$/),
  contractReference:z.string().regex(/^contract_[0-9a-f]{32}$/),
  consumption:z.literal(true), unsigned:z.literal(true), versionsBound:z.literal(true),
  identityConfirmed:z.literal(true), disputeClear:z.literal(true),
  network:z.string(), edielId:z.string(), facilitySuffix:z.string().regex(/^[0-9]{4}$/),
  startMode:z.enum(['specific_date','earliest_possible']), requestedStart:z.string().nullable(),
}).strict()
const current=z.object({
  actor:uuid, company:uuid, selectedCompany:uuid, binding:uuid, release:uuid, choiceVersion:uuid,
  active:z.literal(true), strictOwner:z.literal(true), canWrite:z.literal(true),
  authenticated:z.literal(true), live:z.literal(true), readinessChecked:z.literal(true),
  approved:z.literal(false), hasEarlierZ03:z.literal(false), companyName:z.string(),
  paused:z.boolean(), draft,
}).strict()

// Private contracts only. "beforeSignature" has the signature of
// proof912.before_signature(c,b,u,k), not a public RPC or an approval.
// Obtain the selection independently on this same authenticated server session.
export type ReviewReader = {
  current:()=>Promise<null|{
    facts:unknown
    beforeSignature:(args:{c:string,b:string,u:string,k:string})=>Promise<unknown>
  }>
}
const unavailable=()=> <p role="alert">Välj ett osignerat utkast på rätt kundkort. Kontrollera bolag och ägaruppdrag om underlaget inte kan visas.</p>

export async function ReadOnlyFirstSupply({pageCompany,ownerStatus,reader}:{
  pageCompany:string,ownerStatus:unknown,reader:ReviewReader
}){
  const valid=status.safeParse(ownerStatus)
  if(!valid.success || valid.data.companyId!==pageCompany ||
     valid.data.bindingId!==valid.data.choice.bindingId) return unavailable()
  try {
    const session=await reader.current()
    if(!session)return unavailable()
    const parsed=current.safeParse(session.facts)
    if(!parsed.success)return unavailable()
    const s=parsed.data,d=s.draft, v=valid.data
    if(s.company!==pageCompany || s.selectedCompany!==pageCompany || d.company!==pageCompany ||
       s.binding!==v.bindingId || s.choiceVersion!==v.choice.version) return unavailable()
    const expected:Scope={actor:s.actor,company:s.company,binding:s.binding,release:s.release,customer:d.customer,contract:d.contract}
    const summary={company:s.companyName,network:d.network,edielId:d.edielId,
      customer:d.customerReference.slice(-8),contract:d.contractReference.slice(-8),
      facility:d.facilitySuffix,mode:d.startMode,requestedStart:d.requestedStart,
      automatic:v.choice.enabled,paused:s.paused}
    return await FirstSupplyReview({expected,source:{
      authorize:async()=>({...expected,active:s.active,operator:s.strictOwner,approved:s.approved,
        selectedCompany:s.selectedCompany,pageCompany,disputeClear:d.disputeClear,
        canWrite:s.canWrite,hasEarlierZ03:s.hasEarlierZ03}),
      review:async key=>{
        const packet=await session.beforeSignature({c:key.company,b:key.binding,u:key.customer,k:key.contract})
        if(!packet || typeof packet!=='object' || !('summary' in packet) ||
           !isDeepStrictEqual(packet.summary,summary))return null
        return packet
      },
      // view922 expects a confirm port. Read mode has no action or grant.
      confirm:async()=>false,
    }})
  } catch {return unavailable()}
}
