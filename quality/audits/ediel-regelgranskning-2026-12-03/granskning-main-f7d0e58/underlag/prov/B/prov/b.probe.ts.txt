import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { msg } from '@/__tests__/fixtures/prodat-prior-flow'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { split, join, fixUnt, type Seg } from './wire'
const L = () => line('1','735123456789012345',undefined,'9')
const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
const z04 = (reason: string, extra: Parts[] = [], p217='Z04', p242='L639Q', p254='Z32'): Parts[] => [...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']],
  ...characteristic('Z13',reason), ...characteristic('Z04',p217), ...characteristic('Z07','Z11'), ...characteristic('Z12','M',3), ...characteristic('Z15',p254), ...characteristic('Z14',p242,3),
  ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], ...extra, UD, IT, Z02]
function decide(row: any) {
  try {
    const d = resolveCanonicalRuntimeDecision(row)
    const errs = d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`))
    const contrl = d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome ?? 'none'
    const ap = d.responsePlan.filter((i: any) => i.family === 'APERAK').map((i:any)=>i.outcome).join(',')
    return { syn: d.syntaxDecision, app: d.applicationDecision, contrl, aperak: ap, errs, reason: String((d as any).reason ?? (d as any).applicationReason ?? '').slice(0,160) }
  } catch (e: any) { return { syn: 'throw', app: String(e?.message ?? e).slice(0, 160), contrl: 'none', errs: [] } }
}
type Mut = (s: Seg[]) => Seg[] | null
const idx = (s: Seg[], f: (x: Seg) => boolean) => s.findIndex(f)
const isTag = (t: string, q?: string) => (x: Seg) => x[0][0] === t && (q === undefined || x[1]?.[0] === q)
function mutate(row: any, m: Mut) { const p = split(row.raw_payload); const out = m(p.segs.map(s => s.map(e => [...e]))); if (!out) return null; return { ...row, raw_payload: join(p.una, fixUnt(out)) } }
const out: Record<string, any> = {}
function run(name: string, row: any) { out[name] = row ? decide(row) : 'skip' }
const FTX: Seg = [['FTX'],['AAO'],[''],[''],['Fritext']]
describe('B', () => {
  it('struktur', () => {
    const base = source(raw(z04('Z22'),'Z04'),'Z04')
    run('Z04L base', base)
    // header FTX x1, x2 (after header DTMs, before first NAD)
    run('hdrFTX1', mutate(base, s => { const i = idx(s, isTag('NAD')); s.splice(i, 0, FTX); return s }))
    run('hdrFTX2', mutate(base, s => { const i = idx(s, isTag('NAD')); s.splice(i, 0, FTX, FTX); return s }))
    run('linFTX1', mutate(base, s => { const i = idx(s, isTag('QTY')); s.splice(i, 0, FTX); return s }))
    run('linFTX2', mutate(base, s => { const i = idx(s, isTag('QTY')); s.splice(i, 0, FTX, FTX); return s }))
    run('SG4x3', mutate(base, s => { const i = idx(s, isTag('NAD','DO')); s.splice(i+1, 0, [['NAD'],['FR'],['99999','160','SVK'],[''],[''],[''],[''],[''],[''],['SE']]); return s }))
    run('SG6x1', mutate(base, s => { const i = idx(s, isTag('NAD','FR')); s.splice(i+1, 0, [['RFF'],['XA','5560000000']]); return s }))
    run('SG6x2', mutate(base, s => { const i = idx(s, isTag('NAD','FR')); s.splice(i+1, 0, [['RFF'],['XA','5560000000']], [['RFF'],['XA','5560000001']]); return s }))
  })
  it('z06-210', () => {
    for (const [v, r] of [['E','E34'],['F','E64'],['G','E32']] as const) {
      const base = structuralOwnerSource('Z06', r)
      run(`Z06${v} base`, base)
      run(`Z06${v} 210 del`, mutate(base, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s.splice(i,1); return s }))
      run(`Z06${v} 210 bad`, mutate(base, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s[i][1] = ['92','202613990000','203']; return s }))
      run(`Z06${v} 210 fmt`, mutate(base, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s[i][1] = ['92','20261001','102']; return s }))
      run(`Z06${v} 210 future20y`, mutate(base, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s[i][1] = ['92','204610010000','203']; return s }))
    }
  })
  it('z15-223', () => {
    for (const [v, own, tests] of [['Z15V','S17',['S18','Z24']],['Z15VH','S18',['S17','Z24']],['Z15C','Z24',['S17','S18']]] as const) {
      const base = msg('Z15', own)
      run(`${v} base`, base)
      for (const t of tests) run(`${v} 223=${t}`, mutate(base, s => { const i = idx(s, isTag('CCI')) ; const j = s.findIndex((x,k)=>k>i && x[0][0]==='CAV' && s[k-1][2]?.[0]==='Z13'); if (j<0) return null; s[j][1] = [t]; return s }))
    }
  })
  it('exempel', () => {
    run('Z04D ex 217=Z02 242=L641', source(raw(z04('Z70',[['RFF',['Z07','735123456789012345']]],'Z02','L641','Z32'),'Z04'),'Z04'))
    run('Z04D ctl 217=Z04 L639Q', source(raw(z04('Z70',[['RFF',['Z07','735123456789012345']]]),'Z04'),'Z04'))
    const f = structuralOwnerSource('Z06','E64')
    run('Z06F ex 217=Z02 L917 Z32 60', mutate(f, s => { for (let k=1;k<s.length;k++){ const c=s[k-1]; if(c[0][0]!=='CCI')continue; const q=c[2]?.[0]; if(q==='Z04')s[k][1]=['Z02']; if(q==='Z15')s[k][1]=['Z32']; if(q==='Z14')s[k][1]=['','','','L917','8716867000030'] } const d=idx(s,isTag('DTM','354')); if(d>=0)s[d][1]=['354','60','806']; return s }))
    run('Z06F ctl 217=Z04 L917 Z31', mutate(f, s => { for (let k=1;k<s.length;k++){ const c=s[k-1]; if(c[0][0]!=='CCI')continue; const q=c[2]?.[0]; if(q==='Z15')s[k][1]=['Z31']; if(q==='Z14')s[k][1]=['','','','L917','8716867000030'] } return s }))
    const g = structuralOwnerSource('Z06','E32')
    run('Z06G ex Z01 L917 Z31', mutate(g, s => { for (let k=1;k<s.length;k++){ const c=s[k-1]; if(c[0][0]!=='CCI')continue; const q=c[2]?.[0]; if(q==='Z04')s[k][1]=['Z01']; if(q==='Z15')s[k][1]=['Z31']; if(q==='Z14')s[k][1]=['','','','L917','8716867000030'] } return s }))
    run('Z10 base', structuralOwnerSource('Z10'))
    run('Z14V base', msg('Z14','S17')); run('Z14N base', msg('Z14','Z96')); run('Z15V base', msg('Z15','S17')); run('Z15C base', msg('Z15','Z24'))
  })
  it('tgt', () => {
    const z10 = structuralOwnerSource('Z10')
    run('Z10 same meter', mutate(z10, s => { const i = idx(s, isTag('RFF','MG')); const j = idx(s, isTag('RFF','Z02')); if(i<0||j<0) return null; s[j][1] = ['Z02', s[i][1][1]]; return s }))
    run('Z10 no 214', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s.splice(k-1,2); return s } } return null }))
    run('Z10 214=0', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s[k][1]=['','','','0']; return s } } return null }))
    run('Z06F no 218', mutate(structuralOwnerSource('Z06','E64'), s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z05'){ s.splice(k-1,2); return s } } return null }))
    run('Z05LK base', source(raw([...head(), L(), ['DTM',['93','202610010000','203']], ...characteristic('Z13','Z23'), ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02],'Z05'),'Z05'))
  })
  afterAll(() => fs.writeFileSync(__dirname + '/b.out.json', JSON.stringify(out, null, 1)))
})
