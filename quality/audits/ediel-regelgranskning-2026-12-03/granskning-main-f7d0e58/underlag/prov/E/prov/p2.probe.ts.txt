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
it('p2',()=>{
 writeFileSync(OUT,'')
 const z4=structuralOwnerSource('Z04'); const Z4=(n:string,m:any)=>run('Z04L '+n,m)
 Z4('307 T9',rep(z4,"CCI++Z07'CAV+Z12'","CCI++Z07'CAV+Z12'CCI++Z08'CAV+T9'"))
 Z4('303 FTX after DTM354',rep(z4,"DTM+354:15:806'","DTM+354:15:806'FTX+AAI+++Fritext anl'"))
 Z4('303 FTX after DTM92',rep(z4,"DTM+92:202610010000:203'","DTM+92:202610010000:203'FTX+AAI+++Fritext anl'"))
 const a=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z26'"); run('Z04A base',a,true)
 run('Z04A 209 blank',rep(a,'LIN+1++735123456789012345:::9','LIN+1++:::9'),true)
 run('Z04A 209 absent',rep(a,'LIN+1++735123456789012345:::9','LIN+1'),true)
 const d=rep(z4,"CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z70'"); run('Z04D base',d)
 run('Z04D 209 blank',rep(d,'LIN+1++735123456789012345:::9','LIN+1++:::9'))
 Z4('209 agency 89 non-numeric',rep(z4,'LIN+1++735123456789012345:::9','LIN+1++ABC-123:::89'))
 Z4('210 2027-12 (14+ mån)',rep(z4,'DTM+92:202610010000:203','DTM+92:202801010000:203'))
 Z4('310 in Z04 (forbidden -)',rep(z4,"CCI++Z07'CAV+Z12'","CCI++Z07'CAV+Z12'CCI++Z17'CAV+Z41'"))
})
