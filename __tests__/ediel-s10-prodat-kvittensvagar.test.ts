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
import {buildAperakDraft} from '@/lib/ediel/ack'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {resolveCanonicalEdielPolicy} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {validateCanonicalPolicyFields} from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'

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
 const z15=(...tider:Array<readonly [string,string]>)=>msg('Z15','S17','CASE-ALPHA',
  object('Z15','S17').flatMap(p=>p[0]==='DTM'&&Array.isArray(p[1])&&p[1][0]==='164'?tider.map(([varde,format])=>['DTM',['164',varde,format]]):[p]) as never)
 const med327=(varde:string,format:string)=>resolveCanonicalRuntimeDecision(z15([varde,format]))
 // r4456 R5.22: en verklig period i stället för en tidpunkt ger 40 med A903=109. Provet krävde tidigare fält 327.
 it.each([['202610010000202610020000','719'],['2026100120261002','718']])('Z15 med 327 som period %s:%s får negativ APERAK 40/109',(varde,format)=>{
  const d=med327(varde,format)
  expect(d.prodatProcessingDisposition).toMatchObject({kind:'continue'})
  expect(errors(d)).toEqual([expect.objectContaining({erc:'40',falt:'109',outcome:'negative'})])
 })
 // r4456 R5.22: en trasig tidpunkt eller fel formatkod visar ingen period och ger fortfarande 42/327.
 it.each([['202613010000','203'],['202610010000','719'],['202610020000202610010000','719'],['202610010000202610020000','203'],['20261001','102'],
  // Samma start och slut är ingen period, och en period med ett ogiltigt datum är en trasig tidpunkt.
  ['202610010000202610010000','719'],['2026100120261001','718'],['202610010000202613020000','719'],['202613010000202610020000','719'],['2026100120261340','718']])('Z15 med felaktig tidpunkt %s:%s i 327 får 42/327',(varde,format)=>{
  expect(errors(med327(varde,format))).toEqual([expect.objectContaining({erc:'42',falt:'327',outcome:'negative'})])
 })
 it.each([
  ['två tidpunkter',[['202610010000','203'],['202610020000','203']]],
  ['två perioder',[['202610010000202610020000','719'],['202610010000202610020000','719']]],
  ['en tidpunkt och en period',[['202610010000','203'],['202610010000202610020000','719']]],
 ] as const)('Z15 med %s i två DTM+164 får 42/327, inte 40/109',(_namn,tider)=>{
  expect(errors(resolveCanonicalRuntimeDecision(z15(...tider)))).toEqual([expect.objectContaining({erc:'42',falt:'327',outcome:'negative'})])
 })
 it('svaret 40/109 byggs med egen kod, föreskriven text och eget ärende',()=>{
  const kalla=z15(['202610010000202610020000','719'])
  const applicationErrors=resolveCanonicalRuntimeDecision(kalla).responsePlan.find(p=>p.family==='APERAK')!.applicationErrors
  const svar=buildAperakDraft({sourceMessage:kalla,outcome:'negative',applicationErrors}).rawPayload!
  expect(svar).toContain('BGM+++34')
  expect(svar).toContain("ERC+40::260'FTX+AAO++109::260+En period anges där endast en dag/tidpunkt förväntas'")
  expect(svar.match(/ERC\+/g)).toHaveLength(1)
  expect(svar).toContain('RFF+LI:CASE-ALPHA')
 })
 // A903=109 är ett svar till avsändaren. I ett eget utgående Z15 är samma period ett fältfel som stoppar sändningen.
 it('en period i 327 i ett utgående Z15 stoppas som fältfel och ger ingen A903',()=>{
  const wire=String(z15(['202610010000202610020000','719']).raw_payload),tokens=tokenizeEdifact(wire)
  const policy=resolveCanonicalEdielPolicy({family:'PRODAT',messageCode:'Z15',subtypeOrReasonCode:'V',direction:'outbound',referenceDate:'2026-09-17',mode:'catalog_evidence',applicationReference:'23-DGI-PRODAT'})
  const fel=validateCanonicalPolicyFields({policy,rawPayload:wire,rawSegments:tokens.segments.map(row=>row.raw),una:tokens.una}).filter(issue=>issue.blocking)
  expect(fel.map(issue=>issue.prodatDiagnostic)).toContainEqual(expect.objectContaining({kind:'field',fieldNumber:'327',errorKind:'invalid'}))
  expect(fel.filter(issue=>issue.prodatDiagnostic?.kind==='application')).toEqual([])
 })
})
