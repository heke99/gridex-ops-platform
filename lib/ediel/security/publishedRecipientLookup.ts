import 'server-only'
import { createHash, X509Certificate } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'

const uuid=z.string().uuid()
const digest=z.string().regex(/^[a-f0-9]{64}$/)
const input=z.strictObject({
  companyId:uuid,routeId:uuid,receiverEdielId:z.string().regex(/^[0-9]{5}$/)
    .refine(id=>!['91100','91109','91999','65999'].includes(id)),
})
export type PublishedLookupInput=z.infer<typeof input>
const scope=input.extend({
  actorId:uuid,ownerId:uuid,planId:uuid,wire:digest,
  address:z.string().email().max(320).refine(v=>v===v.toLowerCase()),subaddress:z.string().min(1).nullable(),
  roots:z.array(z.strictObject({decisionId:uuid,version:z.enum(['v2','v3']),rootSha256:digest})).min(1).max(2),
})
const logged=z.strictObject({
  searchId:uuid,searchedAt:z.iso.datetime({offset:true}),result:z.enum(['found','not_found','failed','pending']),
  certificates:z.array(z.string().min(1).max(1048576)).max(16),
})
const grant=z.discriminatedUnion('search',[
  z.strictObject({search:z.literal(true),searchId:uuid}),logged.extend({search:z.literal(false)}),
])
const opened=z.strictObject({scope,answer:grant})
const confirmed=z.strictObject({scope,answer:logged})
export type DirectoryObservation={
  scope:z.infer<typeof scope>
  searchedAtMs:number
  directoryFingerprints:string[]
}
const flags={approved:false,sendAuthorized:false,registered:false} as const
const hold=(reason:'not_confirmed'|'no_directory_answer'|'unusable_set'|'source_changed')=>
  ({...flags,status:'held',reason} as const)

/** Trusted directory adapter only. The address and permission to search
 * originate in one transaction on the published route. No leaf is stored
 * outside the existing TR.15 search log, or returned to the caller. */
export async function runPublishedRecipientLookup(selected:PublishedLookupInput,
  consume:(address:string,claim:z.infer<typeof grant>)=>Promise<Buffer[]>,
  observe?:(record:DirectoryObservation)=>void) {
  try {
    const {companyId,routeId,receiverEdielId}=input.parse(selected)
    const guard=async()=>{
      const ctx=await requirePlatformAdminActionAccess()
      if(ctx.isAdmin!==true||ctx.isPlatformAdmin!==true||ctx.companyId!==companyId) throw Error()
      return uuid.parse(ctx.userId)
    }
    const actor=await guard()
    const lookup=async (existing:string|null)=>{
      const {data,error}=await supabaseService.rpc('ediel_registry_recipient_lookup_v1',{
        p_actor_user_id:actor,p_company_id:companyId,p_route_id:routeId,p_receiver:receiverEdielId,p_existing:existing,
      })
      if(error) throw Error()
      return data
    }
    const first=opened.parse(await lookup(null))
    const {scope,answer}=first
    if(scope.companyId!==companyId||scope.routeId!==routeId||scope.receiverEdielId!==receiverEdielId||
       new Set(scope.roots.map(r=>r.version)).size!==scope.roots.length||
       new Set(scope.roots.map(r=>r.rootSha256)).size!==scope.roots.length) return hold('source_changed')
    const raw=await consume(scope.address,answer)
    if(await guard()!==actor) return hold('source_changed')
    const last=confirmed.parse(await lookup(answer.searchId))
    if(!isDeepStrictEqual(last.scope,scope)||last.answer.searchId!==answer.searchId||
      !isDeepStrictEqual(last.answer.certificates,raw.map(b=>b.toString('base64')))) return hold('source_changed')
    // A negative public result can never authorize plaintext or prove there
    // are no certificates elsewhere in the actor or recipient inventories.
    if(last.answer.result==='not_found'&&raw.length===0) return hold('no_directory_answer')
    if(last.answer.result!=='found'||!raw.length||new Set(last.answer.certificates).size!==raw.length) return hold('unusable_set')
    for(const der of raw) {
      const cert=new X509Certificate(der)
      if(!cert.raw.equals(der)||cert.ca||!cert.checkEmail(scope.address,{subject:'always'})) return hold('unusable_set')
    }
    // Candidate evidence still requires 79269, all exact actor rows and
    // successful PKIX. A search result is never itself an identity binding.
    const searchedAtMs=Date.parse(last.answer.searchedAt)
    const age=Date.now()-searchedAtMs
    if(!Number.isFinite(age)||age<0||age>=3600000) return hold('source_changed')
    observe?.({scope,searchedAtMs,directoryFingerprints:raw.map(b=>createHash('sha256').update(b).digest('hex'))})
    return {...flags,status:'logged',count:raw.length} as const
  } catch(error) {
    if(error instanceof Error && error.message==='registry_directory_no_confirmed_answer') return hold('no_directory_answer')
    if(error instanceof Error && error.message==='registry_directory_unusable_set') return hold('unusable_set')
    return hold('not_confirmed')
  }
}
