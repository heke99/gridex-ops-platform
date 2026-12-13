// ediel-defect: steg 8 (länkläsning skild från länkskrivning)
// Reading the canonical UTILTS links writes nothing; the separate persist step
// writes exactly the row the combined link caller writes.
import {beforeEach,expect,it,vi} from 'vitest'
const db=vi.hoisted(()=>({rows:{} as Record<string,Array<Record<string,unknown>>>,links:[] as Array<Record<string,unknown>>}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:(table:string)=>{
 const filters:Array<(r:Record<string,unknown>)=>boolean>=[]
 const rows=()=>(db.rows[table]??[]).filter(r=>filters.every(f=>f(r)))
 const q:Record<string,unknown>={}
 Object.assign(q,{select:()=>q,order:()=>q,or:()=>q,
  eq:(c:string,v:unknown)=>{filters.push(r=>r[c]===v);return q},
  in:(c:string,v:unknown[])=>{filters.push(r=>v.includes(r[c]));return q},
  limit:async(n:number)=>({data:rows().slice(0,n),error:null}),
  maybeSingle:async()=>({data:rows()[0]??null,error:null})})
 return q}}}))
vi.mock('@/lib/ediel/db',async(orig)=>({...(await orig<object>()),linkEdielMessage:async(p:Record<string,unknown>)=>{db.links.push(p)}}))
import {linkInboundUtiltsMessageCanonically,persistUtiltsSourceLink,readInboundUtiltsCanonicalLinks} from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type {EdielMessageRow} from '@/lib/ediel/types'

const message={id:'m1',company_id:'c1',direction:'inbound',message_family:'UTILTS',message_code:'E30',metering_point_id:null,
 grid_owner_data_request_id:null,external_reference:null,transaction_reference:null,
 parsed_payload:{references:{TN:['OWN']}}} as unknown as EdielMessageRow
const transactionMatches=[{meteringPointId:'mp-own',externalMeteringPointId:'735999000000000001'}] as never
beforeEach(()=>{db.links=[];db.rows={grid_owner_data_requests:[
 {id:'req-own',company_id:'c1',external_reference:'OWN',metering_point_id:'mp-own'}]}})

it('reading the canonical links writes no source link',async()=>{
 const links=await readInboundUtiltsCanonicalLinks({actorUserId:'u',message,transactionMatches})
 expect(links.meteringPointId).toBe('mp-own')
 expect(links.matchedDataRequest?.id).toBe('req-own')
 expect(db.links).toEqual([])
})
it('persisting the read links writes the same row as the combined caller',async()=>{
 const links=await readInboundUtiltsCanonicalLinks({actorUserId:'u',message,transactionMatches})
 await persistUtiltsSourceLink({actorUserId:'u',message,links})
 const separate=db.links.splice(0)
 const combined=await linkInboundUtiltsMessageCanonically({actorUserId:'u',message,transactionMatches})
 expect(combined).toEqual(links)
 expect(separate).toHaveLength(1)
 expect(db.links).toEqual(separate)
 expect(separate[0]).toMatchObject({edielMessageId:'m1',gridOwnerDataRequestId:'req-own',meteringPointId:'mp-own'})
})
it('the combined caller can defer the write',async()=>{
 await linkInboundUtiltsMessageCanonically({actorUserId:'u',message,transactionMatches,persistSourceLink:false})
 expect(db.links).toEqual([])
})
