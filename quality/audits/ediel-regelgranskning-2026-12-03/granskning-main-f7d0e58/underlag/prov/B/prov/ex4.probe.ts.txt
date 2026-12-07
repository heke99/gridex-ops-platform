import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import * as EV from '@/lib/ediel/core/edifactValidation'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { classifyCanonicalInboundAck } from '@/lib/ediel/ack/inboundAckOutcome'
import { source } from '@/__tests__/fixtures/prodat-identity'
const EX = JSON.parse(fs.readFileSync(__dirname + '/ex26r4.json', 'utf8'))
const out: Record<string, any> = {}
const unb = (w: string) => { const m = w.match(/UNB\+[^+]+\+([^:+]+)[^+]*\+([^:+]+)[^+]*\+[^+]+\+[^+]+\+\+([^+']+)/); return m ? { s: m[1], r: m[2], app: m[3] } : { s: '', r: '', app: '' } }
function decide(row: any) {
  try {
    const d = resolveCanonicalRuntimeDecision(row)
    const errs = d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`))
    return { syn: d.syntaxDecision, app: d.applicationDecision, contrl: d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome ?? 'none', aperak: d.responsePlan.filter((i:any)=>i.family==='APERAK').map((i:any)=>i.outcome).join(','), errs }
  } catch (e: any) { return { syn: 'throw', app: String(e?.message ?? e).slice(0, 200) } }
}
it('inbound', () => {
  for (const k of ['Z04L','Z04D','Z06F','Z06G','Z10','Z14','Z14N','Z15','Z15C']) {
    let w: string = EX[k]
    if (k === 'Z14') { w = w.replace(/LIN\+2[^']*'/, ''); const segs = w.split("'"); const h = segs.findIndex(s => s.startsWith('UNH')); const t = segs.findIndex(s => s.startsWith('UNT')); segs[t] = `UNT+${t - h + 1}+2A4`; w = segs.join("'") }
    const code = k.slice(0,3); const u = unb(w)
    out[k] = decide({ ...source(w, code), sender_ediel_id: u.s, receiver_ediel_id: u.r, application_reference: u.app, message_received_at: '2026-10-18T12:00:00.000Z' })
  }
})
it('outbound', () => {
  const fn: any = (EV as any).validateEdifactEnvelope
  for (const [k, code, reason] of [['Z03L','Z03','Z22'],['Z08H','Z08','Z25'],['Z09B','Z09','Z27'],['Z09D','Z09','Z70'],['Z09F','Z09','E64'],['Z09G','Z09','E32'],['Z13','Z13','S17'],['Z18','Z18','S17']] as const) {
    const w: string = EX[k]; const u = unb(w)
    let syn: any; try { syn = fn(w) } catch (e: any) { syn = { syntaxOk: 'throw:' + e.message } }
    const t = tokenizeEdifact(w)
    let blocking: string[] = []
    try {
      const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: reason, direction: 'outbound', referenceDate: '2026-10-30', mode: 'catalog_evidence', applicationReference: u.app })
      blocking = validateCanonicalPolicyFields({ policy, rawSegments: t.segments.map(s => s.raw), una: t.una }).filter((i: any) => i.blocking).map((i: any) => `${i.code}|${i.prodatDiagnostic?.fieldNumber ?? ''}`)
    } catch (e: any) { blocking = ['throw:' + e.message] }
    out[k] = { syntaxOk: syn?.syntaxOk, issues: JSON.stringify(syn?.issues ?? []).slice(0, 300), blocking }
  }
})
it('aperak', () => {
  for (const k of ['APERAK+','APERAK-']) { try { out[k] = classifyCanonicalInboundAck(parseEdifactPayload(EX[k]) as any) } catch (e: any) { out[k] = 'throw:' + e.message } }
  fs.writeFileSync(__dirname + '/ex4.out.json', JSON.stringify(out, null, 1))
})
