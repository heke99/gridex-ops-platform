import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import 'server-only'
import { createHash } from 'node:crypto'
import { legacyAutoHoldsSchema, previousElectricityHoldsSchema } from './legacyAutoHolds'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { registryValueLabel } from './registryValueLabels'
import { digest, registryReviewSnapshot } from './registryFileReview'
import { reviewedElectricityRecords } from './registryPublicationRecords'
import { reviewArchivedElectricitySource } from './reviewArchivedElectricitySource'
import { maxReviewBytes, readReview, readFileDecision } from './registryReviewArchive'

type Field = { label:string; before:string[]; after:string[] }
// The screen shows this field folded.
export const checksumLabel='Kontrollsummor'
export type ElectricityPreview = {
  previewId:string
  sourceSha256:string
  bindingSha256:string
  approval?:{
    reference:string
    legacy:z.output<typeof legacyAutoHoldsSchema>
    previous:z.output<typeof previousElectricityHoldsSchema>['rows']
    hasPrevious:boolean
  }
  effects:Array<{id:string; change:'new'|'changed'; fields:Field[]}>
}

const scalar = z.union([z.string().max(4096),z.boolean(),z.number(),z.null()])
const line = (n:number) => z.array(scalar).length(n)
const routeLabels = {
  market:'Marknad',environment:'Miljö',family:'Meddelande',reference:'Referens',
  address:'Adress',subaddress:'Underadress',wire:'Adressens kontrollsumma',status:'Status',
  source:'Källa',validFrom:'Giltig från',validTo:'Giltig till',verified:'Verifierad',
  autoSend:'Automatisk sändning',requiresPoa:'Kräver fullmakt',conflict:'Adresskonflikt',
  requiresMandate:'Kräver ombudsuppdrag',subaddressStatus:'Beslut om underadress',
  type:'Kommunikationssätt',partyId:'Juridisk mottagare',partyQualifier:'Partskvalificerare',
  partyResponsible:'Kodansvarig',interchangeId:'Teknisk mottagare',interchangeQualifier:'UNB-kvalificerare',
  charset:'Teckenuppsättning',syntax:'Syntax',blankReview:'Tom underadress kräver granskning',
  sourceSha256:'Källfilens kontrollsumma',
}
const routeKeys = Object.keys(routeLabels) as Array<keyof typeof routeLabels>
const route = z.record(z.enum(routeKeys),scalar)
const actor = z.strictObject({
  actor:z.tuple([scalar,scalar,scalar,scalar,scalar,scalar,scalar,scalar,scalar,scalar,scalar,z.array(z.string()).nullable()]),
  identifiers:z.array(line(8)), roles:z.array(line(4)), aliases:z.array(line(4)),
  routes:z.array(route), markets:z.array(line(2)),
})
const actorChanges=z.array(z.strictObject({
  id:z.string().regex(/^[0-9]{5}$/), change:z.enum(['new','changed']), before:actor.nullable(), after:actor,
}).refine(e=>(e.change==='new')===(e.before===null))).min(1).max(4096)
const ownerLabels={
  name:'Namn',code:'Kod',edielId:'Ediel-id',country:'Land',orgNumber:'Organisationsnummer',
  organizationNumber:'Registrerat organisationsnummer',source:'Källa',active:'Aktiv',lifecycle:'Livscykel',
  address:'Kommunikationsadress',prodatSubaddress:'Underadress för avtalsärenden',utiltsSubaddress:'Underadress för mätvärden',
  actor:'Kopplad aktör',routes:'Kontrollsummor för vägar',actorStatus:'Registerstatus',
  review:'Manuell kontroll',reviewReason:'Orsak till kontroll',status:'Verifiering',reasons:'Orsaker',
  scope:'Elmarknad',excluded:'Undantagen',customer:'Kundflöde',switch:'Leverantörsbyte',
  prodat:'Avtalsärenden för kunder',utilts:'Mätvärden',
}
const ownerKeys=Object.keys(ownerLabels) as Array<keyof typeof ownerLabels>
const ownerRow=z.record(z.enum(ownerKeys),z.union([scalar,z.array(z.string())]))
const reasons={
  identity:'Kontrollera namn, organisationsnummer och Ediel-id.',manual_review:'En manuell granskning återstår.',
  own_actor:'Aktören är registrerad som vår egen.',scope:'Aktören kan inte användas som nätägare för el.',
  multiple_roles:'Aktörens roller eller marknader kräver kontroll.',certificate:'Det saknas ett användbart certifikat för avtalsärenden.',
  ambiguous:'Flera nätägarposter kan passa.',binding:'Kopplingen mellan aktör och nätägare stämmer inte.',
  route:'Vägen kan inte verifieras mot originalet.',contact:'Kontaktuppgifterna eller vägarna behöver granskas.',
  readiness:'Alla krav för nätägaren är ännu inte uppfyllda.',
}
const outcome=z.strictObject({
  before:z.array(ownerRow),after:z.array(ownerRow),reason:z.enum(Object.keys(reasons) as Array<keyof typeof reasons>).nullable(),
  families:z.array(z.enum(['PRODAT','UTILTS'])),newOwner:z.boolean(),
})
const ownerComparison=z.strictObject({version:z.literal(2),actors:actorChanges,
  ownerResults:z.strictObject({baseline:digest,owners:z.record(z.string().regex(/^[0-9]{5}$/),outcome)})})
const completeComparison=ownerComparison.extend({
  version:z.literal(4),legacyAutoHolds:legacyAutoHoldsSchema,previousElectricityHolds:previousElectricityHoldsSchema,
})
const receipt=z.strictObject({
  previewId:z.uuid(), recordsSha256:digest, bindingSha256:digest, decisionId:z.null(), published:z.literal(false),
  effects:z.union([actorChanges,z.tuple([ownerComparison]),z.tuple([completeComparison])]),
})
function ownerFields(id:string,value:z.infer<typeof outcome>,candidates:string[]):Field[] {
  const {before,after,reason,families,newOwner}=value
  if ([...before,...after].some(row=>row.edielId!==id) || new Set(families).size!==families.length ||
      families.some(f=>!candidates.includes(f)) ||
      (reason?(newOwner || families.length || before.length!==after.length):
        !families.length || after.length!==1 || after[0].actor!==id || before.length!==(newOwner?0:1))) {
    throw Error('registry_effects_unconfirmed')
  }
  const read=(rows:typeof before,text:Show)=>rows.map(row=>ownerKeys.filter(k=>k!=='routes').map(k=>{
    const value=row[k]
    const show=(v:Scalar)=>text(k,v,ownerCodes.has(k))
    return ownerLabels[k]+' '+(Array.isArray(value)?value.map(show).join(', ')||'Inga':show(value))
  }).join(' · '))
  const words=inWords(show=>read([...before,...after],show))
  const lines=(rows:typeof before)=>read(rows,words)
  const sums=(rows:typeof before)=>rows.flatMap(({routes})=>Array.isArray(routes)?routes.map(v=>'Nätägarens väg '+v):[])
  const checksums=[sums(before),sums(after)]
  const result=reason?reasons[reason]:[
    (newOwner?'Ny nätägarpost. ':'')+'Godkänd i registerprovet för '+families.map(f=>edielMessageTypeLabel(f).toLowerCase()).join(' och ')+'.',
    ...candidates.filter(f=>!families.some(v=>v===f)).map(f=>edielMessageTypeLabel(f)+' ingår inte i verifieringen.'),
    'Sändrätten kontrolleras separat.',
  ].join(' ')
  return [{label:'Nätägare',before:lines(before),after:lines(after)},
    ...(checksums.flat().length?[{label:checksumLabel,before:checksums[0],after:checksums[1]}]:[]),
    {label:'Resultat för nätägaren',before:[],after:[result]}]
}
// Fields that hold fixed codes. Everything else is shown exactly as it is stored.
const ownerCodes=new Set<string>(['source','lifecycle','actorStatus','status','scope','reviewReason','reasons'])
const routeCodes=new Set<string>(['market','environment','status','source','subaddressStatus','type'])
const actorCodes=new Set(['Status','Matchning','Källa','Importstatus','Marknad','Roller i källan'])
const columnCodes=new Set(['Typ','Källa','Roll','Marknad'])
const source=z.object({sourceBase64:z.string().min(1).max(23_000_000),sourceSha256:digest})
const labels=['Namn','Juridiskt namn','Organisationsnummer','Land','Status','Matchning','Källa',
  'Synlig för bolag','Saknas i senaste filen','Importstatus','Marknad','Roller i källan']

type Scalar=z.infer<typeof scalar>
function display(value:Scalar) {
  if (value===null) return 'Ej angivet'
  if (value==='') return 'Tomt fält'
  if (typeof value==='boolean') return value?'Ja':'Nej'
  return String(value)
}
// Turns one stored value into text. The group is the field it is shown in.
type Show=(group:string,value:Scalar,code:boolean)=>string
const stored:Show=(_group,value)=>display(value)
/** Plain words for the codes in the given rows. If two different codes in the same
 * field have the same words, the code is shown too, so that no change is hidden. */
function inWords(read:(show:Show)=>unknown):Show {
  const used=new Map<string,Set<string>>()
  read((group,value,code)=>{
    if (code && typeof value==='string' && value) used.set(group,(used.get(group)??new Set<string>()).add(value))
    return ''
  })
  return (group,value,code)=>{
    if (!code || typeof value!=='string' || !value) return display(value)
    const words=registryValueLabel(value)
    const alike=[...used.get(group)??[]].some(other=>other!==value && registryValueLabel(other)===words)
    return alike ? words+' ('+value+')' : words
  }
}
function project(value:z.infer<typeof actor>,show:Show) {
  const values:Record<string,string[]>={}
  value.actor.forEach((v,i)=>{
    const label=labels[i]
    values[label]=Array.isArray(v)?v.map(text=>show(label,text,true)):[show(label,v,actorCodes.has(label))]
  })
  for (const [label,rows,columns] of [
    ['Identifierare',value.identifiers,['Typ','Värde','Kvalificerare','Kodansvarig','Källa','Verifierad','Giltig från','Giltig till']],
    ['Roller',value.roles,['Roll','Källa','Aktiv','Marknad']],
    ['Alternativa namn',value.aliases,['Namn','Källa','Säkerhet','Verifierat']],
    ['Marknader',value.markets.map(row=>row.slice(0,1)),['Marknad']],
  ] as const) values[label]=rows.map(r=>r.map((v,i)=>columns[i]+' '+show(label,v,columnCodes.has(columns[i]))).join(' · '))
  values['Meddelandevägar']=value.routes.map(r=>routeKeys.filter(k=>k!=='wire'&&k!=='sourceSha256')
    .map(k=>routeLabels[k]+' '+show('Meddelandevägar',r[k],routeCodes.has(k))).join(' · '))
  values[checksumLabel]=[
    ...value.markets.map(([market,sum])=>'Källfil för '+show(checksumLabel,market,true)+' '+display(sum)),
    ...value.routes.map(r=>[display(r.family),display(r.address),routeLabels.wire,display(r.wire),routeLabels.sourceSha256,display(r.sourceSha256)].join(' ')),
  ]
  return values
}

// Server action supplies only the authenticated identity and one preview id.
// No submitted records, effects, administrator id or approval flags are used.
export async function prepareElectricityChanges(userId:string,previewId:string) {
  const id=await reviewArchivedElectricitySource(userId,previewId)
  const {item,drift}=await readReview(userId,id)
  if (drift || !item.reviewPlan.publication) throw Error('registry_review_snapshot_changed')
  const args={p_actor_user_id:userId,p_preview_id:id}
  const original=await supabaseService.rpc('ediel_registry_review_source_v1',args)
  const decoded=source.safeParse(original.data)
  if (original.error || !decoded.success || decoded.data.sourceSha256!==item.sourceSha256) {
    throw Error('registry_review_source_changed')
  }
  const encoded=decoded.data.sourceBase64.replace(/[\r\n]/g,'')
  const bytes=Buffer.from(encoded,'base64')
  if (!bytes.length || bytes.length>maxReviewBytes || bytes.toString('base64')!==encoded) {
    throw Error('registry_review_source_changed')
  }
  const latest=await supabaseService.rpc('ediel_registry_review_snapshot_v1',{p_actor_user_id:userId})
  const snapshot=registryReviewSnapshot.safeParse(latest.data)
  if (latest.error || !snapshot.success) throw Error('registry_review_snapshot_failed')
  const {records,review}=reviewedElectricityRecords({
    bytes,sourceSha256:item.sourceSha256,snapshotSha256:item.snapshotSha256,plan:item.reviewPlan,
  },snapshot.data)
  const input={...args,p_recomputed_plan:review,p_records:records}
  const response=await supabaseService.rpc('ediel_preview_registry_changes_v1',input)
  const checked=receipt.safeParse(response.data)
  if (response.error || !checked.success || checked.data.previewId!==id) throw Error('registry_effects_unconfirmed')
  const {effects:responseEffects,bindingSha256}=checked.data
  const head=responseEffects[0]
  const combined=head && 'version' in head?head:null
  const effects=combined?combined.actors:actorChanges.parse(responseEffects)
  const allowed=new Set(records.map(r=>r.edielId))
  if (new Set(effects.map(e=>e.id)).size!==effects.length || effects.some(e=>!allowed.has(e.id))) {
    throw Error('registry_effects_unconfirmed')
  }
  const rows:ElectricityPreview['effects']=effects.map(e=>{
    // Compare what is stored. Plain words are only for showing the difference.
    const both=(show:Show):Record<string,string[]>[]=>[e.before?project(e.before,show):{},project(e.after,show)]
    const [storedBefore,storedAfter]=both(stored)
    const [before,after]=both(inWords(both))
    const fields=Object.keys(storedAfter).flatMap(label=>
      JSON.stringify(storedBefore[label]??[])===JSON.stringify(storedAfter[label])?[]:
        [{label,before:before[label]??[],after:after[label]}])
    if (!fields.length) throw Error('registry_effects_unconfirmed')
    return {id:e.id,change:e.change,fields}
  })
  // Older comparisons are display-only and never represent a verified owner decision.
  if (combined) {
    const owners=combined.ownerResults.owners
    const plan=review.publication
    const entries=plan?.entries.filter(e=>e.role==='grid_owner'&&e.status==='candidate')
    if (!plan || !entries || entries.length!==Object.keys(owners).length) throw Error('registry_effects_unconfirmed')
    for (const {edielId} of entries) {
      const current=owners[edielId]
      if (!current) throw Error('registry_effects_unconfirmed')
      const candidates=plan.routes.filter(r=>r.edielId===edielId&&r.status==='candidate').map(r=>r.family)
      const fields=ownerFields(edielId,current,candidates)
      const row=rows.find(e=>e.id===edielId)
      if (!row) throw Error('registry_effects_unconfirmed')
      row.fields.push(...fields)
    }
  }
  const preview:ElectricityPreview={previewId:id,sourceSha256:item.sourceSha256,bindingSha256,effects:rows}
  if (combined?.version===4) {
    await readFileDecision(userId,item)
    const prior=combined.previousElectricityHolds
    if (prior.newSha256!==item.sourceSha256) throw Error('registry_effects_unconfirmed')
    // A reference identifies a displayed comparison. It never authorizes a write by itself.
    const reference=createHash('sha256').update(JSON.stringify([
      'registry-review-v4',userId,id,item.sourceSha256,bindingSha256,
    ])).digest('hex')
    preview.approval={reference,legacy:combined.legacyAutoHolds,previous:prior.rows,hasPrevious:prior.previousSha256!==null}
  }
  return {preview,input}
}

export async function previewElectricityChanges(userId:string,previewId:string):Promise<ElectricityPreview> {
  return (await prepareElectricityChanges(userId,previewId)).preview
}
