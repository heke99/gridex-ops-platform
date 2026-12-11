// ediel-defect: G2-S05-532
import {describe,expect,it} from 'vitest'
import {utiltsRegisterKontroll} from '@/lib/ediel/utilts/registerKontroll'
import {periodAt} from '@/lib/ediel/rules/registry'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'

const at='2026-11-02T10:00:00Z'
const raw=(typ:string,t532:string)=>energyHandoffMessage().raw_payload!.replace('BGM+E66::260',`BGM+${typ}::260`)
 .replace("DTM+324:202607010000202607010015:719'",`DTM+324:202607010000202607010015:719'\nDTM+368:${t532}:203'`)
const mätt=(typ:string,t532:string)=>utiltsRegisterKontroll({rawPayload:raw(typ,t532),messageCode:typ,at}).loggade.filter(m=>m.ruleId==='UTILTS-MOTT-532-PERIODSLUT')

describe('S05: periodslut efter 532 mäts som 531 E50 (läge logg)',()=>{
 it('periodslut efter registrerings-/uppdateringstiden loggas',()=>{
  expect(mätt('S05','202607010010')).toEqual([expect.objectContaining({erc:null,vidFel:'531 E50',falt:'532'})])
 })
 it('periodslut före eller lika med 532 ger inget utfall; andra typer prövas inte',()=>{
  expect(mätt('S05','202607010020')).toEqual([])
  expect(mätt('S05','202607010015')).toEqual([])
  expect(mätt('E31','202607010010')).toEqual([])
  expect(periodAt('UTILTS-MOTT-532-PERIODSLUT',at).lage).toBe('logg')
 })
})
