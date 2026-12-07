import { appendFileSync } from 'node:fs'
const OUT='granskning2/D/prov/ut_flow.txt'
const log=(s:string)=>appendFileSync(OUT,s+'\n')
import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(() => { throw Error('NO_DB') }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { buildAckDraftForSource } from '@/lib/ediel/ack'
import { assessPriorPermissionFlow } from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { msg, object, prior, scopeRecords } from '@/__tests__/fixtures/prodat-prior-flow'
type P = readonly (string | readonly string[])[]
const map=(b:P[],f:(p:P,i:number)=>P|P[]|null)=>b.flatMap((p,i)=>{const r=f(p,i); return r===null?[]:Array.isArray(r[0])?r as P[]:[r as P]})
function show(label:string,m:any){
  const d:any=resolveCanonicalRuntimeDecision(m); const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK')
  log(`#### ${label}: app=${d.applicationDecision} plan=${JSON.stringify(d.responsePlan.map((p:any)=>p.family+':'+p.outcome))} errs=${JSON.stringify((ap?.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode))} issues=${JSON.stringify(d.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>i.code).slice(0,6))}`)
  return {d,ap}
}
it('flow', () => {
  // 1. Z15V with 327 as period (format 719)
  const z=object('Z15','S17') as P[]
  show('Z15V 327 period 719', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?['DTM',['164','202610010000202610310000','719']]:p) as any))
  // 2. Prior permission flow
  const recs=scopeRecords()
  const z14=msg('Z14','S17','CASE-ALPHA'); (z14 as any).id='00000000-0000-4000-8000-000000000001'; (z14 as any).direction='inbound'; (z14 as any).environment='test'
  const z13=prior('Z13','CASE-ALPHA',{environment:'test'} as any)
  const ok=assessPriorPermissionFlow(z14 as any,recs as any,[z13 as any])
  log(`#### prior Z14V LI match: kind=${ok.kind} reason=${ok.reason} objs=${JSON.stringify(ok.objects.map((o:any)=>o.kind+':'+(o.reason??'')))}`)
  const z14wrong=msg('Z14','S17','OTHER-LI'); Object.assign(z14wrong,{id:'00000000-0000-4000-8000-000000000001',direction:'inbound',environment:'test'})
  const bad=assessPriorPermissionFlow(z14wrong as any,recs as any,[z13 as any])
  log(`#### prior Z14V LI wrong: kind=${bad.kind} reason=${bad.reason} objs=${JSON.stringify(bad.objects.map((o:any)=>o.kind+':'+(o.reason??'')))}`)
  const z15=msg('Z15','S17','CASE-ALPHA'); Object.assign(z15,{id:'00000000-0000-4000-8000-000000000001',direction:'inbound',environment:'test'})
  const z18=prior('Z18','CASE-ALPHA',{environment:'test',message_code:'Z18'} as any)
  const z15a=assessPriorPermissionFlow(z15 as any,recs as any,[z18 as any])
  log(`#### prior Z15V with own Z18: kind=${z15a.kind} reason=${z15a.reason} objs=${JSON.stringify(z15a.objects.map((o:any)=>o.kind+':'+(o.reason??'')))}`)
  const z15b=assessPriorPermissionFlow(z15 as any,recs as any,[])
  log(`#### prior Z15V no own Z18 (unknown object/party): kind=${z15b.kind} reason=${z15b.reason} objs=${JSON.stringify(z15b.objects.map((o:any)=>o.kind+':'+(o.reason??'')))}`)
  // other tenant candidate ignored
  const foreign=prior('Z13','CASE-ALPHA',{environment:'test',company_id:'00000000-0000-4000-8000-000000000099'} as any)
  const f=assessPriorPermissionFlow(z14 as any,recs as any,[foreign as any])
  log(`#### prior Z14V only foreign-tenant Z13: kind=${f.kind} reason=${f.reason}`)
  // 3. inbound APERAK classification
  const base={messageFamily:'APERAK',messageCode:null,applicationReference:'23-DGI-PRODAT',messageTypeVersion:'APERAK:D:96A:UN:E2SE6A',references:{}} as any
  for (const [fn,ercs] of [['34',['100']],['34',['43']],['27',['100']],['27',['42']],['34',['100','41']]] as [string,string[]][]) {
    const c=classifyCanonicalInboundAck({...base,messageFunctionCode:fn,errorCodes:ercs})
    log(`#### classify APERAK BGM ${fn} ERC ${ercs}: outcome=${c.outcome} reason=${c.reason} profile=${c.profile}`)
  }
  // 4. inbound APERAK runtime guide: build a real APERAK and mutate
  const src=msg('Z15','S17')
  const d:any=resolveCanonicalRuntimeDecision(src); const ap=d.responsePlan.find((p:any)=>p.family==='APERAK')
  const draft:any=buildAckDraftForSource({sourceMessage:src,ackFamily:'APERAK',outcome:ap.outcome,applicationErrors:ap.applicationErrors})
  const raw=String(draft.rawPayload)
  const asIn=(r:string)=>({...src,id:'00000000-0000-4000-8000-000000000003',raw_payload:r,message_family:'APERAK',message_code:'',direction:'inbound'})
  show('inbound APERAK positive', asIn(raw))
  show('inbound APERAK ERC43', asIn(raw.replace('ERC+100::260','ERC+43::260')))
  show('inbound APERAK BGM27+ERC100', asIn(raw.replace("BGM+++34'","BGM+++27'")))
})
