import { it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(() => { throw new Error('NO_DB') }), from: vi.fn(() => { throw new Error('NO_DB') }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
const z04 = (reason: string): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']],
  ...characteristic('Z13',reason), ...characteristic('Z04','Z04'), ...characteristic('Z07','Z11'), ...characteristic('Z09','P'), ...characteristic('Z12','M',3), ...characteristic('Z15','Z32'), ...characteristic('Z14','L639Q',3),
  ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02]
function show(label: string, m: any) {
  try {
    const d: any = resolveCanonicalRuntimeDecision(m)
    const ap = d.responsePlan.find((p: any) => p.family === 'APERAK'); const ct = d.responsePlan.find((p: any) => p.family === 'CONTRL')
    console.log(`#### ${label}: syn=${d.syntaxDecision} app=${d.applicationDecision} contrl=${ct?.outcome} aperak=${ap ? ap.outcome : '-'} errs=${JSON.stringify((ap?.applicationErrors ?? []).map((e: any) => e.ercCode + '/' + e.fieldCode))} iss=${JSON.stringify(d.issues.map((i: any) => i.code).slice(0, 3))}`)
  } catch (e: any) { console.log(`#### ${label}: THROW ${String(e?.message ?? e).slice(0, 150)}`) }
}
const mut = (m: any, a: string, b: string | string[]) => {
  const segs = m.raw_payload.split("'").filter(Boolean)
  const out = segs.flatMap((x: string) => x === a ? (Array.isArray(b) ? b : [b]) : [x])
  if (out.join() === segs.join()) return { ...m, raw_payload: 'NOMATCH:' + a }
  const h = out.findIndex((s: string) => s.startsWith('UNH+')), t = out.findIndex((s: string) => s.startsWith('UNT+'))
  out[t] = out[t].replace(/^UNT\+\d+/, `UNT+${t - h + 1}`)
  return { ...m, raw_payload: out.join("'") + "'" }
}
const drop = (m: any, a: string) => mut(m, a, [])
it('z04', () => {
  const b = source(raw(z04('Z22'), 'Z04'), 'Z04')
  console.log('RAW', b.raw_payload)
  show('Z04L base', b)
  show('Z04L 313 missing', mut(b, 'BGM+Z04+D+9+AB', 'BGM+Z04+D+9'))
  show('Z04L 313 XX', mut(b, 'BGM+Z04+D+9+AB', 'BGM+Z04+D+9+XX'))
  show('Z04L 205 2099', mut(b, 'DTM+137:202609171200:203', 'DTM+137:209909171200:203'))
  show('Z04L 217 Z99', mut(b, 'CAV+Z04', 'CAV+Z99'))
  show('Z04L 220 Q', mut(b, 'CAV+P', 'CAV+Q'))
  show('Z04L 222 X', mut(b, 'CAV+:::M', 'CAV+:::X'))
  show('Z04L 254 Z99', mut(b, 'CAV+Z32', 'CAV+Z99'))
  show('Z04L 242 L999', mut(b, 'CAV+:::L639Q', 'CAV+:::L999'))
  show('Z04L 260 NETWORK', mut(b, 'RFF+Z05:NET', 'RFF+Z05:NETWORK'))
  show('Z04L 311 bad', { ...b, raw_payload: b.raw_payload.replace('23-DDQ-PRODAT', '99-XXX-PRODAT') })
  show('Z04L 312 E2SE9Z', { ...b, raw_payload: b.raw_payload.replace('E2SE6A', 'E2SE9Z') })
  show('Z04L 227 bad checksum', mut(b, 'NAD+UD+001::89++Synthetic+Street+City++12345+SE', 'NAD+UD+197001011235:SE2:260++Synthetic+Street+City++12345+SE'))
  show('Z04L 227 good pnr', mut(b, 'NAD+UD+001::89++Synthetic+Street+City++12345+SE', 'NAD+UD+197001011234:SE2:260++Synthetic+Street+City++12345+SE'))
  show('Z04L 227 orgnr 11', mut(b, 'NAD+UD+001::89++Synthetic+Street+City++12345+SE', 'NAD+UD+55600000001:SE1:260++Synthetic+Street+City++12345+SE'))
  show('Z04L 259 ZZZZ', mut(b, 'RFF+MG:METER', ['RFF+MG:METER', 'CCI++Z16', 'CAV+:::ZZZZ']))
  const z05 = source(raw([...head(), L(), ['DTM',['93','202610010000','203']], ...characteristic('Z13','Z22'), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02], 'Z05'), 'Z05')
  show('Z05L base', z05)
  show('Z05L +240', mut(z05, 'RFF+Z05:NET', ['RFF+Z05:NET', 'RFF+Z06:SER']))
})
it('z14z15', () => {
  const v = msg('Z14', 'S17'); console.log('RAW14', v.raw_payload)
  show('Z14V base', v)
  show('Z14V 217 Z99', mut(v, 'CAV+Z04', 'CAV+Z99'))
  show('Z14V 513 E99', mut(v, 'CAV+E19', 'CAV+E99'))
  show('Z14V 222 X', mut(v, 'CAV+:::D', 'CAV+:::X'))
  show('Z14V 260 SYLONG', mut(v, 'RFF+Z05:NET', 'RFF+Z05:SYLONG'))
  show('Z14V 316 missing', mut(v, 'NAD+UD+001::89++Synthetic+++++SE', 'NAD+UD+001::89++Synthetic'))
  show('Z14V 205 2099', mut(v, 'DTM+137:202609171200:203', 'DTM+137:209909171200:203'))
  const vh = msg('Z14', 'S18'); show('Z14VH base', vh)
  show('Z14VH no 321', vh.raw_payload.includes('DTM+91') ? drop(vh, vh.raw_payload.split("'").find((s: string) => s.startsWith('DTM+91'))) : { ...vh, raw_payload: 'NO321' })
  const z = msg('Z15', 'S17'); console.log('RAW15', z.raw_payload)
  show('Z15V base', z)
  show('Z15V 260 SYLONG', mut(z, 'RFF+Z05:NET', 'RFF+Z05:SYLONG'))
  show('Z15V 316 missing', mut(z, 'NAD+UD+001::89++Synthetic+++++SE', 'NAD+UD+001::89++Synthetic'))
  show('Z15V C829', mut(z, 'LIN+1++735123456789012345:::9', 'LIN+1++735123456789012345:::9+1:1'))
  show('Z15V 205 2099', mut(z, 'DTM+137:202609171200:203', 'DTM+137:209909171200:203'))
})
