// Påståenden för C1a-fynden (körs utanför repot mot WT f7d0e58)
import {describe,it,expect,vi} from 'vitest'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: vi.fn(), createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
import { structuralOwnerSource } from './helpers/structuralOwnerFixtures'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { raw, line, characteristic, type Parts } from './fixtures/prodat-register'
import { head, source } from './fixtures/prodat-identity'
const fix=(m:any)=>{const segs=(m.raw_payload as string).split("'");const h=segs.findIndex(x=>x.startsWith('UNH'));const t=segs.findIndex(x=>x.startsWith('UNT'));segs[t]=segs[t].replace(/^UNT\+\d+/,'UNT+'+(t-h+1));return {...m,raw_payload:segs.join("'")}}
const aperak=(m:any)=>{const d:any=resolveCanonicalRuntimeDecision(fix(m));const a=d.responsePlan.find((p:any)=>p.family==='APERAK');return {outcome:a?.outcome,errors:(a?.applicationErrors??[]).map((e:any)=>e.ercCode+'/'+e.fieldCode)}}
const UD=(id:string):Parts=>['NAD','UD',[id,'SE2','260'],'','Anna Andersson','Storgatan 1','Stockholm','','11122','SE']
const IT:Parts=['NAD','IT',['735999000000000001','','9'],'','','Storgatan 1','Stockholm','','11122','SE']
const z02=(extra:Parts[]=[],id='197001011234')=>{const body=[...head(),line('1','735999000000000001',undefined,'9'),...characteristic('Z04','Z04'),...characteristic('Z13','Z22'),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],...extra,UD(id),IT] as Parts[];const w=raw(body,'Z02').replace('+S+R+','+12345:14+54321:14+');return {...source(w,'Z02'),parsed_payload:{subtype:'L'}} as any}
describe('C1a',()=>{
 it('Z05L: DTM+137 i framtiden godtas (V2-205)',()=>{
  const body=[...head(),line('1','735999000000000001',undefined,'9'),['DTM',['93','202611010000','203']],...characteristic('Z13','Z22'),['RFF',['Z05','NET']],['RFF',['LI','CASE-1']],UD('197001011234'),IT,['NAD','Z02',['11111','160','SVK']]] as Parts[]
  const w=raw(body,'Z05').replace('+S+R+','+12345:14+54321:14+').replace('DTM+137:202609171200:203','DTM+137:203012311200:203')
  expect(w).toContain('DTM+137:2030')
  expect(aperak({...source(w,'Z05'),parsed_payload:{subtype:'L'}}).outcome).toBe('positive')
 })
 const z4=structuralOwnerSource('Z04')
 it('Z04L: två RFF+LI i samma LIN ger positiv APERAK (FEL mot F-010)',()=>{
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("RFF+LI:CASE-1'","RFF+LI:CASE-1'RFF+LI:CASE-9'")}).outcome).toBe('positive')
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z22'CCI++Z13'CAV+Z22'")}).errors).toContain('42/223')
 })
 it('Z04L: 260 med fyra tecken godtas (V2-260)',()=>{
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("RFF+Z05:NET-1'","RFF+Z05:ABCD'")}).outcome).toBe('positive')
 })
 it('Z04L: 223 saknas 41, ogiltig 42; 508=0 ger 42/508; LIN-sekvens 2 ger 42/314',()=>{
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","")}).errors).toContain('41/223')
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("CCI++Z13'CAV+Z22'","CCI++Z13'CAV+Z99'")}).errors).toContain('42/223')
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace("DTM+354:15:806'","DTM+354:0:806'")}).errors).toContain('42/508')
  expect(aperak({...z4,raw_payload:z4.raw_payload!.replace('LIN+1++','LIN+2++')}).errors).toContain('42/314')
 })
 it('Z02L: extra --fält ignoreras, NA godtas, saknad 313 ger 41/313',()=>{
  expect(aperak(z02([['DTM',['92','202610010000','203']],['RFF',['ANJ','AGR']],['NAD','Z02',['11111','160','SVK']]])).outcome).toBe('positive')
  const na=z02();na.raw_payload=na.raw_payload.replace('BGM+Z02+D+9+AB','BGM+Z02+D+9+NA');expect(aperak(na).outcome).toBe('positive')
  const miss=z02();miss.raw_payload=miss.raw_payload.replace('BGM+Z02+D+9+AB','BGM+Z02+D+9');expect(aperak(miss).errors).toContain('41/313')
 })
 it('Z02L: SE2 med fel kontrollsiffra eller 10 siffror godtas (C1-SE2)',()=>{
  expect(aperak(z02([],'197001011235')).outcome).toBe('positive')
  expect(aperak(z02([],'7001011234')).outcome).toBe('positive')
 })
})
