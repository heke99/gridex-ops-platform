import {it,vi} from 'vitest'
import {appendFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { buildAperakDraft } from '@/lib/ediel/ack'
const OUT=process.env.OUTF!
const sum=(d:any)=>{const ap=d.responsePlan.find((p:any)=>p.family==='APERAK');const ct=d.responsePlan.find((p:any)=>p.family==='CONTRL');return `syn=${d.syntaxDecision} app=${d.applicationDecision} C=${ct?.outcome??'-'} A=${ap?ap.outcome:'-'} ${JSON.stringify((ap?.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode+'/'+(e.text??'')))} iss=${JSON.stringify(d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code).slice(0,3))}`}
const recount=(raw:string)=>{const s=raw.split("'");const h=s.findIndex(x=>x.trim().startsWith('UNH+'));const t=s.findIndex(x=>x.trim().startsWith('UNT+'));s[t]=s[t].replace(/UNT\+\d+/,'UNT+'+(t-h+1));return s.join("'")}
const run=(n:string,m:any,wire=false)=>{let o;try{const d=resolveCanonicalRuntimeDecision(m);o=sum(d);if(wire){const p=d.responsePlan.find((p:any)=>p.family==='APERAK');if(p){const w=buildAperakDraft({sourceMessage:m,outcome:p.outcome==='negative'?'negative':'positive',applicationErrors:p.applicationErrors}).rawPayload!;o+='\n   WIRE '+w.split("'").filter((s:string)=>/^(BGM|ERC|FTX|RFF|DTM)/.test(s)).join(' | ')}}}catch(e:any){o='THROW '+e.message};appendFileSync(OUT,n+' => '+o+'\n')}
const rep=(m:any,a:string|RegExp,b:string)=>{const r=m.raw_payload.replace(a,b);if(r===m.raw_payload)appendFileSync(OUT,'!!NOCHANGE '+a+'\n');return {...m,raw_payload:recount(r)}}
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
it('p5',()=>{
 writeFileSync(OUT,'')
 const z4=structuralOwnerSource('Z04')
 const z5={...z4,message_code:'Z05',raw_payload:recount(z4.raw_payload.replace('BGM+Z04+BASE','BGM+Z05+BASE').replace("DTM+92:202610010000:203'DTM+354:15:806'QTY+31:1000:KWH'","DTM+93:202610010000:203'").replace(/CCI\+\+Z04'CAV\+Z04'.*?RFF\+MG:METER-1'/,"RFF+MG:METER-1'"))}
 run('Z05L base',z5,true)
 const z5h=rep(z5,"CAV+Z22'","CAV+Z25'"); run('Z05H base',z5h)
 run('Z05H 226 blank',rep(z5h,'RFF+LI:CASE-1','RFF+LI:'))
 run('Z05L 226 blank',rep(z5,'RFF+LI:CASE-1','RFF+LI:'))
 const h=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z25'")
 run('Z04H 226 blank',rep(h,'RFF+LI:CASE-1','RFF+LI:'))
 run('Z04H 260 blank',rep(h,"RFF+Z05:NET-1'",""))
 const a=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z26'")
 run('Z04A no 210',rep(a,"DTM+92:202610010000:203'",""))
 run('Z04A 226 blank',rep(a,'RFF+LI:CASE-1','RFF+LI:'))
 // UTILTS E50
 const e=energyHandoffMessage('2026-11-05')
 const fx=(raw:string)=>{const l=raw.split('\n');const hh=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-hh+1}+1'`;return l.join('\n')}
 for(const [n,a2,b2] of [['E66 end<start','202607010000202607010015','202607010015202607010000'],['E66 end=start','202607010000202607010015','202607010000202607010000']] as const){
  const r:any=runUtiltsRuntimeForMessage({...e,raw_payload:fx(e.raw_payload!.replace(a2,b2))} as any,{referenceDate:'2026-11-05'})
  appendFileSync(OUT,n+' => '+JSON.stringify({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code+':'+(i.aperakErcCode??'')+'/'+(i.aperakFieldCode??'')+'/'+(i.utiltsErrCode??''))})+'\n')
 }
})
