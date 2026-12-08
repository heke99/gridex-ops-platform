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
it('p4',()=>{
 writeFileSync(OUT,'')
 const z4=structuralOwnerSource('Z04')
 const h=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z25'"); run('Z04H (Z25) base',h,true)
 const c=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z24'"); run('Z04C (Z24) base',c,true)
 run('Z04L 302 = 210',rep(z4,"DTM+92:202610010000:203'","DTM+92:202610010000:203'DTM+90:202610010000:203'"))
 run('Z04L 302 != 210',rep(z4,"DTM+92:202610010000:203'","DTM+92:202610010000:203'DTM+90:202610020000:203'"))
 run('Z04L 302 bad date',rep(z4,"DTM+92:202610010000:203'","DTM+92:202610010000:203'DTM+90:202613020000:203'"))
 run('Z04L no 210',rep(z4,"DTM+92:202610010000:203'",""))
 run('Z04L no 214 (meter readings in UTILTS)',rep(z4,"CCI++Z02'CAV+:::1'",""))
 run('Z04L no 222',rep(z4,"CCI++Z12'CAV+:::D'",""))
 run('Z04L no 242',rep(z4,"CCI++Z14'CAV+:::L639Q:8716867000030'",""))
 run('Z04L no 260',rep(z4,"RFF+Z05:NET-1'",""))
 run('Z04L no 262',rep(z4,"NAD+Z02+11111:160:SVK'",""))
 run('Z04L no 213',rep(z4,"QTY+31:1000:KWH'",""))
 run('Z04L 208 wrong',rep(z4,'NAD+DO+54321:160','NAD+DO+99999:160'),true)
 run('Z04L 205 future',rep(z4,'DTM+137:202609171200:203','DTM+137:209909171200:203'))
 run('Z04L 313 missing',rep(z4,'BGM+Z04+BASE+9+AB','BGM+Z04+BASE+9'),true)
 run('Z04L 313 NA',rep(z4,'BGM+Z04+BASE+9+AB','BGM+Z04+BASE+9+NA'))
 run('Z04L 2 objects one bad',rep(z4,"NAD+Z02+11111:160:SVK'","NAD+Z02+11111:160:SVK'LIN+2++735123456789012352:::9'DTM+92:202610010000:203'DTM+354:15:806'QTY+31:1000:KWH'CCI++Z13'CAV+Z22'CCI++Z04'CAV+Z04'CCI++Z07'CAV+Z12'CCI++Z12'CAV+:::D'CCI++Z15'CAV+Z32'CCI++Z14'CAV+:::L639Q:8716867000030'CCI++Z16'CAV+:::101'CCI++Z02'CAV+:::1'CCI++Z05'CAV+:::6'RFF+MG:METER-2'RFF+Z05:NET-1'RFF+LI:'NAD+UD+CUSTOMER-2::89++Synthetic+Street+City++12345+SE'NAD+IT+735123456789012352::9+++Street+Town++12345+SE'NAD+Z02+11111:160:SVK'"),true)
 run('Z04L unknown 202 Z99',rep(z4,'BGM+Z04+BASE','BGM+Z99+BASE'),true)
 run('Z04L Z08 received (not impl)',rep(z4,'BGM+Z04+BASE','BGM+Z08+BASE'),true)
})
