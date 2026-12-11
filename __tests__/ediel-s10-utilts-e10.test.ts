// ediel-defect: F-E10
import {describe,expect,it} from 'vitest'
import {utiltsRegisterKontroll} from '@/lib/ediel/utilts/registerKontroll'
import {utiltsMatchedMeteringPoints} from '@/lib/ediel/utiltsEngine'
import {periodAt} from '@/lib/ediel/rules/registry'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'

const at='2026-11-02T10:00:00Z',POINT='735999260731000007'
const raw=(typ:string)=>energyHandoffMessage().raw_payload!.replace('BGM+E66::260',`BGM+${typ}::260`)
const matches=(meteringPointId:string|null)=>utiltsMatchedMeteringPoints({parsed_payload:{utiltsTransactionMatches:[{transactionReference:'T',externalMeteringPointId:POINT,meteringPointId}]}} as unknown as EdielMessageRow)
const e10=(typ:string,anlaggningar:ReadonlyMap<string,boolean>)=>utiltsRegisterKontroll({rawPayload:raw(typ),messageCode:typ,at,anlaggningar}).loggade.filter(m=>m.ruleId==='UTILTS-MOTT-E10-OKAND')

describe('F-E10: okänd anläggning i S02/S07 mäts som 531 E10 (läge logg)',()=>{
 it('matchningen ger känd/okänd per LOC+172',()=>{
  expect(matches('mp-1').get(POINT)).toBe(true)
  expect(matches(null).get(POINT)).toBe(false)
 })
 for(const typ of ['S02','S07'])it(`${typ} med okänd anläggning loggas med E10 och styr inte kvittensen`,()=>{
  expect(e10(typ,matches(null))).toEqual([expect.objectContaining({erc:null,vidFel:'531 E10',falt:'209',varde:'OKAND'})])
  expect(e10(typ,matches('mp-1'))).toEqual([])
 })
 it('utan matchning eller för E66 prövas inget; regeln är i läget logg',()=>{
  expect(e10('S02',new Map())).toEqual([])
  expect(e10('E66',matches(null))).toEqual([])
  expect(periodAt('UTILTS-MOTT-E10-OKAND',at).lage).toBe('logg')
 })
})
