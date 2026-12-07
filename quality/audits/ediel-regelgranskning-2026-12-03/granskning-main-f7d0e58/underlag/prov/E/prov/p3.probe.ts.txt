import {it,vi} from 'vitest'
import {writeFileSync} from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
it('p3',()=>{
 const z4=structuralOwnerSource('Z04'); const a={...z4,raw_payload:z4.raw_payload!.replace("CAV+Z22'","CAV+Z26'")}
 const d=resolveCanonicalRuntimeDecision(a)
 writeFileSync(process.env.OUTF!,JSON.stringify(d.issues,null,1).slice(0,3000))
})
