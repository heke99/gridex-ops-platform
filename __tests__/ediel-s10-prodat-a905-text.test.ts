// ediel-defect: E-A905-KUNDID
// ediel-defect: G2-E6-A905-KAPNING
// r4456: R5.22
import {describe,expect,it} from 'vitest'
import {raw,input} from './fixtures/prodat-register'
import {head,own} from './fixtures/prodat-identity'
import {composeProdatAperakText} from '@/lib/ediel/prodat/prodatAperakText'
import {prodatFieldDiagnostic} from '@/lib/ediel/prodat/prodatFieldDiagnostic'

const wire=input(raw([...head(),...own('1','735123456789012345','CASE')]))
const invalid=(field:string,content:string,rawSegment=content)=>{
 const d=prodatFieldDiagnostic(field,'invalid',wire,wire.rawSegments,'S10',0)
 if(d.kind!=='field')throw new Error('field diagnostic expected')
 return composeProdatAperakText({...d,failureEvidence:[{content,raw:rawSegment,locator:'NAD+UD'} as never]})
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
 // Databasen läser inte ett svar med blanksteg före segmentslut, så texten får aldrig sluta med blanksteg.
 it.each([
  ['blanksteg sist i värdet','Abc ','Felaktigt Namn-elanvändare Abc'],
  ['tabb sist i värdet','Abc\t','Felaktigt Namn-elanvändare Abc'],
  ['blanksteg först och inuti','  A  b','Felaktigt Namn-elanvändare   A  b'],
  ['blanksteg där texten kapas',`${'X'.repeat(42)} Y`,`Felaktigt Namn-elanvändare ${'X'.repeat(42)}`],
  ['bara blanksteg före det som kapas bort',`${' '.repeat(50)}Abc`,'Felaktigt Namn-elanvändare Abc'],
 ])('%s ger en text utan blanksteg sist',(_namn,content,text)=>{
  expect(invalid('228',content)).toEqual({kind:'ready',text,fallback:'not_needed'})
 })
 it('ett värde av bara blanksteg återges som det mottagna segmentet',()=>{
  expect(invalid('228',' ',"NAD+UD+ID++ +Gatan ")).toEqual({kind:'ready',text:'Felaktigt Namn-elanvändare NAD+UD+ID++ +Gatan',fallback:'not_needed'})
 })
 it.each([[' ','unavailable','Postnr-elanvändare saknas'],['KUND ','included','Postnr-elanvändare saknas, kundid=KUND']])('kund-id %j efter ett saknat fält ger ingen text som slutar med blanksteg',(value,fallback,text)=>{
  const d=prodatFieldDiagnostic('231','missing',wire,wire.rawSegments,'S10',0)
  if(d.kind!=='field')throw new Error('field diagnostic expected')
  const ownReferences={objectId:{kind:'absent' as const},lineItemReference:{kind:'absent' as const},customerId:{kind:'present' as const,value}}
  expect(composeProdatAperakText({...d,occurrence:{...d.occurrence,ownReferences}})).toEqual({kind:'ready',text,fallback})
 })
 it('kort citat lämnas oförändrat',()=>{
  expect(invalid('228','Abc')).toMatchObject({kind:'ready',text:'Felaktigt Namn-elanvändare Abc'})
 })
})
