// ediel-defect: V2-Z14VH-321
import {describe,expect,it} from 'vitest'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {evaluateProdatFaltregler} from '@/lib/ediel/prodat/mottagning/registerregler'
import {periodAt} from '@/lib/ediel/rules/registry'
import {permissionWire} from './fixtures/prodat-energy-product'

describe.each(['2026-10-15T10:00:00Z','2027-05-01T10:00:00Z'])('%s Z14VH utan 321 mäts som 41/321 (läge logg), också utan originalets kontext',(at)=>{
 const run=(wire:string)=>{const t=tokenizeEdifact(wire);return evaluateProdatFaltregler({code:'Z14',subtype:'VH',rawSegments:t.segments.map(s=>s.raw),una:t.una,at})}
 const regel=(r:ReturnType<typeof run>)=>r.loggade.filter(u=>u.ruleId==='PRODAT-MOTT-321-Z14VH-KRAV')
 const full=permissionWire('Z14','S18')
 it('Z14VH med DTM+91 ger inget utfall',()=>{
  expect(full).toContain('DTM+91:')
  expect(regel(run(full))).toEqual([])
 })
 it('Z14VH utan DTM+91 loggas med regel-id och styr ingen kvittens',()=>{
  const r=run(full.replace(/DTM\+91:[^']*'/,''))
  expect(regel(r)).toEqual([expect.objectContaining({utfall:expect.objectContaining({status:'fail'}),objekt:0})])
  expect(r.issues.filter(i=>String(i.description).includes('PRODAT-MOTT-321-Z14VH-KRAV'))).toEqual([])
  expect(periodAt('PRODAT-MOTT-321-Z14VH-KRAV',at).lage).toBe('logg')
 })
 it('regeln gäller bara Z14VH',()=>{
  const t=tokenizeEdifact(full.replace(/DTM\+91:[^']*'/,''))
  const v=evaluateProdatFaltregler({code:'Z14',subtype:'V',rawSegments:t.segments.map(s=>s.raw),una:t.una,at})
  expect(v.loggade.filter(u=>u.ruleId==='PRODAT-MOTT-321-Z14VH-KRAV')).toEqual([])
 })
})
