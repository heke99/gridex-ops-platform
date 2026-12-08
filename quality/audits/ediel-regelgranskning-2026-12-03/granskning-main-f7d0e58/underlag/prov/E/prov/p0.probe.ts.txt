import {it,vi} from 'vitest'
import {appendFileSync,writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
const OUT=process.env.OUTF!
const sum=(d:any)=>JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.text])]),iss:d.issues.filter((i:any)=>i.severity==='error').map((i:any)=>i.code).slice(0,4)})
it('p0',()=>{
 writeFileSync(OUT,'')
 const cases:[string,any][]=[['Z04L',structuralOwnerSource('Z04')],['Z06F',structuralOwnerSource('Z06','E64')],['Z06E',structuralOwnerSource('Z06','E34')],['Z06G',structuralOwnerSource('Z06','E32')],['Z10',structuralOwnerSource('Z10')],['Z14V',msg('Z14','S17')],['Z15V',msg('Z15','S17')],['Z14N',msg('Z14','Z96')]]
 for(const [n,m] of cases){ let o; try{o=sum(resolveCanonicalRuntimeDecision(m))}catch(e:any){o='THROW '+e.message}; appendFileSync(OUT,'## '+n+' '+o+'\n'+m.raw_payload.replace(/'/g,"'\n")+'\n') }
})
