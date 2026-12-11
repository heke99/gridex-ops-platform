// ediel-defect: E-A905-KUNDID
// ediel-defect: G2-E6-A905-KAPNING
import {describe,expect,it} from 'vitest'
import {raw,input} from './fixtures/prodat-register'
import {head,own} from './fixtures/prodat-identity'
import {composeProdatAperakText} from '@/lib/ediel/prodat/prodatAperakText'
import {prodatFieldDiagnostic} from '@/lib/ediel/prodat/prodatFieldDiagnostic'

const wire=input(raw([...head(),...own('1','735123456789012345','CASE')]))
const invalid=(field:string,content:string)=>{
 const d=prodatFieldDiagnostic(field,'invalid',wire,wire.rawSegments,'S10',0)
 if(d.kind!=='field')throw new Error('field diagnostic expected')
 return composeProdatAperakText({...d,failureEvidence:[{content,raw:content,locator:'NAD+UD'} as never]})
}

describe('PRODAT A905 (steg 10)',()=>{
 it('42/227 lyder "Felaktigt kund-id <värde>" (TGT 6.0.6)',()=>{
  expect(invalid('227','BAD')).toEqual({kind:'ready',text:'Felaktigt kund-id BAD',fallback:'not_needed'})
 })
 it('citat som inte ryms kortas till an..70 i stället för intern granskning',()=>{
  const r=invalid('228','X'.repeat(120))
  expect(r.kind).toBe('ready')
  if(r.kind==='ready'){expect(Array.from(r.text)).toHaveLength(70);expect(r.text.startsWith('Felaktigt Namn-elanvändare XXX')).toBe(true)}
 })
 it('kort citat lämnas oförändrat',()=>{
  expect(invalid('228','Abc')).toMatchObject({kind:'ready',text:'Felaktigt Namn-elanvändare Abc'})
 })
})
