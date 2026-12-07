import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { source, head } from '@/__tests__/fixtures/prodat-identity'
const UD:Parts=['NAD','UD',['199001011234','SE2','260'],'','Kund','Gatan 1','Staden','','12345','SE']
const IT:Parts=['NAD','IT',['735123456789012345','','9'],'','','Gatan 1','Staden','','12345','SE']
const BRP:Parts=['NAD','Z02',['22222','160','SVK'],'','','','','','','SE']
const z4:Parts[]=[line('1','735123456789012345',undefined,'9'),['DTM',['92','202701010000','203']],['DTM',['354','15','806']],['QTY',['31','5000','KWH']],...characteristic('Z04','Z04'),...characteristic('Z07','Z11'),['CCI','','Z12'],['CAV',['','','','D']],...characteristic('Z13','Z22'),['CCI','','Z14'],['CAV',['','','','L639Q']],...characteristic('Z15','Z32'),['RFF',['MG','METER-1']],['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],UD,IT,BRP]
const c:Parts[]=[line('1','735123456789012345',undefined,'9'),['DTM',['93','202701010000','203']],...characteristic('Z13','Z24'),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],UD,IT,BRP]
function msg(code:string,b:Parts[],app?:string|null){
  let w=raw([...head(),...b],code).replace("+S+R+","+12345:ZZ+54321:ZZ+")
  if(app!==undefined)w=w.replace('+23-DDQ-PRODAT',app===null?'':'+'+app)
  return {...source(w,code),company_id:'00000000-0000-4000-8000-000000000010',status:'received' as const,message_version:'E2SE6A'}
}
function show(label:string,m:any){ const d:any=resolveCanonicalRuntimeDecision(m); const s=JSON.stringify(d,(k,v)=>k==='policy'||k==='rulebook'?undefined:v); process.stdout.write(`#### ${label}: ${s.slice(0,1500)}\n`) }
it('p3',()=>{
  show('Z04L 212 dubbel', msg('Z04',[...z4.slice(0,2),['DTM',['51','202612060000','203']],['DTM',['51','202612070000','203']],...z4.slice(2)]))
  show('Z05C 311 missing', msg('Z05',c,null))
})
