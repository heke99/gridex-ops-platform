import {describe,it,vi} from 'vitest'
import {readFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const DIR='<JMF>/C2probe/'
function patch(raw:string, q:string, cav:string|null){
  const re=new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'")
  if(!re.test(raw)) throw Error('nopair '+q)
  if(cav===null){ raw=raw.replace(re,''); return raw.replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-2}+`) }
  return raw.replace(re,`CCI++${q}'CAV+${cav}'`)
}
describe('p',()=>{it('combos',()=>{
  const combos=JSON.parse(readFileSync(DIR+'combos.json','utf8')) as string[][]
  const res:any[]=[]
  for(const [id,r,m,p,s] of combos){
    const base=structuralOwnerSource('Z06',r)
    let raw=base.raw_payload!
    const m217= m==='Saknas'?null : m==='{annan}'?'Z99' : m==='{felposition}'?':::Z04' : m
    const s254= s==='Saknas'?null : s==='{annan}'?'Z99' : s==='{felposition}'?':::Z32' : s
    const p242= p==='Saknas'?null : p==='{annan}'?':::L999Q' : p==='{endast_506_i_p5}'?'::::8716867000030' : p==='{felposition_i_7111}'?'L639Q' : ':::'+p
    raw=patch(raw,'Z04',m217); raw=patch(raw,'Z15',s254); raw=patch(raw,'Z14',p242)
    let d:any
    try{ d=resolveCanonicalRuntimeDecision({...base,raw_payload:raw}) }catch(e:any){ res.push({id,err:String(e.message).slice(0,200)}); continue }
    res.push({id,syntax:d.syntaxDecision,app:d.applicationDecision,func:d.functionalDecision,
      issues:d.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber??null,i.prodatDiagnostic?.errorKind??null]),
      plan:d.responsePlan.filter((p:any)=>p.family==='APERAK').map((p:any)=>[p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
  }
  writeFileSync(DIR+'combos_out.json',JSON.stringify(res))
},600000)})
