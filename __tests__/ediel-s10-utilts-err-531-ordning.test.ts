// ediel-defect: G-E7-UTILTS-531-ORDNING
import {describe,expect,it} from 'vitest'
import {decideUtiltsRuntimeAckPlan,type UtiltsRuntimeFacts,type UtiltsRuntimeValidation} from '@/lib/ediel/utiltsEngine'
import type {EdielMessageRow} from '@/lib/ediel/types'

const functional=(code:string,ref:string)=>({severity:'error' as const,kind:'functional' as const,code:`F_${code}`,title:code,description:code,utiltsErrCode:code,referenceQualifier:'TN',referenceNumber:ref,lineItemReference:ref})
const plan=(issues:UtiltsRuntimeValidation['issues'])=>decideUtiltsRuntimeAckPlan({
 message:{message_family:'UTILTS',environment:'production'} as EdielMessageRow,
 facts:{isUtiltsErr:false,messageCode:'E66'} as UtiltsRuntimeFacts,
 validation:{ok:false,syntaxOk:true,functionalOk:false,classification:'functional_rejected',issues} as UtiltsRuntimeValidation,
})

describe('UTILTS-ERR: ett 531 per transaktion i fast kontrollordning (beslut E7)',()=>{
 it('flera funktionsfel i samma transaktion ger bara det första i körordningen',()=>{
  const p=plan([functional('E10','TX-1'),functional('E50','TX-1'),functional('E29','TX-1'),functional('E50','TX-2')])
  expect(p.utiltsErrDetails).toEqual([
   expect.objectContaining({code:'E10',referenceNumber:'TX-1'}),
   expect.objectContaining({code:'E50',referenceNumber:'TX-2'}),
  ])
 })
 it('E87 viker för ett specifikare fel i samma transaktion',()=>{
  const p=plan([functional('E87','TX-1'),functional('E50','TX-1')])
  expect(p.utiltsErrDetails).toEqual([expect.objectContaining({code:'E50',referenceNumber:'TX-1'})])
 })
})
