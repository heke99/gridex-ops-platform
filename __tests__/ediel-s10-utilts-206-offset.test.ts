// ediel-defect: G2-206-OFFSET
import {describe,expect,it} from 'vitest'
import {utiltsRegisterKontroll} from '@/lib/ediel/utilts/registerKontroll'
import {periodAt} from '@/lib/ediel/rules/registry'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'

const at='2026-11-02T10:00:00Z'
const kontroll=(raw:string)=>utiltsRegisterKontroll({rawPayload:raw,messageCode:'E66',at})
const regel=(k:ReturnType<typeof kontroll>)=>k.loggade.filter(m=>m.ruleId==='UTILTS-MOTT-206-SVENSK-OFFSET')

describe('UTILTS 206: svensk avsändare anger +0100 (läge logg)',()=>{
 const raw=energyHandoffMessage().raw_payload!.replace('DTM+735:?+0200:406','DTM+735:?+0100:406')
 it('fixturen är svensk (NAD+MS SVK/260) med +0100: inget utfall',()=>{
  expect(raw).toMatch(/NAD\+MS\+\d+:SVK:260/)
  expect(raw).toContain('DTM+735:?+0100:406')
  expect(regel(kontroll(raw))).toEqual([])
 })
 for(const offset of ['+0200','+0300'])it(`ensam ${offset} från svensk avsändare mäts som 42/206 i läget logg`,()=>{
  const k=kontroll(raw.replace('DTM+735:?+0100:406',`DTM+735:?${offset}:406`))
  expect(regel(k)).toEqual([expect.objectContaining({falt:'206',erc:'42',varde:offset})])
  expect(k.aktivaHuvud.filter(i=>i.aperakFieldCode==='206')).toEqual([])
  expect(periodAt('UTILTS-MOTT-206-SVENSK-OFFSET',at).lage).toBe('logg')
 })
 it('avsändare utan svenskt Ediel-id prövas inte',()=>{
  const foreign=raw.replace(/NAD\+MS\+(\d+):SVK:260/,'NAD+MS+5790000000001::9').replace('DTM+735:?+0100:406','DTM+735:?+0200:406')
  expect(regel(kontroll(foreign))).toEqual([])
 })
})
