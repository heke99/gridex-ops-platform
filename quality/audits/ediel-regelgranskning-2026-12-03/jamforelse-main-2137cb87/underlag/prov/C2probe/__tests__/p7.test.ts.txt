import {describe,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
describe('p',()=>{it('x',()=>{const b=structuralOwnerSource('Z06','E64');const raw=b.raw_payload!.replace("CAV+:::L639Q:8716867000030","CAV+L639Q");const d:any=resolveCanonicalRuntimeDecision({...b,raw_payload:raw});console.log('DEC '+JSON.stringify({s:d.syntaxDecision,plan:d.responsePlan.map((p:any)=>[p.family,p.outcome,p.syntaxErrors??p.errors??null])}).slice(0,800))})})
