// ediel-defect: E-A903-KODER
// Energiprodukt (506): hållningen före TGT behålls, men operatörens beslut slutar alltid i en
// negativ APERAK vars ERC och A904 kommer ur regelns vidFel.
import {syntheticPriorContext} from './fixtures/prodat-prior-flow-adapter'
import {assertPriorPermissionContext} from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {beforeEach,describe,it,expect,vi} from 'vitest'
import {validateProdatPermissionMessage} from '@/lib/ediel/testing/prodatPermissionEngine'
import {assertIncomingProdatEnergyProductReview,operatorEnergyProductAperakDecision,operatorEnergyProductAperakErrors} from '@/lib/ediel/prodat/prodatEnergyProduct'
import {getRule} from '@/lib/ediel/rules/registry'
import {permissionMessage} from './fixtures/prodat-energy-product'
import type {EdielMessageRow} from '@/lib/ediel/types'
const state=vi.hoisted(()=>({db:[] as string[]}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:(name:string)=>{state.db.push(name);throw Error('EXTERNAL_DB')}}}))
import {resolveAndStoreProdatAperakErrors} from '@/lib/ediel/testing/aperakErrorRuleRegistry'

const path='app/admin/ediel/actions.part-3.ts',file=ts.createSourceFile(path,readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true)
const declaration=file.statements.find((s):s is ts.FunctionDeclaration=>ts.isFunctionDeclaration(s)&&s.name?.text==='resolveBackendAperakDecision')!
const js=ts.transpileModule(declaration.getText(file).replace('export ',''),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
const effects:string[]=[]
const deps={assertIncomingProdatEnergyProductReview,operatorEnergyProductAperakDecision,validateProdatPermissionMessage,assertPriorPermissionContext,resolveAndStoreProdatAperakErrors,
 resolveTgtTestDataForAckAction:async()=>{effects.push('tgt');return {testData:null,selectedRow:null}},
 resolveProdatPermissionContextForAck:async(m:EdielMessageRow)=>{effects.push('context');return syntheticPriorContext(m,true)},
 createEdielMessageEvent:async()=>{effects.push('event')},
}
type Decision={outcome:string;applicationErrors:{ercCode:string;fieldCode:string;text:string}[]|null;backendRuleKeys:string[]}
const resolver=new Function(...Object.keys(deps),`${js};return resolveBackendAperakDecision`)(...Object.values(deps)) as (p:Record<string,unknown>)=>Promise<Decision>
beforeEach(()=>{effects.length=0;state.db=[]})

describe('operatörens beslut om ett hållet energiproduktfel',()=>{
 for(const [energy,rule] of [[null,'PRODAT-MOTT-506-SAKNAS'],['INVALID','PRODAT-MOTT-506-FEL']] as const){
  it(`Z14/${energy}: utan beslut hålls flödet före TGT`,async()=>{
   await expect(resolver({actorUserId:'a',sourceMessage:permissionMessage('Z14','S17',energy),roleCode:'supplier'})).rejects.toThrow('PRODAT_ENERGY_PRODUCT_ACK_REVIEW_REQUIRED')
   expect(effects).toEqual([])
  })
  it(`Z14/${energy}: med beslut blir det negativ APERAK ur ${rule}.vidFel`,async()=>{
   const d=await resolver({actorUserId:'a',sourceMessage:permissionMessage('Z14','S17',energy),roleCode:'supplier',operatorEnergyProductDecision:true})
   const vidFel=getRule(rule).vidFel
   expect(d.outcome).toBe('negative')
   expect(d.applicationErrors).toEqual([expect.objectContaining({ercCode:vidFel.kod,fieldCode:'506'})])
   expect(d.backendRuleKeys).toEqual([rule])
   expect(effects).toEqual([]);expect(state.db).toEqual([])
  })
 }
 it('ett korrekt meddelande ger inga operatörsfel',()=>{
  expect(operatorEnergyProductAperakErrors(permissionMessage('Z14','S17').raw_payload)).toEqual([])
 })
})
