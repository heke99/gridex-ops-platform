import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { digest, registryReviewSnapshot } from './registryFileReview'
import { reviewedElectricityRecords } from './registryPublicationRecords'
import { reviewArchivedElectricitySource } from './reviewArchivedElectricitySource'
import { maxReviewBytes, readReview } from './registryReviewArchive'

type Field = { label:string; before:string[]; after:string[] }
export type ElectricityPreview = {
  previewId:string
  sourceSha256:string
  bindingSha256:string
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
const receipt=z.strictObject({
  previewId:z.uuid(), recordsSha256:digest, bindingSha256:digest, decisionId:z.null(), published:z.literal(false),
  effects:z.array(z.strictObject({
    id:z.string().regex(/^[0-9]{5}$/), change:z.enum(['new','changed']), before:actor.nullable(), after:actor,
  }).refine(e=>(e.change==='new')===(e.before===null))).min(1).max(4096),
})
const source=z.object({sourceBase64:z.string().min(1).max(23_000_000),sourceSha256:digest})
const labels=['Namn','Juridiskt namn','Organisationsnummer','Land','Status','Matchning','Källa',
  'Synlig för bolag','Saknas i senaste filen','Importstatus','Marknad','Roller i källan']

function display(value:z.infer<typeof scalar>) {
  if (value===null) return 'Ej angivet'
  if (value==='') return 'Tomt fält'
  if (typeof value==='boolean') return value?'Ja':'Nej'
  return String(value)
}
function project(value:z.infer<typeof actor>) {
  const values:Record<string,string[]>={}
  value.actor.forEach((v,i)=>{values[labels[i]]=Array.isArray(v)?v:[display(v)]})
  for (const [label,rows,columns] of [
    ['Identifierare',value.identifiers,['Typ','Värde','Kvalificerare','Kodansvarig','Källa','Verifierad','Giltig från','Giltig till']],
    ['Roller',value.roles,['Roll','Källa','Aktiv','Marknad']],
    ['Alternativa namn',value.aliases,['Namn','Källa','Säkerhet','Verifierat']],
    ['Marknader och källfiler',value.markets,['Marknad','Kontrollsumma']],
  ] as const) values[label]=rows.map(r=>r.map((v,i)=>columns[i]+' '+display(v)).join(' · '))
  values['Meddelandevägar']=value.routes.map(r=>routeKeys.map(k=>routeLabels[k]+' '+display(r[k])).join(' · '))
  return values
}

// Server action supplies only the authenticated identity and one preview id.
// No submitted records, effects, administrator id or approval flags are used.
export async function previewElectricityChanges(userId:string,previewId:string):Promise<ElectricityPreview> {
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
  const response=await supabaseService.rpc('ediel_preview_registry_changes_v1',{
    ...args,p_recomputed_plan:review,p_records:records,
  })
  const checked=receipt.safeParse(response.data)
  if (response.error || !checked.success || checked.data.previewId!==id) throw Error('registry_effects_unconfirmed')
  const {effects,bindingSha256}=checked.data
  const allowed=new Set(records.map(r=>r.edielId))
  if (new Set(effects.map(e=>e.id)).size!==effects.length || effects.some(e=>!allowed.has(e.id))) {
    throw Error('registry_effects_unconfirmed')
  }
  return {previewId:id,sourceSha256:item.sourceSha256,bindingSha256,effects:effects.map(e=>{
    const before:Record<string,string[]>=e.before?project(e.before):{}
    const fields=Object.entries(project(e.after)).flatMap(([label,after])=>{
      const prior=before[label]??[]
      return JSON.stringify(prior)===JSON.stringify(after)?[]:[{label,before:prior,after}]
    })
    if (!fields.length) throw Error('registry_effects_unconfirmed')
    return {id:e.id,change:e.change,fields}
  })}
}
