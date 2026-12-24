// r4456: NY.31
import { expect, it } from 'vitest'
import { registerCodeReview, requireRegisterInvestigations, registerCodeStatus } from '@/lib/ediel/prodat/registerCodes'
import { source } from './fixtures/prodat-identity'
import { alphabets, characteristic, common, line, raw } from './fixtures/prodat-register'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

const field = (code:string)=>characteristic('Z16',code,3)
const wire = (code:string)=>source(raw([line('1','A'),...common('A','Prov'),...field(code)]),'Z04')
it('använder exakt kod i fält 259 och skiljer två tvetydiga koder från de entydiga',()=>{
  const results=Array.from({length:1000},(_,i)=>registerCodeStatus(String(i)))
  expect(results.filter(x=>x==='known')).toHaveLength(114)
  expect(results.filter(x=>x==='ambiguous')).toHaveLength(2)
  for(const code of ['101','201','402','412','901'])expect(registerCodeStatus(code)).toBe('known')
  for(const code of ['217','635','00201','201 ','999','constructor'])expect(registerCodeStatus(code)).toBe('unknown')
})
it.each(alphabets.map(a=>[a] as const))('behåller första LIN och varje registers eget läge med UNA %s',a=>{
  const message=source(raw([line('1','A','1'),...common('A','Prov'),...field('901'),
    line('2','A','2'),...field('999'),line('3','B'),...common('B','Prov'),...field('201')],'Z04',a),'Z04')
  const indices=tokenizeEdifact(message.raw_payload!).segments.filter(s=>s.tag==='LIN').map(s=>s.index)
  const rows=registerCodeReview(message)
  expect(rows).toMatchObject([
    {objectId:'A',registerIndex:'1',code:'901',status:'known',lineIndex:indices[0]},
    {objectId:'A',registerIndex:'2',code:'999',status:'unknown',lineIndex:indices[0],registerLineIndex:indices[1]},
    {objectId:'B',status:'known',lineIndex:indices[2]},
  ])
  expect(requireRegisterInvestigations(rows.filter(r=>r.objectId==='B'),{actorUserId:'actor'})).toEqual([])
  expect(()=>requireRegisterInvestigations(rows,{actorUserId:'actor'})).toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
})
it('ignorerar annan familj, utgående trafik och utelämnat fält',()=>{
  expect(registerCodeReview({...wire('999'),message_family:'UTILTS'})).toEqual([])
  expect(registerCodeReview({...wire('999'),direction:'outbound'})).toEqual([])
  expect(registerCodeReview(source(raw([line('1','A')]),'Z04'))).toEqual([])
})
it.each(['632','633','999'])('kräver både skäl och vald betydelse för %s',code=>{
  const rows=registerCodeReview(wire(code))
  expect(rows[0].choices).toHaveLength(code==='999'?0:2)
  const input={actorUserId:'a',note:'Svar från ansvarigt nätbolag',registerMeanings:{[code]:rows[0].choices[1]??'Separat uppmätt energi'}}
  for(const data of [{...input,note:' '},{...input,registerMeanings:{}},{...input,actorUserId:''}])
    expect(()=>requireRegisterInvestigations(rows,data)).toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
  if(code!=='999')expect(()=>requireRegisterInvestigations(rows,{...input,registerMeanings:{[code]:'annan'}})).toThrow()
  expect(requireRegisterInvestigations(rows,input)).toMatchObject([{code,reason:input.note,actorUserId:'a',meaning:input.registerMeanings[code],reviewedAt:expect.any(String)}])
})

it('utreder inte räkneverksfält som saknar verkan vid avslut',()=>{
  const message=source(raw([line('1','A'),...field('999')],'Z05'),'Z05')
  expect(registerCodeReview(message)).toEqual([])
})
