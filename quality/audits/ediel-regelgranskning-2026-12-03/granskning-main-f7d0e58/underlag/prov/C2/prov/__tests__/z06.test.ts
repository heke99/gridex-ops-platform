import {describe,it,vi} from 'vitest'
import {writeFileSync,readFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
const Q:Record<string,string>={'223':'Z13','217':'Z04','242':'Z14','254':'Z15'}
function gs1(body:string){let s=0;body.split('').reverse().forEach((c,i)=>{s+=Number(c)*(i%2===0?3:1)});return body+((10-s%10)%10)}
describe('z06',()=>{it('run',()=>{
 const probes=JSON.parse(readFileSync('granskning2/C2/prov/z06.json','utf8'));const res:any[]=[]
 for(const p of probes){
  const g=p.id.includes('Z06G');const src:any=structuralOwnerSource('Z06',g?'E32':'E64')
  const t=tokenizeEdifact(src.raw_payload);const all=t.segments.map((s:any)=>s.raw)
  const li=all.findIndex((s:string)=>s.startsWith('LIN+')),ut=all.findIndex((s:string)=>s.startsWith('UNT+'))
  const head=all.slice(0,li),obj=all.slice(li,ut),tail=all.slice(ut)
  const point=obj[0].split('+')[3].split(':')[0]
  const strip=(o:string[],q:string)=>{const out:string[]=[];for(let i=0;i<o.length;i++){if(o[i]==='CCI++'+q){i++;continue}out.push(o[i])}return out}
  const lins=new Set<string>();for(const f of Object.keys(p.spec))for(const [l,r] of p.spec[f])lins.add(l+':'+r)
  const hasReg2=[...lins].some(x=>x.endsWith(':2'))
  const objs:string[][]=[]
  for(const key of [...lins].sort()){
   const [l,r]=key.split(':').map(Number)
   let o:string[]
   if(r===1){o=[...obj];for(const q of Object.values(Q))o=strip(o,q)
     const ins:string[]=[];for(const f of ['223','217','242','254'])for(const [ll,rr,cav] of (p.spec[f]??[]))if(ll===l&&rr===r){ins.push('CCI++'+Q[f],cav);if(p.id.endsWith('TVA-CAV')&&p.id.includes('-'+f+'-'))ins.push(cav)}
     const k=o.findIndex(s=>s.startsWith('CCI+')||s.startsWith('RFF+'));o.splice(k,0,...ins)
     const pt=l===1?point:gs1('73599999999999997')
     o[0]=o[0].replace(/^LIN\+\d+\+\+[^:]*/,'LIN+'+l+'++'+pt)+(hasReg2&&l===1?'+1:1':'')
     if(l>1)o=o.map(s=>s.startsWith('RFF+LI:')?'RFF+LI:CASE-'+l:s)
   }else{o=['LIN+'+l+'++'+point+':::9+1:'+r,'QTY+31:1000:KWH'];for(const f of ['223','217','242','254'])for(const [ll,rr,cav] of (p.spec[f]??[]))if(ll===l&&rr===r)o.push('CCI++'+Q[f],cav);o.push('CCI++Z16','CAV+:::102','CCI++Z02','CAV+:::1','CCI++Z05','CAV+:::6')}
   objs.push(o)
  }
  let h=[...head];if(p.id.includes('BGM-Z09'))h=h.map(s=>s.replace(/^BGM\+Z06\+/,'BGM+Z09+'))
  const body=[...h,...objs.flat()];const cnt=body.length-body.findIndex(s=>s.startsWith('UNH'))+1
  const t2=tail.map(s=>s.startsWith('UNT+')?s.replace(/^UNT\+\d+/,'UNT+'+cnt):s)
  let raw=t.una?.raw??''; raw=src.raw_payload.slice(0,src.raw_payload.indexOf('UNB'))+[...body,...t2].join("'")+"'"
  if(p.msgdate!=='2026-12-04'){raw=raw.replace(/DTM\+137:\d{8}/,'DTM+137:'+p.msgdate.replace(/-/g,''))}
  raw=raw.replace(/DTM\+157:\d{8}/,'DTM+157:'+p.valdate.replace(/-/g,''))
  const d:any=resolveCanonicalRuntimeDecision({...src,raw_payload:raw,message_code:p.id.includes('BGM-Z09')?'Z09':'Z06'})
  res.push({id:p.id,facit:p.facit,raw,s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((x:any)=>[x.family,x.outcome,(x.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.lineItemReference])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')).slice(0,6)})
 }
 writeFileSync('granskning2/C2/prov/z06_out.json',JSON.stringify(res,null,0))
})})
