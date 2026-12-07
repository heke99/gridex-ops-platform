import {describe,it,vi} from 'vitest'
import {appendFileSync,writeFileSync,readFileSync} from 'node:fs'
const DIR='granskning2/C2/prov/'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import {build,wrap,send,type Built} from './base'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { resolveProdatAckMessageFunction } from '@/lib/ediel/prodat/prodatAckMessageFunction'
function gs1(body:string){let s=0;const d=body.split('').reverse();d.forEach((c,i)=>{s+=Number(c)*(i%2===0?3:1)});return body+((10-s%10)%10)}
const P2=gs1('73599999999999998')
const W09E="BGM+Z09+DOC1+9+AB'DTM+137:202612071100:203'DTM+ZZZ:1:805'NAD+FR+21660:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999999999999999:::9'DTM+157:202612100000:203'CCI++Z13'CAV+E34'CCI++Z17'CAV+Z41'RFF+LI:PROV-Z09E-LI-1'RFF+Z05:TES'NAD+UD+PROVKUND1::89++PROVKUND+PROVVAG 1+PROVORT++29037+SE'NAD+Z02+14444:160:SVK".split("'")
function baseFor(p:any):{b:Built,li:string,inbound:boolean}{
 const m=p.inp.message??p.variant
 if(p.flik.startsWith('Z08')){const b=build('Z08H');if(p.inp.variant==='LK')b.segments=b.segments.map(s=>s==='CAV+Z25'?'CAV+Z23':s);return {b,li:'PROV-Z08-CASE-1',inbound:false}}
 if(p.flik.startsWith('Z09D')){const ph=p.inp.phase??p.inp.source?.objects?.[0]?.phase??'start';return {b:build(ph==='slut'?'Z09D:slut':'Z09D:start'),li:'PROV-Z09D-LI-1',inbound:false}}
 if(m==='Z09B')return {b:build('Z09B'),li:'PROV-Z09B-LI-1',inbound:false}
 if(m==='Z09F'||m==='Z09G')return {b:build(m),li:'PROV-Z09FG-LI-1',inbound:false}
 if(m==='Z09E')return {b:{segments:[...W09E],diagnostics:null,kind:'Z09E'},li:'PROV-Z09E-LI-1',inbound:false}
 if(m==='Z06E'){const src=structuralOwnerSource('Z06','E34');const t=tokenizeEdifact(src.raw_payload!);const segs=t.segments.map((s:any)=>s.raw).filter((s:string)=>!/^(UNA|UNB|UNH|UNT|UNZ)/.test(s));
  const i=segs.findIndex((s:string)=>s==='CAV+E34');segs.splice(i+1,0,'CCI++Z17','CAV+Z41');return {b:{segments:segs.map((s:string)=>s.replace('RFF+LI:CASE-1','RFF+LI:PROV-Z06E-LI-1')),diagnostics:null,kind:'Z06E'},li:'PROV-Z06E-LI-1',inbound:true}}
 throw new Error('nobase:'+m)
}
function split(segs:string[]){const i=segs.findIndex(s=>s.startsWith('LIN+'));return {head:segs.slice(0,i),obj:segs.slice(i)}}
function mutObj(obj:string[],o:any,idx:number,li:string,kind:string):string[]{
 let s=[...obj]
 const li2=li.replace(/-1$/,'-'+(idx+1))
 if(idx>0){s=s.map(x=>x.startsWith('RFF+LI:')?'RFF+LI:'+li2:x.startsWith('LIN+')?x.replace(/LIN\+1\+\+735999999999999999/,'LIN+'+(idx+1)+'++'+P2):x)}
 if(o.message==='Z09F'&&kind==='Z09B'){s=s.map(x=>x==='CAV+Z27'?'CAV+E64':x);const k=s.indexOf('CAV+E64');if(o.method!==null)s.splice(k+1,0,'CCI++Z04','CAV+'+(o.method??'Z04'))}
 else if('method' in o&&o.method){const k=s.findIndex(x=>x.startsWith('CAV+',0)&&s[s.indexOf(x)-1]==='CCI++Z13');s.splice(k+1,0,'CCI++Z04','CAV+'+o.method)}
 const z13=()=>s.indexOf('CCI++Z13')
 if('reason' in o){const k=z13();if(o.reason===null)s.splice(k,2);else s[k+1]='CAV+'+o.reason}
 if('reasonParts' in o){const k=z13();s.splice(k,2,...o.reasonParts)}
 if('lateCharacteristics' in o){s.push(...o.lateCharacteristics)}
 if('otherCharacteristics' in o){const k=z13();s.splice(k+2,0,...o.otherCharacteristics)}
 if('status' in o){const k=s.indexOf('CCI++Z17');s.splice(k,2,...o.status)}
 if('reporting' in o){const k=s.indexOf('CCI++Z12');if(k>=0)s.splice(k,2,...o.reporting)}
 if('end' in o){const k=s.findIndex(x=>x.startsWith('DTM+93:'));if(o.end===null)s.splice(k,1);else s[k]='DTM+93:'+o.end}
 if('dates' in o){const ks=s.map((x,i)=>x.startsWith('DTM+')&&!x.startsWith('DTM+354')?i:-1).filter(i=>i>=0);const first=ks[0];for(const k of ks.reverse())s.splice(k,1);s.splice(first,0,...o.dates)}
 if('li' in o){const k=s.findIndex(x=>x.startsWith('RFF+LI:'));if(o.li===null)s.splice(k,1);else s[k]='RFF+LI:'+o.li.replace(/([?+:'])/g,'?$1')}
 if(o.lateLi){const k=s.findIndex(x=>x.startsWith('RFF+LI:'));const [x]=s.splice(k,1);s.push(x)}
 if('area' in o){const k=s.findIndex(x=>x.startsWith('RFF+Z05:'));if(o.area===null)s.splice(k,1);else s[k]='RFF+Z05:'+o.area}
 if(o.lateArea){const k=s.findIndex(x=>x.startsWith('RFF+Z05:'));const [x]=s.splice(k,1);s.push(x)}
 if('extraReferences' in o){const k=s.findIndex(x=>x.startsWith('NAD+'));s.splice(k,0,...o.extraReferences)}
 if('balance' in o){const k=s.findIndex(x=>x.startsWith('NAD+Z02'));if(o.balance===null)s.splice(k,1);else s[k]=o.balance}
 if('parties' in o){const k=s.findIndex(x=>x.startsWith('NAD+Z02'));s.splice(k<0?s.length:k,0,...o.parties)}
 if('quantity' in o){const k=s.findIndex(x=>x.startsWith('CCI+'));s.splice(k,0,...o.quantity)}
 if('customer' in o&&o.customer===null){const k=s.findIndex(x=>x.startsWith('NAD+UD'));if(k>=0)s.splice(k,1)}
 const lin=s[0].split('+')
 if('lineNo' in o||'number' in o){const v=o.lineNo??o.number;lin[1]=v===null?'':String(v)}
 if('point' in o){lin[3]=o.point===null?'':(o.point+':::'+(o.agency??'9'))}
 if('agency' in o&&!('point' in o)){lin[3]=lin[3].replace(/:::9$/,':::'+o.agency).replace(/:::$/,':::')}
 if('register' in o){while(lin.length<5)lin.push('');lin[4]=o.register}
 s[0]=lin.join('+')
 return s
}
function mutate(p:any,base:Built,li:string){
 const {head,obj}=split(base.segments);let h=[...head]
 const hd=p.inp.header??{}
 if('doc' in hd){h[0]=h[0].replace('+DOC1+','++')}
 if('function' in hd){h[0]=h[0].replace('+9+','+'+hd.function+'+')}
 if('ack' in hd){h[0]=h[0].replace(/\+AB$/,hd.ack===null?'':'+'+hd.ack)}
 if('fr' in hd){const k=h.findIndex(x=>x.startsWith('NAD+FR'));if(hd.fr===null)h.splice(k,1);else h[k]=hd.fr}
 if('do' in hd){const k=h.findIndex(x=>x.startsWith('NAD+DO'));if(hd.do===null)h.splice(k,1);else h[k]=hd.do}
 if('org' in hd){const k=h.findIndex(x=>x.startsWith('NAD+'));h.splice(k,0,'RFF+XA:'+hd.org)}
 const objs:any[]=p.inp.objects??[p.inp.values??{}]
 const all=[...h];objs.forEach((o,i)=>all.push(...mutObj(obj,o,i,li,base.kind)))
 let raw=wrap(all.filter(x=>x!==''))
 if('association' in hd&&hd.association===null)raw=raw.replace(':E2SE6A','')
 return raw
}
const sum=(d:any)=>({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>({f:p.family,o:p.outcome,erc:p.erc??null,reason:p.reason??null,errs:(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference??null])}))})
describe('lok',()=>{it('run',()=>{
 const probes=JSON.parse(readFileSync(DIR+'lokala.json','utf8')).filter((p:any)=>!p.flik.includes('bygg'))
 const res:any[]=[];const baseCodes:Record<string,string[]>={}
 for(const p of probes){
  try{
   const {b,li,inbound}=baseFor(p)
   const key=b.kind+(b.segments.includes('CAV+Z23')?'LK':'')
   if(!baseCodes[key]){const r0=wrap(b.segments);const v0=send(b,r0,b.kind.startsWith('Z09D'));baseCodes[key]=v0.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>i.code)}
   const raw=mutate(p,b,li)
   let sendRes:any=null
   if(!inbound){const v=send(b,raw,b.kind.startsWith('Z09D'));const codes=v.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??''));sendRes={ok:v.ok,newBlock:codes.filter(c=>!baseCodes[key].includes(c.split(':')[0])),base:baseCodes[key]}}
   const src:any={...structuralOwnerSource(b.kind.startsWith('Z06')?'Z06':'Z04',b.kind.startsWith('Z06')?'E34':'E64'),raw_payload:raw,message_code:b.kind.slice(0,3)}
   if(b.kind==='Z06E'&&p.inp.source?.kind==='death'){src.parsed_payload={...src.parsed_payload,subtype:'E'}}
   const d:any=resolveCanonicalRuntimeDecision(src)
   let fn:any=null;const ap=d.responsePlan.find((x:any)=>x.family==='APERAK');if(ap){try{fn=resolveProdatAckMessageFunction({sourceWire:tokenizeEdifact(raw),hasProdatWire:true,messageCode:b.kind.slice(0,3),outcome:ap.outcome,applicationErrors:ap.applicationErrors??[]} as any)}catch(e:any){fn='ERR:'+e.message}}
   res.push({id:p.id,fn,prov:p.prov,exp:p.exp,raw,send:sendRes,recv:sum(d),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')).slice(0,8)})
  }catch(e:any){res.push({id:p.id,err:String(e.message).slice(0,300)})}
 }
 writeFileSync(DIR+'lok_out.json',JSON.stringify(res,null,0))
})})
