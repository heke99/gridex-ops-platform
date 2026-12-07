import {createHash} from 'node:crypto'
import {it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
import type {EdielMessageRow} from '@/lib/ediel/types'
const database=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),stored:null as unknown}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:database}))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import {readSourceQualifiedProdatBilateralCapability} from '@/lib/ediel/core/prodatBilateralSourceCapability'
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {guideOrderedFixtureRaw} from './helpers/prodatGuideOrderedFixture'
import {characteristic,line,qty,type Parts} from '__tests__/fixtures/prodat-register'
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const points=['735123456789012344','735123456789012351']
const m=(f:'214'|'218'|'259')=>characteristic(({214:'Z02',218:'Z05',259:'Z16'} as const)[f],({214:'1',218:'6',259:'111'} as const)[f],3)
function obj(point:string,i:number,o:any={}):Parts[]{
 const reason:Parts[]=o.parts223?o.parts223.reduce((a:Parts[],s:string)=>{const [t,...r]=s.split('+');a.push([t,...r.map((x:string)=>x.includes(':')?x.split(':'):x)] as any);return a},[]):characteristic('Z13',o.reason??'Z70')
 return [line(String(i+1),point,undefined,'9'),...(o.start===null?[]:[['DTM',o.start?o.start.split(':').length===2?['92',...o.start.split(':')]:['92',o.start,'203']:['92','202610150000','203']]] as Parts[]),...(o.length===null?[]:[['DTM',['354','15','806']]] as Parts[]),qty('1000'),
  ...reason,...characteristic('Z04','Z04'),...characteristic('Z07','Z12'),...characteristic('Z12','D',3),...characteristic('Z15','Z32'),...characteristic('Z14','L641Q',3),
  ...m('214'),...m('218'),...m('259'),['RFF',['MG','METER-'+point]],['RFF',['Z05','TES']],...(o.li===null?[]:[['RFF',['LI','OWN-'+(i+1)]]] as Parts[]),
  ...(o.linked===null?[]:[['RFF',['Z07',o.linked??'735123456789012368']]] as Parts[]),...(o.secondLinked?[['RFF',['Z07',o.secondLinked]]] as Parts[]:[]),
  ['NAD','UD',['199001011234','SE2','260'],'','Synthetic Customer','Street','City','','12345','SE'],['NAD','IT',[point,'','9'],'','','Street','City','','12345','SE'],['NAD','Z02',['99876','160','SVK']]]
}
async function run(label:string,objs:any[],tweak:(raw:string)=>string=r=>r,code='Z04'){
 const body:Parts[]=[['NAD','FR',['54321','160','SVK'],'','','','','','','SE'],['NAD','DO',['12345','160','SVK'],'','','','','','','SE'],...objs.flatMap((o,i)=>obj(o.point===null?'':(o.point??points[i]),i,o))]
 let raw=guideOrderedFixtureRaw(body,'Z04').replace('+S+R+','+54321:14+12345:14+').replace("+23-DDQ-PRODAT'","+23-DDQ-PRODAT++1++1'")
 raw=tweak(raw)
 const payloadHash=createHash('sha256').update(raw).digest('hex')
 const context={version:1,contextOrigin:'database_insert',sourceMessageId:id(1),companyId:id(2),environment:'test',messageCode:code,payloadHash,sourceReceivedAt:'2026-10-01T12:01:00Z',capturedAt:'2026-10-01T12:01:00Z'}
 const row={id:id(1),company_id:id(2),environment:'test',direction:'inbound',message_standard:'edifact',message_family:'PRODAT',message_code:code,message_version:'E2SE6A',application_reference:'23-DDQ-PRODAT',raw_payload:raw,
  message_created_at:'2026-09-17T11:00:00Z',message_received_at:context.sourceReceivedAt,created_at:context.sourceReceivedAt,execution_context_snapshot:{receivedProdatContext:context},parsed_payload:{},validation_report:{}} as unknown as EdielMessageRow
 const receipt={version:1,owner:'immutable-regulated-supply-ground-v1',companyId:row.company_id,environment:row.environment,sourceMessageId:row.id,sourcePayloadHash:payloadHash,messageCode:'Z04',subtype:'D',
  objects:objs.map((o,i)=>({objectId:points[i],identityAgency:'9',firstLineIndex:i,lineItemReference:'OWN-'+(i+1),profileVersionId:id(i+3),process:'production_receipt_obligation',sourceHash:'a'.repeat(64),sourceGrammarHash:'b'.repeat(64)}))}
 database.stored=structuredClone(row);database.rpc.mockResolvedValueOnce({data:receipt,error:null})
 let cap:any=null,capErr='';try{cap=await readSourceQualifiedProdatBilateralCapability(row)}catch(e:any){capErr=e.message}
 const d:any=resolveCanonicalRuntimeDecision(row,{prodatSourceCapability:cap??undefined} as any)
 return {label,cap:!!cap,capErr:capErr.slice(0,120),s:d.syntaxDecision,a:d.applicationDecision,sub:d.policy?.subtype,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')+':'+String(i.description).slice(0,80)).slice(0,4)}
}
it('z04d',async()=>{
 database.from.mockImplementation(()=>{const q:any={select:vi.fn(),eq:vi.fn(),single:vi.fn(),maybeSingle:vi.fn()};q.select.mockReturnValue(q);q.eq.mockReturnValue(q);q.single.mockImplementation(async()=>({data:database.stored,error:null}));q.maybeSingle.mockImplementation(async()=>({data:database.stored,error:null}));return q})
 const R:any[]=[]
 R.push(await run('V17-Z04D-VID-GILTIG',[{}]))
 R.push(await run('V17-Z04D-FORM-217-TVA-CAV',[{}],r=>r.replace("CCI++Z04'CAV+Z04'","CCI++Z04'CAV+Z04'CAV+Z04'").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+1))))
 R.push(await run('V17-Z04D-FORM-242-TVA-CAV',[{}],r=>r.replace("CCI++Z14'CAV+:::L641Q'","CCI++Z14'CAV+:::L641Q'CAV+:::L641Q'").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+1))))
 R.push(await run('V17-Z04D-FORM-254-TVA-CAV',[{}],r=>r.replace("CCI++Z15'CAV+Z32'","CCI++Z15'CAV+Z32'CAV+Z32'").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+1))))
 R.push(await run('V17-Z04D-508-SAKNAS',[{length:null}]))
 R.push(await run('V17-Z04D-210-SAKNAS',[{start:null}]))
 R.push(await run('V17-Z04D-210-KALENDERFEL',[{start:'202602300000:203'}]))
 R.push(await run('V17-Z04D-319-SAKNAS',[{linked:null}]))
 R.push(await run('V17-Z04D-319-TVA',[{secondLinked:'735999999999999968'}]))
 R.push(await run('V17-Z04D-209-SAKNAS',[{point:null}]))
 R.push(await run('V17-Z04D-LI-SAKNAS',[{li:null}]))
 R.push(await run('V17-Z04D-319-SAMMA-SOM-209',[{linked:points[0]}]))
 R.push(await run('V17-Z04D-OBJEKT-ANDRA-319-SAKNAS',[{},{linked:null}]))
 R.push(await run('V17-Z04D-313-NA',[{}],r=>r.replace(/(BGM\+Z04\+[^']*)\+AB'/,'$1+NA\'')))
 R.push(await run('V17-Z04D-313-XX',[{}],r=>r.replace(/(BGM\+Z04\+[^']*)\+AB'/,'$1+XX\'')))
 R.push(await run('V17-Z04D-313-SAKNAS',[{}],r=>r.replace(/(BGM\+Z04\+[^']*)\+AB'/,'$1\'')))
 R.push(await run('V17-Z04D-RUTT-FEL-FYSISK-DGI',[{}],r=>r.replace('23-DDQ-PRODAT','23-DGI-PRODAT')))
 R.push(await run('V17-Z04D-RUTT-FEL-FYSISK-GAS',[{}],r=>r.replace('23-DDQ-PRODAT','27-DDQ-PRODAT')))
 R.push(await run('V17-Z04D-223-ALIAS-D',[{reason:'D'}]))
 R.push(await run('V17-Z04D-223-DUBBEL',[{}],r=>r.replace("CCI++Z13'CAV+Z70'","CCI++Z13'CAV+Z70'CCI++Z13'CAV+Z22'").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+2))))
 R.push(await run('V17-Z04D-TYP-FEL-FYSISK-Z09',[{}],r=>r.replace('BGM+Z04+','BGM+Z09+'),'Z09'))
 R.push(await run('V17-Z04D-TYP-KOMPOSITSKRIVEN-BGM',[{}],r=>r.replace('BGM+Z04+','BGM+Z04D+')))
 R.push(await run('V17-Z04D-KALLA-UTAN-SYNTETISK-AVL-FLAGGA',[{}],r=>r.replace("CCI++Z16'CAV+:::111'","").replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)-2))))
 R.push(await run('V17-Z04D-TEKNIK-UNT-FORE-FALT',[{}],r=>r.replace("CCI++Z14'CAV+:::L641Q'","").replace(/UNT\+(\d+)/,(_,n)=>'UNT+1')))
 writeFileSync('granskning2/C2/prov/z04d_out.json',JSON.stringify(R,null,0))
},120000)
