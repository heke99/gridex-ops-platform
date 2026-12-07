import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
describe('p',()=>{it('base',()=>{for(const r of ['E64','E32']){const m=structuralOwnerSource('Z06',r);console.log('RAW '+r+' :: '+m.raw_payload);const d=resolveCanonicalRuntimeDecision(m);console.log('DEC '+r+' :: '+JSON.stringify({syntax:d.syntaxDecision,app:d.applicationDecision,func:d.functionalDecision,issues:d.issues.map(i=>[i.code,i.severity,i.prodatDiagnostic?.fieldNumber]),plan:d.responsePlan.map(p=>[p.family,p.outcome,(p.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode])])}))}})})
