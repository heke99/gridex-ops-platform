import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { prior, msg, object } from '@/__tests__/fixtures/prodat-prior-flow'
it('z18 e37', () => {
  const m = prior('Z18')
  for (const code of ['B79','E37','B80']) {
    const mm = { ...m, raw_payload: m.raw_payload!.replace('CAV+B79', 'CAV+'+code) }
    const d = resolveCanonicalRuntimeDecision(mm)
    console.log(`#### Z18 324=${code}: has=${mm.raw_payload!.includes('CAV+'+code)} syntax=${d.syntaxDecision} app=${d.applicationDecision} issues=${JSON.stringify(d.issues.map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')).slice(0,5))}`)
  }
  for (const st of ['A75','A13']) {
    const z = msg('Z15','Z24'); const r = { ...z, raw_payload: z.raw_payload!.replace('CAV+A74', 'CAV+'+st) }
    const d = resolveCanonicalRuntimeDecision(r)
    console.log(`#### Z15C 322=${st}: has=${r.raw_payload!.includes('CAV+'+st)} app=${d.applicationDecision} issues=${JSON.stringify(d.issues.map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')).slice(0,5))}`)
  }
  // Z14V without NAD+UD country, and LIN sequence starting at 2
  const v = object('Z14','S17').map(p=>p[0]==='NAD'&&p[1]==='UD'?['NAD','UD',['001','','89'],'','Synthetic']:p)
  const d1 = resolveCanonicalRuntimeDecision(msg('Z14','S17','CASE-ALPHA',v as any))
  console.log(`#### Z14V -316: app=${d1.applicationDecision} plan=${JSON.stringify(d1.responsePlan.map((p:any)=>p.family+':'+p.outcome+':'+JSON.stringify((p.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode))))}`)
  const s = object('Z14','S17').map(p=>p[0]==='LIN'?['LIN','2',...p.slice(2)]:p)
  const d2 = resolveCanonicalRuntimeDecision(msg('Z14','S17','CASE-ALPHA',s as any))
  console.log(`#### Z14V LIN+2: app=${d2.applicationDecision} plan=${JSON.stringify(d2.responsePlan.map((p:any)=>p.family+':'+p.outcome+':'+(p.erc??'')+':'+JSON.stringify((p.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode))))}`)
  const z15 = msg('Z15','S17'); const w = { ...z15, raw_payload: z15.raw_payload!.replace(/NAD\+UD\+([^']*)\+SE'/, "NAD+UD+$1'") }
  const d3 = resolveCanonicalRuntimeDecision(w)
  console.log(`#### Z15V -316 regex: changed=${w.raw_payload!==z15.raw_payload} app=${d3.applicationDecision}`)
})
