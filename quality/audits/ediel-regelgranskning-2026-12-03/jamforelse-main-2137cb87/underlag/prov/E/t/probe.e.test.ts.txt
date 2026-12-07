import {it,vi} from 'vitest'
import fs from 'node:fs'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {buildAperakDraft} from '@/lib/ediel/ack'
import { msg, object } from '<WT>/__tests__/fixtures/prodat-prior-flow'
import {raw} from '<WT>/__tests__/fixtures/prodat-register'
import {source,z10} from '<WT>/__tests__/fixtures/prodat-identity'
import {recountEdifactUnt} from '<WT>/__tests__/helpers/recountEdifactUnt'
const out:string[]=[]
const run=(name:string,m:any)=>{
 try{const d=resolveCanonicalRuntimeDecision(m);const p=d.responsePlan.find((p:any)=>p.family==='APERAK')
  out.push(name+' app='+d.applicationDecision+' plan='+JSON.stringify(p?{o:p.outcome,e:(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.text])}:null)+' issues='+d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code).slice(0,4).join(','))
  if(p){try{const w=buildAperakDraft({sourceMessage:m,outcome:p.outcome==='negative'?'negative':'positive',applicationErrors:p.applicationErrors}).rawPayload!;out.push('   WIRE '+w.split("'").filter((s:string)=>/^(BGM|ERC|FTX|RFF)/.test(s)).join(' | '))}catch(e){out.push('   BUILD THROW '+(e as Error).message)}}
 }catch(e){out.push(name+' THROW '+(e as Error).message)}
}
const sub=(m:any,a:string,b:string)=>({...m,raw_payload:m.raw_payload.replace(a,b)})
it('p',()=>{
 const base=msg('Z15','S17','CASE-ALPHA')
 out.push(base.raw_payload)
 run('z10no223',source(recountEdifactUnt(raw(z10(),'Z10').replace("CCI++Z13'CAV+E58'",'')),'Z10'))
 run('z15no223',{...base,raw_payload:recountEdifactUnt(base.raw_payload.replace("CCI++Z13'CAV+S17'",''))})
 run('z15badUD',sub(base,'NAD+UD+001::89','NAD+UD+001:BAD:89'))
 run('z15no227',sub(base,'NAD+UD+001::89++Synthetic+++++SE','NAD+UD+++Synthetic+++++SE'))
 run('322bad',sub(base,'CAV+A75','CAV+A99'))
 run('324bad',sub(base,'CAV+B77','CAV+B99'))
 fs.writeFileSync('<JMF>/E/t/out.txt',out.join('\n'))
})
