import { segmentComposite, tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { prodatRegisterFieldValue } from './prodatRegisterFields'
import { prodatRegisterGroups } from './prodatRegisterGroups'

export type RegisterCodeRow = {
  code:string
  status:'known'|'ambiguous'|'unknown'
  objectId:string|null
  identityAgency:string|null
  lineIndex:number
  registerLineIndex:number
  registerIndex:string|null
  label:string
  choices:string[]
}
export type RegisterInvestigation = RegisterCodeRow & {
  actorUserId:string
  reviewedAt:string
  reason:string
  meaning:string
}

// NY.31. Exact wire identifiers only. These groups describe a register,
// never a calendar for pricing or a reason to reject the incoming message.
const labels=new Map<string,string>()
function describe(label:string,...codes:number[]){
  for(const code of codes)labels.set(String(code),label)
}
describe('Enkel mätning',101)
describe('All uppmätt el',261,800,810,813,820,890)
describe('Beräknat register med nollvärde',402,412)
describe('Andel vid hög belastning',801)
describe('Andel vid låg belastning',802)
describe('Vinterns del vid hög belastning',262)
describe('El över effektgränsen',891)
describe('Mätning per timme eller kvart',901)
describe('Vår och höst',603,607,613)
describe('Sommarperiod',503,604,608,614,823)
describe('Vinter med hög belastning',501,601,605,611,621,625,631,701,711,821)
describe('Vinter med låg belastning',502,602,606,612,622,626,702,712,822)
describe('Sommar med hög belastning',623,627,705,715)
describe('Sommar med låg belastning',624,628,634,706,716)
describe('Vår och höst med hög belastning',703,713)
describe('Vår och höst med låg belastning',704,714)
for(const high of [201,203,205,207,209,211,213,215,221,223,225,227,231,241,251,253,271,273,281,293,301,321,351,371,421,431,441,811,814]){
  describe('Tid med hög belastning',high)
  describe('Tid med låg belastning',high+1)
}
describe('Tid med hög belastning',401,411)

const alternatives=new Map([
  ['632',['Låg belastning under vintern','Hög belastning under vår och höst']],
  ['633',['Låg belastning under vår och höst','Hög belastning under sommaren']],
])

export function registerCodeStatus(code:string):RegisterCodeRow['status'] {
  if(alternatives.has(code))return 'ambiguous'
  return labels.has(code)?'known':'unknown'
}

export function registerCodeReview(message:EdielMessageRow):RegisterCodeRow[]{
  if(message.direction!=='inbound'||message.message_family!=='PRODAT'||!message.raw_payload)return []
  const {segments,una}=tokenizeEdifact(message.raw_payload)
  // Incoming 259 is a register field only for these PRODAT messages.
  // Read the original BGM even when the case has a cached subtype.
  const code=segmentComposite(segments.find(s=>s.tag==='BGM'),1,una)[0]
  if(!['Z04','Z06','Z10'].includes(code))return []
  const {groups}=prodatRegisterGroups(segments,una)
  const rows:RegisterCodeRow[]=[]
  for(const group of groups){
    const code=prodatRegisterFieldValue('259',group.segments,una)
    if(!code)continue
    const first=groups[group.firstLineIndex??group.lineIndex]
    rows.push({code,status:registerCodeStatus(code),objectId:group.itemId,identityAgency:group.identityAgency,
      lineIndex:first.segments[0].index,registerLineIndex:group.segments[0].index,registerIndex:group.registerIndex,
      label:labels.get(code)??(alternatives.has(code)?'Två möjliga betydelser':'Okänt räkneverk'),
      choices:[...alternatives.get(code)??[]]})
  }
  return rows
}

export function requireRegisterInvestigations(rows:RegisterCodeRow[],input:{
  actorUserId:string
  note?:string|null
  registerMeanings?:Record<string,string>
}):RegisterInvestigation[] {
  const reviewedAt=new Date().toISOString()
  const reason=input.note?.trim()
  return rows.filter(row=>row.status!=='known').map(row=>{
    const value=input.registerMeanings && Object.hasOwn(input.registerMeanings,row.code)
      ? input.registerMeanings[row.code] : null
    const meaning=typeof value==='string'?value.trim():''
    if(!input.actorUserId.trim()||!reason||!meaning||(row.status==='ambiguous'&&!row.choices.includes(meaning))){
      throw new Error('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
    }
    return {...row,actorUserId:input.actorUserId,reviewedAt,reason,meaning}
  })
}
