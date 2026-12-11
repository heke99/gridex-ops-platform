// ediel-defect: V2-Z06E-UD
import {describe,expect,it} from 'vitest'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {evaluateProdatFaltregler} from '@/lib/ediel/prodat/mottagning/registerregler'
import {periodAt} from '@/lib/ediel/rules/registry'
import {deathBody,deathRaw} from './fixtures/prodat-death-status'

const at='2026-10-15T10:00:00Z'
const run=(wire:string,subtype='E')=>{const t=tokenizeEdifact(wire);return evaluateProdatFaltregler({code:'Z06',subtype,rawSegments:t.segments.map(s=>s.raw),una:t.una,at})}
const regel=(r:ReturnType<typeof run>)=>r.loggade.filter(u=>u.ruleId==='PRODAT-MOTT-227-Z06E-KRAV')

describe('Z06E utan elanvändare (NAD+UD) mäts som 41/227 i läget logg',()=>{
 it('Z06E med NAD+UD ger inget utfall',()=>{
  expect(regel(run(deathRaw()))).toEqual([])
 })
 it('Z06E utan NAD+UD loggas och styr ingen kvittens',()=>{
  const r=run(deathRaw('Z06',deathBody().filter(p=>p[0]!=='NAD')))
  expect(regel(r)).toEqual([expect.objectContaining({utfall:expect.objectContaining({status:'fail'})})])
  expect(r.issues.filter(i=>String(i.description).includes('PRODAT-MOTT-227-Z06E-KRAV'))).toEqual([])
  expect(periodAt('PRODAT-MOTT-227-Z06E-KRAV',at).lage).toBe('logg')
 })
 it('regeln gäller bara Z06E',()=>{
  expect(regel(run(deathRaw('Z06',deathBody().filter(p=>p[0]!=='NAD')),'F'))).toEqual([])
 })
})
