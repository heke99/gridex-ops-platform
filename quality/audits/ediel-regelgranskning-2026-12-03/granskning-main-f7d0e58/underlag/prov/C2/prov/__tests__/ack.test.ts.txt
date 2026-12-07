import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
const sum=(d:any)=>JSON.stringify({s:d.syntaxDecision,a:d.applicationDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])})
describe('a',()=>{it('x',()=>{
 const out:string[]=[]
 for(const [c,r] of [['Z06','E64'],['Z06','E34'],['Z10','']] as const){
  const s:any=structuralOwnerSource(c as any,r||'E64'); const raw=s.raw_payload as string
  out.push(c+r+' base '+sum(resolveCanonicalRuntimeDecision(s)))
  const noab=raw.replace(/(BGM\+[^']*)\+AB'/,"$1'"); out.push(c+r+' noAB '+(noab===raw?'NOCHANGE ':'')+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:noab})))
  // LIN number empty in single LIN
  const nolin=raw.replace(/LIN\+1\+/,'LIN++'); out.push(c+r+' LINtom '+sum(resolveCanonicalRuntimeDecision({...s,raw_payload:nolin})))
 }
 writeFileSync('granskning2/C2/prov/ack.out',out.join('\n'))
})})
