import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head } from '@/__tests__/fixtures/prodat-identity'
import { split, join, fixUnt } from './wire'
import { FIELDS } from './fields'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
const z01 = (r: string): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ...characteristic('Z13',r), ['RFF',['Z05','NET']], ['RFF',['ANJ','AGR']], ['RFF',['LI','CASE']], UD]
const z03 = (r: string, m = 'Z04'): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ...characteristic('Z13',r), ...characteristic('Z04',m), ['RFF',['Z05','NET']], ['RFF',['ANJ','AGR']], ['RFF',['LI','CASE']], UD, Z02]
const z08 = (r: string): Parts[] => [...head(), L(), ['DTM',['93','202610010000','203']], ...characteristic('Z13',r), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, Z02]
const z09 = (r: string, extra: Parts[] = [], ud = false, m?: string): Parts[] => [...head(), L(), ...extra, ...characteristic('Z13',r), ...(m ? characteristic('Z04', m) : []), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], ...(ud ? [UD] : []), Z02]
const z13 = (r: string): Parts[] => [...head(), ['LIN','1'], ['DTM',['90','202610010000','203']], ...(r==='S18'?[['DTM',['91','202610310000','203']] as Parts]:[]),
  ...characteristic('Z04','Z03'), ...characteristic('Z22','E19'), ...characteristic('Z12','D',3), ...characteristic('Z24','B72'), ...characteristic('Z13',r), ...characteristic('Z14','8716867000030',4),
  ['RFF',['LI','CASE']], ['RFF',['ANJ','AGR']], ['NAD','UD',['001','','89'],'','Synthetic','','','','','SE']]
const z18 = (): Parts[] => [...head(), L(), ['DTM',['693','202609171200','203']], ['DTM',['164','202610010000','203']], ...characteristic('Z13','S17'), ...characteristic('Z25','B79'), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], ['RFF',['Z09','PERM']], ['NAD','UD',['001','','89'],'','Synthetic','','','','','SE']]
const D216: Parts = ['DTM',['157','202610010000','203']]
const BASE: Record<string, [string, string, Parts[]]> = {
  Z01L: ['Z01','Z22',z01('Z22')], Z01LK: ['Z01','Z23',z01('Z23')],
  Z03L: ['Z03','Z22',z03('Z22')], Z03LK: ['Z03','Z23',z03('Z23')], Z03C: ['Z03','Z24',z03('Z24')], 'Z03-Z25': ['Z03','Z25',z03('Z25')],
  Z08H: ['Z08','Z25',z08('Z25')], Z08LK: ['Z08','Z23',z08('Z23')],
  Z09B: ['Z09','Z27',z09('Z27',[D216])], Z09D: ['Z09','Z70',z09('Z70',[['DTM',['92','202610010000','203']]])], Z09E: ['Z09','E34',z09('E34',[D216],true)],
  Z09F: ['Z09','E64',z09('E64',[D216],false,'Z04')], Z09G: ['Z09','E32',z09('E32',[D216],false,'Z03')],
  Z13V: ['Z13','S17',z13('S17')], Z13VH: ['Z13','S18',z13('S18')], Z18V: ['Z18','S17',z18()],
}
function validate(code: string, reason: string, payload: string) {
  const app = ['Z13','Z14','Z15','Z18'].includes(code) ? '23-DGI-PRODAT' : '23-DDQ-PRODAT'
  const t = tokenizeEdifact(payload.replace('23-DDQ-PRODAT', app))
  const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: reason, direction: 'outbound', referenceDate: '2026-09-30', mode: 'catalog_evidence', applicationReference: app })
  const issues = validateCanonicalPolicyFields({ policy, rawSegments: t.segments.map(s => s.raw), una: t.una })
  return issues.filter((i: any) => i.blocking).map((i: any) => `${i.code}|${i.prodatDiagnostic?.fieldNumber ?? ''}|${i.fieldPath ?? ''}`)
}
const out: any[] = []
describe('outbound', () => {
  for (const [variant, [code, reason, body]] of Object.entries(BASE)) it(variant, () => {
    const payload = raw(body, code)
    let base: string[] = []
    try { base = validate(code, reason, payload) } catch (e: any) { out.push({ variant, field: '*', op: 'base', err: String(e?.message) }); return }
    out.push({ variant, field: '*', op: 'base', issues: base })
    const p = split(payload)
    for (const [field, ops] of Object.entries(FIELDS)) for (const op of Object.values(ops)) {
      const m = op.apply(p.segs.map(s => s.map(e => [...e])))
      if (!m) { out.push({ variant, field, op: op.kind, skip: true }); continue }
      try { const iss = validate(code, reason, join(p.una, fixUnt(m))); out.push({ variant, field, op: op.kind, issues: iss.filter(i => !base.includes(i)) }) }
      catch (e: any) { out.push({ variant, field, op: op.kind, err: String(e?.message).slice(0, 120) }) }
    }
  })
  afterAll(() => fs.writeFileSync('<JMF>/b1/outbound_probe.json', JSON.stringify(out)))
})
