import {it,vi} from 'vitest'
import fs from 'node:fs'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {buildAperakDraft} from '@/lib/ediel/ack'
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator'
import {raw} from '<WT>/__tests__/fixtures/prodat-register'
import {source,z10} from '<WT>/__tests__/fixtures/prodat-identity'
import {recountEdifactUnt} from '<WT>/__tests__/helpers/recountEdifactUnt'
const OUT='<JMF>/fp/v1/probe/ver.out.txt'
const out:string[]=[]
const syn=(name:string,p:string)=>{const m=source(p,'Z10');const r=validateEdifactSyntax({...m,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null} as any);out.push('SYN '+name+' ok='+r.ok+' '+r.issues.filter(i=>i.severity==='error').map(i=>i.code).join(','))}
const run=(name:string,p:string)=>{const m=source(p,'Z10')
 try{const d=resolveCanonicalRuntimeDecision(m);const pl=d.responsePlan.find((x:any)=>x.family==='APERAK')
  out.push('RUN '+name+' app='+d.applicationDecision+' syn='+d.syntaxDecision+' plan='+JSON.stringify(pl?{o:pl.outcome,e:(pl.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.text])}:null))
  if(pl){try{const w=buildAperakDraft({sourceMessage:m,outcome:pl.outcome==='negative'?'negative':'positive',applicationErrors:pl.applicationErrors}).rawPayload!;out.push('   WIRE '+w.split("'").filter((s:string)=>/^(UNH|BGM|DTM|ERC|FTX)/.test(s)).join(' | '))}catch(e){out.push('   BUILD THROW '+(e as Error).message)}}
 }catch(e){out.push('RUN '+name+' THROW '+(e as Error).message)}}
it('v1 ver',()=>{
 const base=raw(z10(),'Z10')
 out.push(base)
 run('E2SE5A',base.replace('E2SE6A','E2SE5A'))
 run('E2SE7A',base.replace('E2SE6A','E2SE7A'))
 syn('E2SE5A',base.replace('E2SE6A','E2SE5A'))
 syn('E2SE7A',base.replace('E2SE6A','E2SE7A'))
 fs.writeFileSync(OUT,out.join('\n'))
})
