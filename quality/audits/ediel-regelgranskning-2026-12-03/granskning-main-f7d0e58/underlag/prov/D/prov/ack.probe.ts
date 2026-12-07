import { appendFileSync } from 'node:fs'
const OUT='granskning2/D/prov/ut_ack.txt'
const log=(s:string)=>appendFileSync(OUT,s+'\n')
import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(() => { throw Error('NO_DB') }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { buildAckDraftForSource } from '@/lib/ediel/ack'
import { msg, object } from '@/__tests__/fixtures/prodat-prior-flow'
type P = readonly (string | readonly string[])[]
const map=(b:P[],f:(p:P,i:number)=>P|P[]|null)=>b.flatMap((p,i)=>{const r=f(p,i); return r===null?[]:Array.isArray(r[0])?r as P[]:[r as P]})
function show(label:string,m:any){
  let d:any
  try { d=resolveCanonicalRuntimeDecision(m) } catch(e:any){ log(`#### ${label}: THROW ${e.message}`); return }
  const ap=(d.responsePlan as any[]).find(p=>p.family==='APERAK')
  let wire='-'
  if(ap){ try{ const draft:any=buildAckDraftForSource({sourceMessage:m,ackFamily:'APERAK',outcome:ap.outcome,applicationErrors:ap.applicationErrors}); wire=String(draft.rawPayload).split("'").filter((s:string)=>/^(BGM|ERC|FTX|RFF)/.test(s)).join("'") }catch(e:any){ wire='BUILD-THROW '+e.message } }
  log(`#### ${label}: syntax=${d.syntaxDecision} app=${d.applicationDecision} plan=${JSON.stringify(d.responsePlan.map((p:any)=>p.family+':'+p.outcome))} errs=${JSON.stringify((ap?.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode))} issues=${JSON.stringify(d.issues.map((i:any)=>i.code).slice(0,5))}\n     WIRE ${wire}`)
}
it('ack', () => {
  const z=object('Z15','S17') as P[]
  show('A Z15V base', msg('Z15','S17'))
  const z2=object('Z15','S17','SECOND','2') as P[]
  const z2no325=map(z2,p=>p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='Z09'?null:p)
  show('B Z15V two LIN second missing 325', msg('Z15','S17','CASE-ALPHA',[...z,...z2no325] as any))
  const v=object('Z14','S17') as P[]; const v2=object('Z14','S17','SECOND','2') as P[]
  const v2no325=map(v2,p=>p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='Z09'?null:p)
  show('C Z14V base', msg('Z14','S17'))
  show('D Z14V two LIN second missing 325', msg('Z14','S17','CASE-ALPHA',[...v,...v2no325] as any))
  show('E Z15V +DTM+90 (302) period', msg('Z15','S17','CASE-ALPHA', map(z,p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?[['DTM',['90','202609010000','203']],p] as any:p) as any))
  const base=msg('Z15','S17')
  show('F Z15V 311 missing', {...base, raw_payload: base.raw_payload!.replace('23-DGI-PRODAT','')})
  show('G Z15V 311=23-DDQ-PRODAT', {...base, raw_payload: base.raw_payload!.replace('23-DGI-PRODAT','23-DDQ-PRODAT')})
  show('H Z15V 311=XX-DGI', {...base, raw_payload: base.raw_payload!.replace('23-DGI-PRODAT','99-DGI-PRODAT')})
  const z18base=msg('Z14','Z96'); show('I Z14N base', z18base)
  log('RAW15', base.raw_payload)
})
