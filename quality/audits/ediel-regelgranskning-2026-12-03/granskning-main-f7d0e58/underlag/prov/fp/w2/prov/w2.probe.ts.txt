import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(() => { throw new Error('NO_DB') }), rpc: vi.fn(() => { throw new Error('NO_DB') }) } }))
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, source } from '@/__tests__/fixtures/prodat-identity'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { assessWithdrawal } from '@/lib/customer-cases/engine'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'
import { prodatCustomerNadSegment } from '@/lib/ediel/prodat/render/segments'
import { renderProdatDateField } from '@/lib/ediel/prodat/prodatDateFields'
import { split, join, fixUnt, type Seg } from './wire'
const out: Record<string, any> = {}
function decide(row: any) {
  try {
    const d = resolveCanonicalRuntimeDecision(row)
    const errs = d.responsePlan.filter((i: any) => i.family === 'APERAK' && i.outcome === 'negative').flatMap((i: any) => (i.applicationErrors ?? []).map((e: any) => `${e.ercCode}/${e.fieldCode}`))
    const contrl = d.responsePlan.find((i: any) => i.family === 'CONTRL')?.outcome ?? 'none'
    const ap = d.responsePlan.filter((i: any) => i.family === 'APERAK').map((i:any)=>i.outcome).join(',')
    return { syn: d.syntaxDecision, app: d.applicationDecision, contrl, aperak: ap, errs }
  } catch (e: any) { return { syn: 'throw', app: String(e?.message ?? e).slice(0, 160) } }
}
function mutate(row: any, m: (s: Seg[]) => Seg[] | null) { const p = split(row.raw_payload); const o = m(p.segs.map(s => s.map(e => [...e]))); if (!o) return null; return { ...row, raw_payload: join(p.una, fixUnt(o)) } }
const run = (n: string, row: any) => { out[n] = row ? decide(row) : 'skip' }
const idx = (s: Seg[], f: (x: Seg) => boolean) => s.findIndex(f)
const isTag = (t: string, q?: string) => (x: Seg) => x[0][0] === t && (q === undefined || x[1]?.[0] === q)
describe('w2', () => {
  it('withdrawal', () => {
    for (const d of ['2027-01-10T00:00:00+01:00']) {
      for (const now of ['2027-01-05T12:00:00+01:00','2027-01-07T12:00:00+01:00','2027-01-09T12:00:00+01:00']) {
        out[`withdrawal start=${d} now=${now}`] = (({scenario,switchCanBeStopped,cancellationRequired}) => ({scenario,switchCanBeStopped,cancellationRequired}))(assessWithdrawal({ caseType:'withdrawal', isDistanceAgreement:true, agreementCreatedAt:'2027-01-01T10:00:00+01:00', deliveryStartAt:d, prodatSentAt:'2027-01-02T10:00:00+01:00', now:new Date(now) }))
      }
    }
  })
  it('se2', () => {
    for (const pn of ['650102-2773','6501022773','19650102-2773','196501022773']) {
      const id = resolveSwedishProdatCustomerIdentity({ personal_number: pn, first_name:'A', last_name:'B' })
      out[`SE2 ${pn}`] = prodatCustomerNadSegment({ customerId:id.id, customerIdCodeListQualifier:id.qualifier, customerName:id.name, addressLines:['Gatan 1'], city:'Stad', postalCode:'12345' })
    }
  })
  it('327', () => {
    for (const s of ['2026-06-18T00:00:00+02:00','2027-04-01T00:00:00+02:00','2026-12-18T00:00:00+01:00']) out[`327 ${s}`] = renderProdatDateField('327', s)
  })
  it('z10-214', () => {
    const z10 = structuralOwnerSource('Z10')
    out['Z10 raw'] = z10.raw_payload
    run('Z10 base', z10)
    run('Z10 no 214', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s.splice(k-1,2); return s } } return null }))
    run('Z10 214=0', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s[k][1]=['','','','0']; return s } } return null }))
    run('Z10 214=-5', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s[k][1]=['','','','-5']; return s } } return null }))
    run('Z10 214=ABC', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z02'){ s[k][1]=['','','','ABC']; return s } } return null }))
    run('Z10 no 218', mutate(z10, s => { for (let k=1;k<s.length;k++){ if(s[k-1][0][0]==='CCI'&&s[k-1][2]?.[0]==='Z05'){ s.splice(k-1,2); return s } } return null }))
  })
  it('z06-210', () => {
    const f = structuralOwnerSource('Z06','E64')
    out['Z06F raw'] = f.raw_payload
    run('Z06F base', f)
    run('Z06F 210 bad', mutate(f, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s[i][1] = ['92','202613990000','203']; return s }))
    run('Z06F 210 del', mutate(f, s => { const i = idx(s, isTag('DTM','92')); if (i<0) return null; s.splice(i,1); return s }))
    run('Z06F 216 bad', mutate(f, s => { const i = idx(s, isTag('DTM','93')); if (i<0) return null; s[i][1] = ['93','202613990000','203']; return s }))
  })
  it('struktur', () => {
    const FTX: Seg = [['FTX'],['AAO'],[''],[''],['Fritext']]
    const L = () => line('1','735123456789012345',undefined,'9')
    const UD: Parts = ['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE']
    const IT: Parts = ['NAD','IT',['735123456789012345','','9'],'','','Street','City','','12345','SE']
    const Z02: Parts = ['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']
    const base = source(raw([...head(), L(), ['DTM',['92','202610010000','203']], ['DTM',['354','15','806']], ['QTY',['31','1000','KWH']], ...characteristic('Z13','Z22'), ...characteristic('Z04','Z04'), ...characteristic('Z07','Z11'), ...characteristic('Z12','M',3), ...characteristic('Z15','Z32'), ...characteristic('Z14','L639Q',3), ['RFF',['MG','METER']], ['RFF',['Z05','NET']], ['RFF',['LI','CASE']], UD, IT, Z02],'Z04'),'Z04')
    run('Z04L base', base)
    run('hdrFTX2', mutate(base, s => { const i = idx(s, isTag('NAD')); s.splice(i, 0, FTX, FTX); return s }))
    run('SG4x3', mutate(base, s => { const i = idx(s, isTag('NAD','DO')); s.splice(i+1, 0, [['NAD'],['FR'],['99999','160','SVK'],[''],[''],[''],[''],[''],[''],['SE']]); return s }))
    out['Z04 raw'] = base.raw_payload
  })
  afterAll(() => fs.writeFileSync(__dirname + '/w2.out.json', JSON.stringify(out, null, 1)))
})
