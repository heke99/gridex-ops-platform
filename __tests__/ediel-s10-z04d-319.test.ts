// ediel-defect: G2-Z04D-319
// ediel-defect: G2-GRIDEX-319
import {describe,expect,it} from 'vitest'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {evaluateProdatFaltregler} from '@/lib/ediel/prodat/mottagning/registerregler'
import {periodAt} from '@/lib/ediel/rules/registry'
import {raw,line,characteristic} from './fixtures/prodat-register'
import {head} from './fixtures/prodat-identity'

const at='2026-10-15T10:00:00Z'
const PROD='735999000000000001',CONS='735999000000000002'
const wire=(refs:string[])=>raw([...head(),line('1',PROD,undefined,'9'),['DTM',['92','202610010000','203']],...characteristic('Z13','Z70'),
 ...refs.map(r=>['RFF',['Z07',r]]),['RFF',['LI','CASE1']]] as never,'Z04')
const loggade=(w:string,subtype='D')=>{const t=tokenizeEdifact(w);return evaluateProdatFaltregler({code:'Z04',subtype,rawSegments:t.segments.map(s=>s.raw),una:t.una,at}).loggade.map(u=>u.ruleId).filter(id=>id.startsWith('PRODAT-MOTT-319-'))}

describe('Z04D 319 (läge logg)',()=>{
 it('en referens till en annan anläggning ger inget utfall',()=>{expect(loggade(wire([CONS]))).toEqual([])})
 it('två RFF+Z07 mäts som 42/319',()=>{expect(loggade(wire([CONS,'735999000000000003']))).toContain('PRODAT-MOTT-319-EN-REFERENS')})
 it('319 lika med 209 mäts som 42/319',()=>{expect(loggade(wire([PROD]))).toContain('PRODAT-MOTT-319-SKILD-FRAN-209')})
 it('reglerna är i läget logg och gäller bara Z04D',()=>{
  for(const id of ['PRODAT-MOTT-319-EN-REFERENS','PRODAT-MOTT-319-SKILD-FRAN-209'])expect(periodAt(id,at).lage).toBe('logg')
  expect(loggade(wire([PROD]),'L')).toEqual([])
 })
})
