// ediel-defect: E-UTILTS-DOC-SVK
// ediel-defect: E-UTILTS-A509-ROLL
import {describe,expect,it} from 'vitest'
import {renderAperakEdiel,utiltsDocumentListAgency} from '@/lib/ediel/aperakEngine'
import {energyHandoffMessage} from './helpers/utiltsObservationHandoff'

function render(mutate:(raw:string)=>string){
 const message=energyHandoffMessage()
 message.raw_payload=mutate(message.raw_payload!)
 return renderAperakEdiel({source:{id:message.id,messageFamily:'UTILTS',messageCode:'E66',rawPayload:message.raw_payload,messageReceivedAt:message.message_received_at,externalReference:'ROW'},
  refs:{documentReference:'DOC',messageReference:'UNH',interchangeReference:'UNB'},externalReference:'OWN-ACK',transactionReference:'OWN-DM',outcome:'positive'})
}

describe('UTILTS-APERAK huvud (steg 10)',()=>{
 it('DOC/1131=SVK bara för S01–S07; E-koder och ERR lämnar 1131 tom (U-F-108-1-09/APERAK)',()=>{
  for(const code of ['S01','S05','S07'])expect(utiltsDocumentListAgency(code)).toBe('SVK')
  for(const code of ['E66','E30','E31','E72','E73','E74','ERR',null])expect(utiltsDocumentListAgency(code)).toBe('')
  const result=render(raw=>raw)
  expect(result.segments.find(s=>s.startsWith('DOC+'))).toMatch(/^DOC\+E66::260\+/)
 })
 it('ogiltig 509 (BY) återges inte i svarshuvudet; giltig roll behålls (beslut E38)',()=>{
  const withRole=(role:string)=>(raw:string)=>raw.replace(/(NAD\+MR\+[^']*')/,`$1NAD+${role}'`)
  expect(render(withRole('BY')).segments).not.toContain('NAD+BY')
  expect(render(withRole('DDQ')).segments).toContain('NAD+DDQ')
 })
})
