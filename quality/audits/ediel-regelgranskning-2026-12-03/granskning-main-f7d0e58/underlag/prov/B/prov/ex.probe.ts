import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import * as EV from '@/lib/ediel/core/edifactValidation'
import { source } from '@/__tests__/fixtures/prodat-identity'
const EX = JSON.parse(fs.readFileSync(__dirname + '/ex.json', 'utf8'))
const out: Record<string, any> = {}
function decide(row: any) {
  try {
    const d = resolveCanonicalRuntimeDecision(row)
    const errs = d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`))
    return { syn: d.syntaxDecision, app: d.applicationDecision, contrl: d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome ?? 'none', aperak: d.responsePlan.filter((i:any)=>i.family==='APERAK').map((i:any)=>i.outcome).join(','), errs }
  } catch (e: any) { return { syn: 'throw', app: String(e?.message ?? e).slice(0, 200) } }
}
it('inbound examples', () => {
  for (const k of ['Z14','Z14N','Z15','Z15C']) {
    const code = k.slice(0,3)
    const row = { ...source(EX[k], code), sender_ediel_id: '22222', receiver_ediel_id: '11111', application_reference: '23-DGI-PRODAT', message_received_at: '2026-06-16T07:00:00.000Z' }
    out[k] = decide(row)
  }
})
it('outbound examples', () => {
  for (const [k, code, reason] of [['Z13','Z13','S17'],['Z18','Z18','S17']] as const) {
    const t = tokenizeEdifact(EX[k])
    const fn:any = (EV as any).validateEdifactSyntax ?? (EV as any).validateEdifact ?? Object.values(EV).find((f:any)=>typeof f==='function'); const syn = (()=>{try{return fn(EX[k])}catch(e:any){return {ok:'throw:'+e.message}}})()
    const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: reason, direction: 'outbound', referenceDate: '2026-06-18', mode: 'catalog_evidence', applicationReference: '23-DGI-PRODAT' })
    const issues = validateCanonicalPolicyFields({ policy, rawSegments: t.segments.map(s => s.raw), una: t.una })
    out[k] = { syntaxOk: (syn as any)?.ok ?? syn, syntaxErr: JSON.stringify((syn as any)?.errors ?? (syn as any)?.issues ?? '').slice(0,300), blocking: issues.filter((i: any) => i.blocking).map((i: any) => `${i.code}|${i.prodatDiagnostic?.fieldNumber ?? ''}`) }
  }
  fs.writeFileSync(__dirname + '/ex.out.json', JSON.stringify(out, null, 1))
})
