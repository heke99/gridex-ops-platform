// ediel-defect: F-ERR-MOTTAG
import {describe,expect,it} from 'vitest'
import {utiltsRegisterKontroll} from '@/lib/ediel/utilts/registerKontroll'
import {periodAt} from '@/lib/ediel/rules/registry'

const at='2026-11-02T10:00:00Z'
const err=(sts:string|null)=>["UNA:+.? '","UNB+UNOC:3+91100:ZZ+21660:ZZ+261101:1000+REF1++23-DDQ-ERR++1'","UNH+1+UTILTS:D:02B:UN:E5SE5A'",
 "BGM+ERR::260+ERR1+9+NA'","DTM+137:202611011000:203'","DTM+735:?+0100:406'","MKS+23+E02::260'","NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",
 "IDE+24+ERRT1'",...(sts?[sts]:[]),"RFF+TN:ORIG1'","UNT+12+1'","UNZ+1+REF1'"].join('\n')
const mätt=(raw:string)=>utiltsRegisterKontroll({rawPayload:raw,messageCode:'ERR',at}).loggade.filter(m=>m.ruleId==='UTILTS-MOTT-ERR-531-SAKNAS')

describe('mottagen UTILTS-ERR utan 531 mäts som 41/531 (läge logg)',()=>{
 it('ERR med avvisningsorsak ger inget utfall',()=>{expect(mätt(err("STS+E01::260+41+E10::260'"))).toEqual([])})
 it('ERR utan STS+E01 eller utan orsak loggas per transaktion',()=>{
  expect(mätt(err(null))).toEqual([expect.objectContaining({erc:'41',falt:'531',transaktion:'ERRT1'})])
  expect(mätt(err("STS+E01::260+41'"))).toEqual([expect.objectContaining({erc:'41',falt:'531'})])
  expect(periodAt('UTILTS-MOTT-ERR-531-SAKNAS',at).lage).toBe('logg')
 })
})

const mättRegel=(raw:string,id:string)=>utiltsRegisterKontroll({rawPayload:raw,messageCode:'ERR',at}).loggade.filter(m=>m.ruleId===id)
describe('mottagen UTILTS-ERR: 528 och 529 (läge logg)',()=>{
 it('528 annat än 41 mäts som 42/528',()=>{
  expect(mättRegel(err("STS+E01::260+41+E10::260'"),'UTILTS-MOTT-ERR-528-KOD')).toEqual([])
  expect(mättRegel(err("STS+E01::260+39+E10::260'"),'UTILTS-MOTT-ERR-528-KOD')).toEqual([expect.objectContaining({erc:'42',falt:'528',varde:'39'})])
 })
 it('saknad RFF+TN mäts som 41/529',()=>{
  const ok=err("STS+E01::260+41+E10::260'")
  expect(mättRegel(ok,'UTILTS-MOTT-ERR-529-SAKNAS')).toEqual([])
  expect(mättRegel(ok.replace("RFF+TN:ORIG1'\n",''),'UTILTS-MOTT-ERR-529-SAKNAS')).toEqual([expect.objectContaining({erc:'41',falt:'529'})])
 })
})
