// ediel-defect: G2-DTM51-DUBBEL
// ediel-defect: G2-D-327-PERIOD-109
// Mottagna PRODAT som tidigare hölls utan kvittens får nu en negativ APERAK.
import {describe,expect,it,vi} from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {raw,line,characteristic} from './fixtures/prodat-register'
import {head,source} from './fixtures/prodat-identity'
import {msg,object} from './fixtures/prodat-prior-flow'

const errors=(d:ReturnType<typeof resolveCanonicalRuntimeDecision>)=>d.responsePlan.filter(p=>p.family==='APERAK').flatMap(p=>(p.applicationErrors??[]).map(e=>({erc:e.ercCode,falt:e.fieldCode,text:e.text,outcome:p.outcome})))

describe('steg 10: inga PRODAT-vägar till intern granskning utan kvittens',()=>{
 it('Z04 med dubbel DTM+51 (212) kvitteras med 42/212 och kortad A905 i stället för PRODAT_APERAK_TEXT_UNREADY',()=>{
  const body=[...head(),line('1','735123456789012345',undefined,'9'),['DTM',['92','202610010000','203']],['DTM',['354','15','806']],
   ['DTM',['51','202610010000','203']],['DTM',['51','202610020000','203']],...characteristic('Z13','Z22'),...characteristic('Z04','Z03'),
   ['RFF',['MG','M1']],['RFF',['Z05','NET']],['RFF',['LI','CASE1']],['NAD','UD',['197001011234','','89'],'','Name','Street','City','','12345','SE']]
  const e=errors(resolveCanonicalRuntimeDecision(source(raw(body as never,'Z04'),'Z04'))).find(x=>x.falt==='212')
  expect(e).toMatchObject({erc:'42',outcome:'negative'})
  expect(e!.text.startsWith('Felaktigt Datum för första mätaravläsning 51:202610010000:203')).toBe(true)
  expect(Array.from(e!.text).length).toBeLessThanOrEqual(70)
 })
 it('Z15 med 327 som period får negativ APERAK, inte bara CONTRL',()=>{
  const body=object('Z15','S17').map(p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?['DTM',['164','202610010000202610020000','719']]:p)
  const d=resolveCanonicalRuntimeDecision(msg('Z15','S17','CASE-ALPHA',body as never))
  expect(d.prodatProcessingDisposition).toMatchObject({kind:'continue'})
  expect(errors(d)).toEqual([expect.objectContaining({falt:'327',outcome:'negative'})])
 })
})
