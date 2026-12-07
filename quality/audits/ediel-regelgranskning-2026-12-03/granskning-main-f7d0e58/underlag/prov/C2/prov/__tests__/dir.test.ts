import {describe,it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import {build,wrap} from './base'
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision,isEvidenceGateBlockedDecision } from '@/lib/ediel/core/runtimeDecision'
describe('d',()=>{it('x',()=>{
 const out:string[]=[]
 for(const k of ['Z09B','Z09F']){const b=build(k);const raw=wrap(b.segments);const s:any={...structuralOwnerSource('Z04'),raw_payload:raw,message_code:'Z09'};const d:any=resolveCanonicalRuntimeDecision(s)
  out.push(k+' policyDir='+d.policy?.direction+' sub='+d.policy?.subtype+' gate='+isEvidenceGateBlockedDecision(d)+' a='+d.applicationDecision+' plan='+JSON.stringify(d.responsePlan.map((p:any)=>[p.family,p.outcome])))}
 writeFileSync('granskning2/C2/prov/dir.out',out.join('\n'))
})})
