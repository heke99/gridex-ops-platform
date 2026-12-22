// ediel-defect: G2-DTM51-DUBBEL
// ediel-defect: G2-D-327-PERIOD-109
// r4456: GR.02, R5.22
// Mottagna PRODAT som tidigare hölls utan kvittens får nu en negativ APERAK.
import {describe,expect,it,vi} from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {raw,line,characteristic} from './fixtures/prodat-register'
import {head,source} from './fixtures/prodat-identity'
import {expectGreyNote} from './helpers/greyNote'
import {msg,object} from './fixtures/prodat-prior-flow'

const errors=(d:ReturnType<typeof resolveCanonicalRuntimeDecision>)=>d.responsePlan.filter(p=>p.family==='APERAK').flatMap(p=>(p.applicationErrors??[]).map(e=>({erc:e.ercCode,falt:e.fieldCode,text:e.text,outcome:p.outcome})))

describe('steg 10: inga PRODAT-vägar till intern granskning utan kvittens',()=>{
 // r4456 GR.02: fält 212 är gråmarkerat. Provet krävde tidigare 42/212; felet noteras nu internt.
 it('Z04 med dubbel DTM+51 (212) noteras internt och ger ingen avvisning för fältet',()=>{
  const body=[...head(),line('1','735123456789012345',undefined,'9'),['DTM',['92','202610010000','203']],['DTM',['354','15','806']],
   ['DTM',['51','202610010000','203']],['DTM',['51','202610020000','203']],...characteristic('Z13','Z22'),...characteristic('Z04','Z03'),
   ['RFF',['MG','M1']],['RFF',['Z05','NET']],['RFF',['LI','CASE1']],['NAD','UD',['197001011234','','89'],'','Name','Street','City','','12345','SE']]
  const d=resolveCanonicalRuntimeDecision(source(raw(body as never,'Z04'),'Z04'))
  expect(errors(d).filter(x=>x.falt==='212')).toEqual([])
  expectGreyNote(d.issues,'212',{prodatDiagnostic:expect.objectContaining({errorKind:'invalid'})})
 })
 const med327=(varde:string,format:string)=>resolveCanonicalRuntimeDecision(msg('Z15','S17','CASE-ALPHA',
  object('Z15','S17').map(p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?['DTM',['164',varde,format]]:p) as never))
 // r4456 R5.22: en verklig period i stället för en tidpunkt ger 40 med A903=109. Provet krävde tidigare fält 327.
 it.each([['202610010000202610020000','719'],['2026100120261002','718']])('Z15 med 327 som period %s:%s får negativ APERAK 40/109',(varde,format)=>{
  const d=med327(varde,format)
  expect(d.prodatProcessingDisposition).toMatchObject({kind:'continue'})
  expect(errors(d)).toEqual([expect.objectContaining({erc:'40',falt:'109',outcome:'negative'})])
 })
 // r4456 R5.22: en trasig tidpunkt eller fel formatkod visar ingen period och ger fortfarande 42/327.
 it.each([['202613010000','203'],['202610010000','719'],['202610020000202610010000','719'],['202610010000202610020000','203'],['20261001','102']])('Z15 med felaktig tidpunkt %s:%s i 327 får 42/327',(varde,format)=>{
  expect(errors(med327(varde,format))).toEqual([expect.objectContaining({erc:'42',falt:'327',outcome:'negative'})])
 })
})
