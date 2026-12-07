import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { msg, object } from '@/__tests__/fixtures/prodat-prior-flow'
type P = readonly (string | readonly string[])[]
function insertBefore(body: P[], tag: string, extra: P[]) { const i = body.findIndex(p => p[0] === tag && (tag!=='RFF' || true)); const out=[...body]; out.splice(i<0?out.length:i,0,...extra); return out }
function show(label: string, m: any) {
  const d = resolveCanonicalRuntimeDecision(m)
  console.log(`#### ${label}: syntax=${d.syntaxDecision} app=${d.applicationDecision} plan=${JSON.stringify(d.responsePlan.map((p:any)=>p.family+':'+p.outcome))} issues=${JSON.stringify(d.issues.filter((i:any)=>i.blocking!==false).map((i:any)=>i.code+':'+(i.prodatDiagnostic?.fieldNumber??'')+':'+(i.prodatDiagnostic?.errorKind??'')).slice(0,8))} policy=${d.policy?d.policy.code+'/'+d.policy.subtype+'/'+d.policy.transactionReasonCode:'-'}`)
}
it('probe', () => {
  show('Z14V base', msg('Z14','S17'))
  show('Z14VH base', msg('Z14','S18'))
  show('Z14N base', msg('Z14','Z96'))
  show('Z15V base', msg('Z15','S17'))
  show('Z15VH base', msg('Z15','S18'))
  show('Z15C base', msg('Z15','Z24'))
  // extra '-' fields
  const n = object('Z14','Z96'); show('Z14N + RFF+Z09', msg('Z14','Z96','CASE-ALPHA', insertBefore(n,'RFF',[['RFF',['Z09','PERM']]])))
  show('Z14N + DTM+90', msg('Z14','Z96','CASE-ALPHA', insertBefore(n,'CCI',[['DTM',['90','202610010000','203']]])))
  show('Z14N + NAD+UD', msg('Z14','Z96','CASE-ALPHA', [...n, ['NAD','UD',['001','','89'],'','Synthetic','','','','','SE']]))
  const v = object('Z14','S17'); show('Z14V + DTM+92(210)', msg('Z14','S17','CASE-ALPHA', insertBefore(v,'CCI',[['DTM',['92','202610010000','203']]])))
  show('Z14V + RFF+ANJ(261)', msg('Z14','S17','CASE-ALPHA', insertBefore(v,'NAD',[['RFF',['ANJ','X']]])))
  const z15 = object('Z15','S17'); show('Z15V + NAD+IT', msg('Z15','S17','CASE-ALPHA', [...z15, ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']]))
  show('Z15V + DTM+90(302)', msg('Z15','S17','CASE-ALPHA', insertBefore(z15,'CCI',[['DTM',['90','202610010000','203']]])))
  show('Z15V + CCI Z24 B72 (323)', msg('Z15','S17','CASE-ALPHA', insertBefore(z15,'RFF',[['CCI','',['Z24']],['CAV',['B72']]])))
  // S19 energy sharing (27.A) and Z15 S17 with A75
  show('Z14 S19', msg('Z14','S19'))
  show('Z15 S19', msg('Z15','S19'))
  show('Z15V B80', msg('Z15','S17'))
})
