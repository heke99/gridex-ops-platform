import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { split, join, fixUnt } from './wire'
import { FIELDS } from './fields'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
const z04 = (reason: string, extra: Parts[] = []): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']],
  ...characteristic('Z13',reason), ...characteristic('Z04','Z04'), ...characteristic('Z07','Z11'), ...characteristic('Z12','M',3), ...characteristic('Z15','Z32'), ...characteristic('Z14','L639Q',3),
  ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], ...extra, UD, IT, Z02]
const z02 = (reason: string): Parts[] => [...head(), L(), ...characteristic('Z13',reason), ...characteristic('Z04','Z04'), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT]
const z05 = (reason: string): Parts[] => [...head(), L(), ['DTM',['93','202610010000','203']], ...characteristic('Z13',reason), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02]
const BASE: Record<string, () => any> = {
  Z02L: () => source(raw(z02('Z22'),'Z02'),'Z02'), Z02LK: () => source(raw(z02('Z23'),'Z02'),'Z02'),
  Z04L: () => source(raw(z04('Z22'),'Z04'),'Z04'), Z04LK: () => source(raw(z04('Z23'),'Z04'),'Z04'), Z04C: () => source(raw(z04('Z24'),'Z04'),'Z04'),
  Z04A: () => source(raw(z04('Z26'),'Z04'),'Z04'), Z04D: () => source(raw(z04('Z70',[['RFF',['Z07','735123456789012345']]]),'Z04'),'Z04'), 'Z04-Z25': () => source(raw(z04('Z25'),'Z04'),'Z04'),
  Z05L: () => source(raw(z05('Z22'),'Z05'),'Z05'), Z05LK: () => source(raw(z05('Z23'),'Z05'),'Z05'), Z05C: () => source(raw(z05('Z24'),'Z05'),'Z05'), 'Z05-Z25': () => source(raw(z05('Z25'),'Z05'),'Z05'),
  Z06E: () => structuralOwnerSource('Z06','E34'), Z06F: () => structuralOwnerSource('Z06','E64'), Z06G: () => structuralOwnerSource('Z06','E32'),
  Z10M: () => structuralOwnerSource('Z10'),
  Z14V: () => msg('Z14','S17'), Z14VH: () => msg('Z14','S18'), Z14N: () => msg('Z14','Z96'),
  Z15V: () => msg('Z15','S17'), Z15VH: () => msg('Z15','S18'), Z15C: () => msg('Z15','Z24'),
}
function decide(row: any) {
  try {
    const d = resolveCanonicalRuntimeDecision(row)
    const errs = d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`))
    const contrl = d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome ?? 'none'
    return { syn: d.syntaxDecision, app: d.applicationDecision, contrl, errs }
  } catch (e: any) { return { syn: 'throw', app: String(e?.message ?? e).slice(0, 120), contrl: 'none', errs: [] } }
}
const out: any[] = []
describe('inbound', () => {
  for (const [variant, mk] of Object.entries(BASE)) it(variant, () => {
    const row = mk()
    const base = decide(row)
    out.push({ variant, field: '*', op: 'base', ...base })
    const parsed = split(row.raw_payload)
    for (const [field, ops] of Object.entries(FIELDS)) for (const op of Object.values(ops)) {
      const mod = op.apply(parsed.segs.map(s => s.map(e => [...e])))
      if (!mod) { out.push({ variant, field, op: op.kind, skip: true }); continue }
      const payload = join(parsed.una, fixUnt(mod))
      out.push({ variant, field, op: op.kind, ...decide({ ...row, raw_payload: payload }) })
    }
  })
  afterAll(() => fs.writeFileSync('<JMF>/b1/inbound_probe.json', JSON.stringify(out)))
})
