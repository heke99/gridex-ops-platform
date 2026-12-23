// r4456: R5.22
import {describe,expect,it} from 'vitest'
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {prodatSequenceRejection} from '@/lib/ediel/prodat/prodatAckMessageFunction'
import {prodatLaterRegistersWithWrongSequence,prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {mixedZ04Parts} from './helpers/mixedZ04Fixture'
import {source} from './fixtures/prodat-identity'
import {qty,raw} from './fixtures/prodat-register'

/** One meter with registers 1 and 2, then a second meter. */
const wire=(numbers:readonly string[],change?:(parts:ReturnType<typeof mixedZ04Parts>)=>void)=>{
 const parts=mixedZ04Parts()
 parts.splice(parts.findIndex(part=>part[0]==='LIN'&&part[1]==='2')+1,0,qty('20'))
 change?.(parts)
 const lines=parts.flatMap((part,index)=>part[0]==='LIN'?[index]:[])
 lines.forEach((index,position)=>{parts[index]=[parts[index][0],numbers[position],...parts[index].slice(2)]})
 return raw(parts,'Z04')
}
const answer=(payload:string)=>{
 const decision=resolveCanonicalRuntimeDecision(source(payload,'Z04')),plan=decision.responsePlan.find(row=>row.family==='APERAK')
 return {decision,plan,errors:(plan?.applicationErrors??[]).map(error=>[error.ercCode,error.fieldCode,error.prodatOccurrence?.lineIndex])}
}
const rejection=(payload:string,errors?:Parameters<typeof prodatSequenceRejection>[0]['errors'])=>
 prodatSequenceRejection({sourceWire:tokenizeEdifact(payload),messageCode:'Z04',errors})

describe('R5.22: field 314 rejects the whole PRODAT',()=>{
 it('accepts 1, 2, 3',()=>{
  const payload=wire(['1','2','3']),{plan,errors}=answer(payload)
  expect(plan).toMatchObject({outcome:'positive'});expect(errors).toEqual([])
  expect(rejection(payload)).toEqual({defect:false,qualified:false})
 })
 it.each([
  [['1','3','4'],[1,2]],[['2','1','3'],[0,1]],[['1','1','2'],[1,2]],[['2','3','4'],[0,1,2]],[['1','2','4'],[2]],
 ])('answers %j with field 314 only, also inside one meter with two registers',(numbers,lines)=>{
  const payload=wire(numbers),{decision,plan,errors}=answer(payload)
  expect(decision).toMatchObject({syntaxDecision:'accepted',applicationDecision:'rejected'})
  expect(plan).toMatchObject({outcome:'negative'})
  expect(errors).toEqual(lines.map(line=>['42','314',line]))
  expect(rejection(payload,plan!.applicationErrors)).toEqual({defect:true,qualified:true})
 })
 it('still names a real error of the later register and of the second meter',()=>{
  const payload=wire(['1','3','4'],parts=>{
   const second=parts.findIndex(part=>part[0]==='LIN'&&part[1]==='2')
   parts.splice(second+1,1)
   parts.splice(parts.findIndex((part,index)=>index>second+1&&part[0]==='DTM'&&(part[1] as string[])[0]==='92'),1)
  })
  const {errors}=answer(payload)
  expect(errors).toEqual(expect.arrayContaining([['42','314',1],['42','314',2],['41','213',1],['41','210',2]]))
  expect(errors).toHaveLength(4)
 })
 it('does not let the exception reopen the register chain',()=>{
  const {segments,una}=tokenizeEdifact(wire(['1','3','4']))
  expect([...prodatLaterRegistersWithWrongSequence(segments,una,'Z04')]).toEqual([1])
  expect(prodatRegisterGroups(segments,una,'Z04').groups.map(group=>group.validRegisterChain)).toEqual([false,false,false])
  expect([...prodatLaterRegistersWithWrongSequence(segments,una,'Z09')]).toEqual([])
  const healthy=tokenizeEdifact(wire(['1','2','3']))
  expect([...prodatLaterRegistersWithWrongSequence(healthy.segments,healthy.una,'Z04')]).toEqual([])
 })
 it('needs both the physical defect and its own qualified error',()=>{
  const broken=wire(['1','3','4']),errors=answer(broken).plan!.applicationErrors!
  expect(rejection(wire(['1','2','3']),errors)).toEqual({defect:false,qualified:false})
  expect(rejection(broken)).toEqual({defect:true,qualified:false})
  expect(rejection(broken,errors.slice(0,1))).toEqual({defect:true,qualified:false})
  expect(rejection(broken,[{ercCode:'42',fieldCode:'314',text:'Felaktigt'}])).toEqual({defect:true,qualified:false})
  expect(prodatSequenceRejection({sourceWire:null})).toEqual({defect:false,qualified:false})
 })
})
