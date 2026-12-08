import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(() => { throw new Error('NO_DB') }), from: vi.fn(() => { throw new Error('NO_DB') }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
function show(label: string, m: any) {
  try {
    const d: any = resolveCanonicalRuntimeDecision(m)
    const ap = d.responsePlan.find((p: any) => p.family === 'APERAK'); const ct = d.responsePlan.find((p: any) => p.family === 'CONTRL')
    console.log(`#### ${label}: syn=${d.syntaxDecision} app=${d.applicationDecision} contrl=${ct?.outcome} aperak=${ap ? ap.outcome + '/' + (ap.messageFunction ?? '') : '-'} errs=${JSON.stringify((ap?.applicationErrors ?? []).map((e: any) => e.ercCode + '/' + e.fieldCode))} iss=${JSON.stringify(d.issues.map((i: any) => i.code).slice(0, 3))}`)
  } catch (e: any) { console.log(`#### ${label}: THROW ${String(e?.message ?? e).slice(0, 150)}`) }
}
const mut = (m: any, a: string | RegExp, b: string | string[]) => {
  const segs = m.raw_payload.split("'").filter(Boolean)
  const hit = (x: string) => typeof a === 'string' ? x === a : a.test(x)
  if (!segs.some(hit)) return { ...m, raw_payload: 'NOMATCH:' + a }
  const out = segs.flatMap((x: string) => hit(x) ? (Array.isArray(b) ? b : [b]) : [x])
  const h = out.findIndex((s: string) => s.startsWith('UNH+')), t = out.findIndex((s: string) => s.startsWith('UNT+'))
  out[t] = out[t].replace(/^UNT\+\d+/, `UNT+${t - h + 1}`)
  return { ...m, raw_payload: out.join("'") + "'" }
}
it('more', () => {
  const z04 = source(raw([...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']],
    ...characteristic('Z13','Z22'), ...characteristic('Z04','Z04'), ...characteristic('Z07','Z11'), ...characteristic('Z12','M',3), ...characteristic('Z15','Z32'), ...characteristic('Z14','L639Q',3),
    ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02], 'Z04'), 'Z04')
  show('Z04L base', z04)
  show('Z04L 259 ZZZZ', mut(z04, 'CAV+:::L639Q', ['CAV+:::L639Q', 'CCI++Z16', 'CAV+:::ZZZZ']))
  show('Z04L dup 217', mut(z04, 'CAV+Z04', ['CAV+Z04', 'CCI++Z04', 'CAV+Z03']))
  show('Z04L UNOA:3', { ...z04, raw_payload: z04.raw_payload.replace('UNB+UNOC:3', 'UNB+UNOA:3') })
  show('Z04L UNOC:2', { ...z04, raw_payload: z04.raw_payload.replace('UNB+UNOC:3', 'UNB+UNOC:2') })
  const e = structuralOwnerSource('Z06', 'E34'); console.log('RAWZ06E', e.raw_payload)
  show('Z06E base', e)
  show('Z06E no UD', mut(e, /^NAD\+UD/, []))
  show('Z06E UD no postcode/city', mut(e, /^NAD\+UD/, 'NAD+UD+001::89++Synthetic+Street'))
  show('Z06E 217 Z99', mut(e, 'CAV+Z04', 'CAV+Z99'))
  show('Z06E 254 Z99', mut(e, 'CAV+Z32', 'CAV+Z99'))
  const vh = msg('Z14', 'S18'); console.log('RAW14VH', vh.raw_payload)
  show('Z14VH no 321', mut(vh, /^DTM\+91/, []))
  const v = msg('Z14', 'S17')
  show('Z14V dup 217', mut(v, 'CAV+Z04', ['CAV+Z04', 'CCI++Z04', 'CAV+Z03']))
  show('Z14V IT other id', mut(v, /^NAD\+IT/, 'NAD+IT+735123456789012352::9+++Street+City++12345+SE'))
})
