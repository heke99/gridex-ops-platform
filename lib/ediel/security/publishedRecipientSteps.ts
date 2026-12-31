import 'server-only'
import {createHash} from 'node:crypto'
import {z} from 'zod'
import {requirePlatformAdminActionAccess} from '@/lib/admin/guards'
import {supabaseService} from '@/lib/supabase/service'
import {activeCompaniesQuery} from '@/lib/tenant/activeCompanies'
import {planPublishedLookups,type ReviewedRoute} from './publishedRecipientBatch'
import {reviewPublishedRecipientBatch} from './publishedRecipientBatchReview'
import {executePublishedRecipients} from './publishedRecipientExecution'
import {loadPublishedRecipient,readPublishedSelection} from './publishedRecipientPreview'

const flags={approved:false,sendAuthorized:false} as const
const stop={...flags,status:'review_required'} as const
const id=z.uuid().lowercase()
const digest=z.string().length(64).regex(/^[0-9a-f]{64}$/)
const step=z.strictObject({id:z.string().length(5).regex(/^[0-9]{5}$/),key:digest})
const slot=()=>Math.floor(Date.now()/600_000)

async function session() {
  const who=await requirePlatformAdminActionAccess()
  if(who.isAdmin!==true||who.isPlatformAdmin!==true) throw Error()
  return {actor:id.parse(who.userId),company:id.parse(who.companyId)}
}
type Session=Awaited<ReturnType<typeof session>>
async function current({actor,company}:Session) {
  const fresh=await session()
  if(fresh.actor!==actor||fresh.company!==company) throw Error()
}

async function selectedName(ctx:Session) {
  await current(ctx)
  const {data,error}=await activeCompaniesQuery().eq('id',ctx.company)
    .eq('is_paused',false).is('closed_at',null).is('suspended_at',null)
    .select('id,legal_name,name').maybeSingle()
  if(error||data?.id!==ctx.company) throw Error()
  const name=data.legal_name?.trim()||data.name?.trim()
  if(!name) throw Error()
  return name
}

// A short-lived selector, never an authorization, a PKIX proof or a receipt.
// Reconstruct it exclusively from the authenticated server's fresh inventory.
function selector(ctx:Session,name:string,roots:string,r:ReviewedRoute,t:number) {
  return createHash('sha256').update(JSON.stringify(['gridex/recipient-step/v1',t,ctx.actor,
    ctx.company,name,r.planId,roots,r.routeId,r.receiverEdielId,r.ownerId,r.actorId,r.wire,
    r.address,r.subaddress])).digest('hex')
}

async function inventory(ctx:Session,source:Awaited<ReturnType<typeof loadPublishedRecipient>>) {
  // The preparation reads every page. A step reads its own recipient and every
  // recipient that could make it ambiguous. Both include held rows.
  const {batch,rootsDigest}=source
  id.parse(batch.planId)
  digest.parse(rootsDigest)
  if(batch.companyId!==ctx.company||!batch.routes.length||batch.routes.length>4096||
     planPublishedLookups(batch).flat().length!==batch.routes.length) throw Error()
  const companyName=await selectedName(ctx)
  await current(ctx)
  return {batch,rootsDigest,companyName}
}

export async function prepareRecipientSteps() {
  try {
    const ctx=await session()
    const source=await readPublishedSelection(ctx.actor,ctx.company)
    if(source===null) {
      const companyName=await selectedName(ctx)
      await current(ctx)
      return {...flags,status:'empty',companyName,companyId:ctx.company,adminId:ctx.actor} as const
    }
    const {batch,rootsDigest,companyName}=await inventory(ctx,source)
    const t=slot()
    const items=batch.routes.map(r=>({id:r.receiverEdielId,key:selector(ctx,companyName,rootsDigest,r,t)}))
    return {...flags,status:'prepared',companyName,companyId:ctx.company,adminId:ctx.actor,planId:batch.planId,items} as const
  } catch {
    return {...flags,status:'unavailable'} as const
  }
}

/** Internal only. The id only names which recipient to read again. The key binds
 * it to the same administrator, company, publication, CA set and route as the
 * preparation, all recomputed from the fresh server read. At most one immutable selection per invocation. A lost
 * response never allows a different row or an automatic retry.
 * not_recorded is only used when no registration was attempted at all. */
export async function runRecipientStep(input:unknown) {
  const selected=step.safeParse(input)
  if(!selected.success) return stop
  const {id:receiver,key}=selected.data
  const notRecorded={...flags,status:'not_recorded',id:receiver} as const
  let attempted=false
  try {
    const start=Date.now()
    const ctx=await session()
    const budget=(limit:number)=>{
      const elapsed=Date.now()-start
      if(elapsed<0||elapsed>=limit) throw Error()
    }
    let chosen:ReviewedRoute|undefined
    let companyName:string|undefined
    const result=await executePublishedRecipients(ctx.company,{
      async load(actor,company) {
        if(chosen||actor!==ctx.actor||company!==ctx.company) throw Error()
        const source=await inventory(ctx,await loadPublishedRecipient(ctx.actor,ctx.company,receiver))
        const {batch,rootsDigest}=source
        companyName=source.companyName
        const t=slot()
        const routes=batch.routes.filter(r=>r.receiverEdielId===receiver&&[t,t-1].some(v=>selector(ctx,source.companyName,rootsDigest,r,v)===key))
        if(routes.length!==1) throw Error()
        chosen=routes[0]
        budget(60_000)
        return {batch:{...batch,routes},rootsDigest}
      },
      async reviewPublishedRecipientBatch(batch,observe) {
        await current(ctx)
        budget(60_000)
        const report=await reviewPublishedRecipientBatch(batch,observe)
        if(await selectedName(ctx)!==companyName) throw Error()
        budget(120_000)
        return report
      },
    })
    attempted=result.attempted
    await current(ctx)
    if(!attempted&&result.status==='unavailable') return notRecorded
    if(!chosen||result.status==='unavailable'||result.rows.length!==1||
       result.approved!==false||result.sendAuthorized!==false) return stop
    const row=result.rows[0]
    if(row.receiverEdielId!==chosen.receiverEdielId||row.receiverEdielId!==receiver) return stop
    return {...flags,status:row.status,id:row.receiverEdielId} as const
  } catch {
    return attempted?stop:notRecorded
  }
}

const receipt=z.strictObject({companyId:id,planId:id,receiverEdielId:step.shape.id,
  ageMs:z.number().int().nonnegative().nullable()})
/** Read only. Tells whether the current publication has a receipt for this
 * recipient and how old it is, before anyone retries a lost response. */
export async function readRecipientReceipt(input:unknown) {
  try {
    const receiver=step.shape.id.parse(input)
    const ctx=await session()
    const {data,error}:{data:unknown;error:unknown}=await supabaseService.rpc('ediel_registry_recipient_receipt_v1',
      {p_actor_user_id:ctx.actor,p_company_id:ctx.company,p_receiver:receiver})
    if(error) throw Error()
    const found=receipt.parse(data)
    if(found.companyId!==ctx.company||found.receiverEdielId!==receiver) throw Error()
    await current(ctx)
    return {...flags,status:'read',id:receiver,companyId:ctx.company,adminId:ctx.actor,planId:found.planId,ageMs:found.ageMs} as const
  } catch {
    return {...flags,status:'unavailable'} as const
  }
}
