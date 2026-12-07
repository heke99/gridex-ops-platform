import {describe,it,vi} from 'vitest'
import {appendFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const OUT='<JMF>/fp/v3/probe/q1.out'
function patch(raw:string, q:string, cav:string|null){
  const re=new RegExp("CCI\\+\\+"+q+"'CAV\\+[^']*'")
  if(!re.test(raw)) throw Error('nopair '+q)
  if(cav===null){ raw=raw.replace(re,''); return raw.replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-2}+`) }
  return raw.replace(re,`CCI++${q}'CAV+${cav}'`)
}
function run(name:string, base:any, raw:string){
  let o:any
  try{ const d:any=resolveCanonicalRuntimeDecision({...base,raw_payload:raw})
    o={syntax:d.syntaxDecision,app:d.applicationDecision,
      issues:d.issues.filter((i:any)=>i.severity==='error'||i.blocking).map((i:any)=>[i.code,i.prodatDiagnostic?.fieldNumber??null]),
      plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])}
  }catch(e:any){o='THROW '+String(e.message).slice(0,200)}
  appendFileSync(OUT,name+' => '+JSON.stringify(o)+'\n')
}
describe('q1',()=>{it('cases',()=>{
  writeFileSync(OUT,'')
  const z06=structuralOwnerSource('Z06','E64'); const r6=z06.raw_payload!
  appendFileSync(OUT,'Z06F RAW: '+r6.replace(/\n/g,' ')+'\n')
  run('Z06F baseline',z06,r6)
  run('Z06F 242 i 7111 L639Q',z06,patch(r6,'Z14','L639Q'))
  run('Z06F 242 i 7111 L91 (3 tecken)',z06,patch(r6,'Z14','L91'))
  run('Z06F 254=Z99',z06,patch(r6,'Z15','Z99'))
  run('Z06F 217=Z99',z06,patch(r6,'Z04','Z99'))
  run('Z06F 217=Z02 242=L639Q 254=Z32',z06,patch(r6,'Z04','Z02'))
  run('Z06F 242 gemen l639q',z06,patch(r6,'Z14',':::l639q'))
  run('Z06F 242 X i 1131',z06,patch(r6,'Z14',':X::L639Q'))
  const z04=structuralOwnerSource('Z04'); const r4=z04.raw_payload!
  run('Z04 baseline',z04,r4)
  run('Z04 217=Z99',z04,patch(r4,'Z04','Z99'))
  run('Z04 254=Z99',z04,patch(r4,'Z15','Z99'))
  run('Z04 242=L999Q',z04,patch(r4,'Z14',':::L999Q'))
  const z10=structuralOwnerSource('Z10'); const r10=z10.raw_payload!
  appendFileSync(OUT,'Z10 RAW: '+r10.replace(/\n/g,' ')+'\n')
  run('Z10 baseline',z10,r10)
  run('Z10 utan RFF+Z02 (225)',z10,r10.replace(/RFF\+Z02:[^']*'\n?/,'').replace(/UNT\+(\d+)\+/,(_,n)=>`UNT+${Number(n)-1}+`))
  run('Z10 MG=Z02',z10,r10.replace(/RFF\+MG:[^']*'/,"RFF+MG:METER-1'"))
  run('Z10 157 kl 06',z10,r10.replace('DTM+157:202610150000:203','DTM+157:202610150600:203'))
},120000)})
