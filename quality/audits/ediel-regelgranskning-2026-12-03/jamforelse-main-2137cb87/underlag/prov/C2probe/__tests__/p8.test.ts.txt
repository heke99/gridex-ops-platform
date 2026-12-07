import {describe,it,vi} from 'vitest'
import {readFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const DIR='<JMF>/C2probe/'
function patch(raw:string, q:string, cav:string|null){
  const re=new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'")
  if(cav===null){ raw=raw.replace(re,''); return raw.replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-2}+`) }
  if(cav==='__NOCAV__'){ raw=raw.replace(re,`CCI++${q}'`); return raw.replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-1}+`) }
  return raw.replace(re,`CCI++${q}'CAV+${cav}'`)
}
describe('p',()=>{it('prov',()=>{
  const probes=JSON.parse(readFileSync(DIR+'prov.json','utf8')) as any[]
  const res:any[]=[]
  for(const p of probes){
    const reason=(p.vals.Z13??'E64').startsWith('E32')?'E32':'E64'
    const base=structuralOwnerSource('Z06',reason)
    let raw=base.raw_payload!
    for(const q of ['Z13','Z04','Z14','Z15']) raw=patch(raw,q,p.vals[q])
    const md=p.md.replace(/-/g,''), gd=p.gd.replace(/-/g,'')
    raw=raw.replace('DTM+137:202609171200:203',`DTM+137:${md}1200:203`).replace('DTM+157:202610150000:203',`DTM+157:${gd}0000:203`).replace('+260917:1200+',`+${md.slice(2)}:1200+`)
    let d:any
    try{ d=resolveCanonicalRuntimeDecision({...base,raw_payload:raw,message_received_at:`${p.md}T12:00:00+01:00`}) }catch(e:any){ res.push({id:p.id,err:String(e.message).slice(0,200)}); continue }
    res.push({id:p.id,syntax:d.syntaxDecision,app:d.applicationDecision,
      issues:d.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber??null]).slice(0,6),
      plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
  }
  writeFileSync(DIR+'prov_out.json',JSON.stringify(res))
},600000)})
