import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const time=z.iso.datetime({offset:true})
const list=z.string().regex(/^[0-9a-f]{64}$/)
// Registerfilen kan ha en rad med felaktigt Ediel-id. Den raden är alltid stoppad och ska visas,
// inte göra hela listan oläslig. En väg som kan godkännas har alltid ett Ediel-id med fem siffror.
const item=z.strictObject({
  receiver:z.string().min(1).max(64),family:z.enum(['PRODAT','UTILTS']),name:z.string().nullable(),
  state:z.enum(['ready','approved','held']),reason:z.string().nullable(),
}).refine(i=>(i.state==='held')===(i.reason!==null))
  .refine(i=>i.state==='held' || /^[0-9]{5}$/.test(i.receiver))
const review=z.strictObject({
  planId:z.uuid(),fileTime:time,listSha256:list,items:z.array(item).max(20_000),
  last:z.strictObject({approvedBy:z.uuid(),approvedAt:time,count:z.number().int().positive()}).nullable(),
}).nullable()
const request=z.strictObject({planId:z.uuid(),listSha256:list})
const outcome=z.discriminatedUnion('status',[
  z.strictObject({status:z.literal('changed')}),
  z.strictObject({status:z.literal('approved'),batchId:z.uuid(),approvedBy:z.uuid(),approvedAt:time,
    count:z.number().int().positive(),repeated:z.boolean()}),
])
export type SendReview=NonNullable<z.infer<typeof review>>

// Databasen kontrollerar att personen är superadmin i samma transaktion som läsningen och beslutet.
async function call(name:'ediel_grid_owner_send_review_v1'|'ediel_grid_owner_send_approve_v1',args:Record<string,string>) {
  const {data,error}=await supabaseService.rpc(name,args)
  if(error?.code==='55P03' || error?.code==='57014') throw Error('grid_owner_send_busy')
  if(error) throw Error('grid_owner_send_unavailable')
  return data as unknown
}

export async function readSendReview(actor:string) {
  return review.parse(await call('ediel_grid_owner_send_review_v1',{p_actor_user_id:z.uuid().parse(actor)}))
}

export async function approveSendReview(actor:string,input:unknown) {
  const {planId,listSha256}=request.parse(input)
  return outcome.parse(await call('ediel_grid_owner_send_approve_v1',{
    p_actor_user_id:z.uuid().parse(actor),p_plan_id:planId,p_list_sha256:listSha256,
  }))
}
