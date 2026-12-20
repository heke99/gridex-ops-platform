import {prodatAckObjectScopes} from '@/lib/ediel/prodat/prodatAckMessageFunction'
import {expect,it} from 'vitest'
import {renderAperakEdiel} from '@/lib/ediel/aperakEngine'
import {EdifactEnvelopeCodec} from '@/lib/ediel/core/edifactEnvelopeCodec'
import {tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
function input(scope:'two'|'single'='two'){const raw=EdifactEnvelopeCodec.encode({sender:'12345',receiver:'54321',environment:'test',applicationReference:'23-DDQ-PRODAT',interchangeReference:'I',acknowledgementRequest:true,messages:[{messageReference:'M',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:['BGM+Z04+D+9+AB','DTM+137:202609301200:203','DTM+ZZZ:1:805','NAD+FR+12345:160:SVK+++++++SE','NAD+DO+54321:160:SVK+++++++SE','LIN+1++A:::9','RFF+LI:OWN-A',...(scope==='two'?['LIN+2++B:::9']:[])]}]});return {source:{id:'source',messageFamily:'PRODAT',messageCode:'Z04',rawPayload:raw},refs:{documentReference:'D'},externalReference:'ACK-D',transactionReference:'ACK-T',outcome:'positive' as const}}
it('holds a partial caller-selected BGM34 without inventing an outcome or borrowing missing sibling LI',()=>{const params=input(),wire=tokenizeEdifact(params.source.rawPayload),own=wire.segments.filter(t=>t.tag==='LIN');expect(()=>renderAperakEdiel({...params,prodatAcknowledgementLineIndices:[own[0].index]})).toThrow('APERAK_PRODAT_OBJECT_OUTCOME_MISSING');expect(()=>renderAperakEdiel(params)).toThrow('own_line_reference_required')})
it('renders a genuine single physical first-register object while retaining both own refs for the separate strict grammar gate',()=>{const params=input('single');const own=tokenizeEdifact(params.source.rawPayload).segments.find(t=>t.tag==='LIN')!;const result=renderAperakEdiel({...params,prodatAcknowledgementLineIndices:[own.index]});expect(result.segments.filter(s=>s.startsWith('RFF+LI:'))).toEqual(['RFF+LI:OWN-A']);expect(result.segments).toContain('RFF+Z07:A');expect(result.segments).not.toContain('RFF+Z07:B')})
it.each([[[]],[[-1]],[[999]]])('refuses empty/unknown caller projection %j',selection=>{expect(()=>renderAperakEdiel({...input(),prodatAcknowledgementLineIndices:selection})).toThrow('selected_scope_invalid')})
it('refuses a duplicate physical selection and a later register index',()=>{const params=input(),index=tokenizeEdifact(params.source.rawPayload).segments.find(t=>t.tag==='LIN')!.index;expect(()=>renderAperakEdiel({...params,prodatAcknowledgementLineIndices:[index,index]})).toThrow('selected_scope_invalid');params.source.rawPayload=params.source.rawPayload.replace('LIN+1++A','LIN+1+1:1+A').replace("LIN+2++B:::9'", "LIN+2+1:2+A:::9'");const later=tokenizeEdifact(params.source.rawPayload).segments.filter(t=>t.tag==='LIN')[1].index;expect(()=>renderAperakEdiel({...params,prodatAcknowledgementLineIndices:[later]})).toThrow('selected_scope_invalid')})

function z14Selection(lin:string, reason='Z96', code='Z14'){
  const params=input('single')
  params.source.messageCode=code
  params.source.rawPayload=params.source.rawPayload.replace('23-DDQ-PRODAT','23-DGI-PRODAT')
    .replace('BGM+Z04','BGM+'+code)
    .replace("LIN+1++A:::9'",lin+"'CCI++Z13'CAV+"+reason+"'CCI++Z23'CAV+A76'")
    .replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+4))
  const sourceWire=tokenizeEdifact(params.source.rawPayload)
  const index=sourceWire.segments.find(t=>t.tag==='LIN')!.index
  return {params:{...params,prodatAcknowledgementLineIndices:[index]},sourceWire,index}
}

it.each(['LIN+1','LIN+1+++1:1'])('Z14N selected ACK keeps the physical LI without inventing an identity for %s',lin=>{
  const {params,sourceWire,index}=z14Selection(lin)
  const rendered=renderAperakEdiel(params)
  expect(rendered.segments.filter(s=>s.startsWith('RFF+LI:'))).toEqual(['RFF+LI:OWN-A'])
  expect(rendered.segments.some(s=>s.startsWith('RFF+Z07:'))).toBe(false)
  expect(prodatAckObjectScopes({...params,sourceWire,messageCode:'Z14'})).toEqual([
    {objectId:null,identityAgency:null,firstLineIndex:index,lineItemReference:'OWN-A'}
  ])
})

it.each([['LIN+1+++1:1',' Z96','Z14'],['LIN+1+++1:BAD','Z96','Z14'],['LIN+1+++1:1','S17','Z14'],['LIN+1+++1:1','Z96','Z04'],
  ['LIN+1++BAD+1:1','Z96','Z14'],['LIN+2+++1:1','Z96','Z14']])('rejects invalid selection %s %s %s',(lin,reason,code)=>{
  const {params}=z14Selection(lin,reason,code)
  expect(()=>renderAperakEdiel(params)).toThrow(lin.startsWith('LIN+2')?'aperak_prodat_sequence_response_unqualified':'aperak_prodat_selected_scope_invalid')
})

it('does not extend the Z14N selection exception to a negative response',()=>{
  const {params,sourceWire}=z14Selection('LIN+1+++1:1')
  expect(()=>prodatAckObjectScopes({...params,sourceWire,messageCode:'Z14',outcome:'negative'})).toThrow('aperak_prodat_selected_scope_invalid')
})

it('selects two independent Z14N lines with their own LI and rejects partial selection',()=>{
  const {params}=z14Selection('LIN+1+++1:1')
  params.source.rawPayload=params.source.rawPayload.replace("UNT+", "LIN+2+++1:1'CCI++Z13'CAV+Z96'CCI++Z23'CAV+A76'RFF+LI:OWN-B'UNT+")
    .replace(/UNT\+(\d+)/,(_,n)=>'UNT+'+(Number(n)+6))
  const sourceWire=tokenizeEdifact(params.source.rawPayload)
  const indices=sourceWire.segments.filter(s=>s.tag==='LIN').map(s=>s.index)
  const selected={...params,prodatAcknowledgementLineIndices:indices}
  const result=renderAperakEdiel(selected)
  expect(result.segments.filter(s=>s.startsWith('RFF+LI:'))).toEqual(['RFF+LI:OWN-A','RFF+LI:OWN-B'])
  expect(result.segments.some(s=>s.startsWith('RFF+Z07:'))).toBe(false)
  expect(()=>renderAperakEdiel(params)).toThrow('APERAK_PRODAT_OBJECT_OUTCOME_MISSING')
  expect(()=>renderAperakEdiel({...selected,source:{...params.source,rawPayload:params.source.rawPayload.replace('OWN-B','OWN-A')}})).toThrow('aperak_prodat_selected_scope_invalid')
})
