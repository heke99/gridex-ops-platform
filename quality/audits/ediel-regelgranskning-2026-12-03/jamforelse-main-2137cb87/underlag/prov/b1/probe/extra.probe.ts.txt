import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { split, join, fixUnt, tag, q, S, type Seg } from './wire'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
const z04 = (reason: string): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']],
  ...characteristic('Z13',reason), ...characteristic('Z04','Z04'), ...characteristic('Z07','Z11'), ...characteristic('Z12','M',3), ...characteristic('Z15','Z32'), ...characteristic('Z14','L639Q',3),
  ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02]
const BASE: Record<string, () => any> = { Z04L: () => source(raw(z04('Z22'),'Z04'),'Z04'), Z06E: () => structuralOwnerSource('Z06','E34'), Z14V: () => msg('Z14','S17'), Z10M: () => structuralOwnerSource('Z10'), Z15V: () => msg('Z15','S17') }
function decide(row: any) { try { const d = resolveCanonicalRuntimeDecision(row)
  return { syn: d.syntaxDecision, app: d.applicationDecision, contrl: d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome, errs: d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`)), bgm: d.responsePlan.find((i:any)=>i.family==='APERAK')?.messageFunction } } catch (e: any) { return { syn: 'throw', app: String(e?.message).slice(0, 100) } } }
const mod = (f: (s: Seg[]) => Seg[]) => f
const ops: Record<string, (s: Seg[]) => Seg[]> = {
  '202del': s => s.map(x => tag(x) === 'BGM' ? [x[0], [''], ...x.slice(2)] : x),
  '202bad': s => s.map(x => tag(x) === 'BGM' ? [x[0], ['Z99'], ...x.slice(2)] : x),
  '223del': s => { const i = s.findIndex(x => tag(x) === 'CCI' && x[2]?.[0] === 'Z13'); const c = [...s]; c.splice(i, 2); return c },
  '223bad': s => { const i = s.findIndex(x => tag(x) === 'CCI' && x[2]?.[0] === 'Z13'); const c = [...s]; c[i + 1] = S('CAV', 'Z99'); return c },
  '314del': s => s.map(x => tag(x) === 'LIN' ? [x[0], [''], ...x.slice(2)] : x),
  '314bad': s => s.map(x => tag(x) === 'LIN' ? [x[0], ['2'], ...x.slice(2)] : x),
  '209blank': s => s.map(x => tag(x) === 'LIN' ? [x[0], x[1], x[2]] : x),
  '260bad': s => s.map(x => tag(x) === 'RFF' && q(x) === 'Z05' ? S('RFF', ['Z05', 'NETWORK']) : x),
  '220bad': s => { const i = s.findIndex(x => tag(x) === 'RFF'); const c = [...s]; c.splice(i, 0, S('CCI', '', 'Z09'), S('CAV', 'Q')); return c },
  '220ok': s => { const i = s.findIndex(x => tag(x) === 'RFF'); const c = [...s]; c.splice(i, 0, S('CCI', '', 'Z09'), S('CAV', 'P')); return c },
  '303add': s => { const i = s.findIndex(x => tag(x) === 'CCI'); const c = [...s]; c.splice(i, 0, S('FTX', 'AAI', '', '', ['hej'])); return c },
  '301add': s => { const i = s.findIndex(x => tag(x) === 'DTM' && q(x) === 'ZZZ'); const c = [...s]; c.splice(i + 1, 0, S('FTX', 'AAI', '', '', ['hej'])); return c },
  '307bad': s => { const i = s.findIndex(x => tag(x) === 'RFF'); const c = [...s]; c.splice(i, 0, S('CCI', '', 'Z08'), S('CAV', 'ZZZZ')); return c },
  '226long': s => s.map(x => tag(x) === 'RFF' && q(x) === 'LI' ? S('RFF', ['LI', 'X'.repeat(36)]) : x),
  '224empty': s => s.map(x => tag(x) === 'RFF' && q(x) === 'MG' ? S('RFF', ['MG', '']) : x),
  '231long': s => s.map(x => tag(x) === 'NAD' && q(x) === 'UD' ? (() => { const n = x.map(e => [...e]); n[8] = ['1234567890']; return n })() : x),
  '206bad': s => s.map(x => tag(x) === 'DTM' && q(x) === 'ZZZ' ? S('DTM', ['ZZZ', '2', '805']) : x),
  '205future': s => s.map(x => tag(x) === 'DTM' && q(x) === '137' ? S('DTM', ['137', '209912311200', '203']) : x),
}
const out: any[] = []
describe('extra', () => {
  for (const [variant, mk] of Object.entries(BASE)) it(variant, () => {
    const row = mk(); const p = split(row.raw_payload)
    out.push({ variant, op: 'base', ...decide(row) })
    for (const [name, f] of Object.entries(ops)) { try { const m = f(p.segs.map(s => s.map(e => [...e]))); out.push({ variant, op: name, ...decide({ ...row, raw_payload: join(p.una, fixUnt(m)) }) }) } catch (e: any) { out.push({ variant, op: name, err: String(e) }) } }
  })
  afterAll(() => fs.writeFileSync('<JMF>/b1/extra_probe.json', JSON.stringify(out)))
})
