import {describe,it,vi} from 'vitest'
import {appendFileSync,writeFileSync} from 'node:fs'
const OUT='granskning2/C1a/prov/out.txt'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, qty, type Parts } from './fixtures/prodat-register'
import { head, source } from './fixtures/prodat-identity'
function sum(d:any){return JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,p.bgm,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber])}).slice(0,700)}
const UD:Parts=['NAD','UD',['197001011234','SE2','260'],'','Anna Andersson','Storgatan 1','Stockholm','','11122','SE']
const IT:Parts=['NAD','IT',['735999000000000001','','9'],'','','Storgatan 1','Stockholm','','11122','SE']
const msg=(code:string,body:Parts[],subtype:string,ack='AB')=>{let w=raw(body,code).replace('+S+R+','+12345:14+54321:14+');w=w.replace(`BGM+${code}+D+9+AB`,ack===''?`BGM+${code}+D+9`:`BGM+${code}+D+9+${ack}`);const s=source(w,code);return {...s,parsed_payload:{subtype}} as any}
const z02=(extra:Parts[]=[],reason='Z22')=>[...head(),line('1','735999000000000001',undefined,'9'),...characteristic('Z04','Z04'),...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],...extra,UD,IT] as Parts[]
const z05=(extra:Parts[]=[],reason='Z22')=>[...head(),line('1','735999000000000001',undefined,'9'),['DTM',['93','202611010000','203']],...characteristic('Z13',reason),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],...extra,UD,IT,['NAD','Z02',['11111','160','SVK']]] as Parts[]
describe('c1a',()=>{it('x',()=>{
 const fix=(m:any)=>{const r:string=m.raw_payload;const segs=r.split("'");const h=segs.findIndex(x=>x.startsWith('UNH'));const t=segs.findIndex(x=>x.startsWith('UNT'));if(h<0||t<0)return m;segs[t]=segs[t].replace(/^UNT\+\d+/,'UNT+'+(t-h+1));return {...m,raw_payload:segs.join("'")}}
 const out=(n:string,m0:any)=>{const m=fix(m0);try{appendFileSync(OUT,n+' '+sum(resolveCanonicalRuntimeDecision(m))+'\n')}catch(e:any){appendFileSync(OUT,n+' THROW '+e.message+'\n')}}
 out('Z04L-base',structuralOwnerSource('Z04'))
 const full=(n:string,m0:any)=>{const m=fix(m0);const d:any=resolveCanonicalRuntimeDecision(m);appendFileSync(OUT,n+' FULL '+JSON.stringify(d.responsePlan).slice(0,1500)+'\n')}
 full('Z04L-LIN-seq2-full',{...structuralOwnerSource('Z04'),raw_payload:structuralOwnerSource('Z04').raw_payload!.replace('LIN+1++','LIN+2++')})
 full('Z04L-base-full',structuralOwnerSource('Z04'))
 const b=structuralOwnerSource('Z04')
 out('Z04L-2xCCI223',{...b,raw_payload:b.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z22'CCI++Z13'CAV+Z22'")})
 out('Z04L-2xCCI223diff',{...b,raw_payload:b.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z22'CCI++Z13'CAV+Z23'")})
 out('Z04L-2xDTM92',{...b,raw_payload:b.raw_payload!.replace("DTM+92:202610010000:203'","DTM+92:202610010000:203'DTM+92:202610020000:203'")})
 out('Z04L-2xLIdiff',{...b,raw_payload:b.raw_payload!.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'RFF+LI:CASE-9'")})
 out('Z04L-2xLIsame',{...b,raw_payload:b.raw_payload!.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'RFF+LI:CASE-1'")})
 out('Z04L-no226',{...b,raw_payload:b.raw_payload!.replace("RFF+LI:CASE-1'","")})
 out('Z04L-no260',{...b,raw_payload:b.raw_payload!.replace("RFF+Z05:NET-1'","")})
 out('Z04L-no262',{...b,raw_payload:b.raw_payload!.replace(/NAD\+Z02[^']*'/,"")})
 out('Z04L-no217',{...b,raw_payload:b.raw_payload!.replace("CCI++Z04'CAV+Z04'","")})
 out('Z04L-217Z99',{...b,raw_payload:b.raw_payload!.replace("CCI++Z04'CAV+Z04'","CCI++Z04'CAV+Z99'")})
 out('Z04L-212extra',{...b,raw_payload:b.raw_payload!.replace("DTM+354","DTM+51:202610010000:203'DTM+354")})
 out('Z04L-212bad',{...b,raw_payload:b.raw_payload!.replace("DTM+354","DTM+51:20261301:203'DTM+354")})
 appendFileSync(OUT,'RAWZ04 '+b.raw_payload+'\n')
 const z4=structuralOwnerSource('Z04')
 out('Z04L-223missing',{...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","")})
 out('Z04L-223=Z99',{...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z99'")})
 out('Z04L-223=Z23',{...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z23'")})
 out('Z04L-2xLI',{...z4,raw_payload:z4.raw_payload!.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'RFF+LI:CASE-2'")})
 out('Z04L-NA',{...z4,raw_payload:z4.raw_payload!.replace("+9+AB'","+9+NA'")})
 out('Z04L-211extra',{...z4,raw_payload:z4.raw_payload!.replace("DTM+354","DTM+93:202612010000:203'DTM+354")})
 out('Z04L-260-4ch',{...z4,raw_payload:z4.raw_payload!.replace("RFF+Z05:NET-1'","RFF+Z05:ABCD'")})
 out('Z04L-226-36ch',{...z4,raw_payload:z4.raw_payload!.replace("RFF+LI:CASE-1'","RFF+LI:"+'X'.repeat(36)+"'")})
 out('Z04L-508missing',{...z4,raw_payload:z4.raw_payload!.replace("DTM+354:15:806'","")})
 out('Z04L-508=0',{...z4,raw_payload:z4.raw_payload!.replace("DTM+354:15:806'","DTM+354:0:806'")})
 out('Z04L-210missing',{...z4,raw_payload:z4.raw_payload!.replace("DTM+92:202610010000:203'","")})
 out('Z04L-LIN-seq2',{...z4,raw_payload:z4.raw_payload!.replace("LIN+1++","LIN+2++")})
 out('Z04L-2xCAV',{...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z22'CAV+Z22'")})
 out('Z02L-base',msg('Z02',z02(),'L'))
 out('Z02LK-base',msg('Z02',z02([],'Z23'),'LK'))
 out('Z02L-extras',msg('Z02',z02([['DTM',['92','202610010000','203']],['DTM',['93','202610010000','203']],['DTM',['354','15','806']],['RFF',['ANJ','AGR']],['RFF',['MG','M1']],['RFF',['Z09','P1']],['NAD','Z02',['11111','160','SVK']]]),'L'))
 out('Z02L-NA',msg('Z02',z02(),'L','NA'))
 out('Z02L-313missing',msg('Z02',z02(),'L',''))
 out('Z02L-noLI',msg('Z02',z02().filter(p=>!(p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='LI')),'L'))
 out('Z02L-no260',msg('Z02',z02().filter(p=>!(p[0]==='RFF'&&Array.isArray(p[1])&&p[1][0]==='Z05')),'L'))
 out('Z02L-no217',msg('Z02',[...head(),line('1','735999000000000001',undefined,'9'),...characteristic('Z13','Z22'),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],UD,IT],'L'))
 out('Z02L-SE2-badcheck',msg('Z02',z02().map(p=>p===UD?['NAD','UD',['197001011235','SE2','260'],'','Anna','Gatan','Stad','','11122','SE'] as Parts:p),'L'))
 out('Z05L-base',msg('Z05',z05(),'L'))
 out('Z05LK-base',msg('Z05',z05([],'Z23'),'LK'))
 out('Z05L-210extra',msg('Z05',z05([['DTM',['92','202610010000','203']]]),'L'))
 out('Z05L-no211',msg('Z05',z05().filter(p=>!(p[0]==='DTM')),'L'))
 out('Z05L-no262',msg('Z05',z05().filter(p=>!(p[0]==='NAD'&&p[1]==='Z02')),'L'))
 out('Z05C-base',msg('Z05',z05([],'Z24'),'C'))
})})
