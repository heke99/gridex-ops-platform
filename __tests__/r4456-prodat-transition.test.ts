// r4456: J10, J11. Synthetic interchange only. No queue, dispatch or activation.
import { expect, it } from 'vitest'
import { selectRulebookVersion, prodatInboundVersionDecision } from '@/lib/ediel/rulebook/versionSelector'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { parseProdatMessage } from '@/lib/ediel/prodat/parser'
import { reissueEdifactInterchangeReference, readEdifactInterchangeReference } from '@/lib/ediel/outbox/interchangeReissue'
import { characteristic, line, raw } from './fixtures/prodat-register'

const march = new Date('2027-03-31T21:59:59.999Z')
const april = new Date('2027-03-31T22:00:00Z')
const version = (code:string,asOf:Date) => selectRulebookVersion({family:'PRODAT',code,asOf})
it.each(['Z13','Z14','Z15','Z18','Z08'])('changes new %s at Stockholm midnight',code=>{
  expect(version(code,march).messageTypeToken).toBe('PRODAT:D:97A:UN:E2SE6A')
  expect(version(code,april).messageTypeToken).toBe('PRODAT:D:97A:UN:E2SE7A')
})
it.each(['2027-04-01','2027-04-14','2027-04-15'])('separates incoming overlap and new traffic %s',referenceDate=>{
  const verdict = (version:string)=>prodatInboundVersionDecision({referenceDate,version}).utfall.status
  expect(verdict('E2SE7A')).toBe('pass')
  expect(verdict('E2SE6A')).toBe(referenceDate.endsWith('15') ? 'fail' : 'pass')
  expect(selectRulebookVersion({family:'PRODAT',code:'Z14',referenceDate}).messageTypeToken).toContain('E2SE7A')
})

it.each(['21660','12345','67890'])('retains the original Z13 on a Z14 response and transport retry for %s',legal=>{
  const ref = 'R'+legal
  function wire(code:'Z13'|'Z14', sender:string, receiver:string) {
    const reply = code === 'Z14'
    return raw([
      ['NAD','FR',[sender,'160','SVK']], ['NAD','DO',[receiver,'160','SVK']],
      line('1','735999888000000017',undefined,'9'), ['RFF',['LI',ref]], ['RFF',['ANJ','AG'+legal]],
      ...characteristic('Z13','S17'),
    ],code).replace('23-DDQ','23-DGI').replace('260917','270'+(reply?'401':'331'))
      .replace('202609171200',reply?'202704011200':'202703311200').replace('E2SE6A',reply?'E2SE7A':'E2SE6A')
  }
  const original = wire('Z13',legal,'54321')
  const question = parseProdatMessage(original)
  const answer = parseProdatMessage(wire('Z14','54321',legal))
  expect(resolveCanonicalEdielPolicy({ family:'PRODAT', messageCode:'Z14', subtypeOrReasonCode:'V', direction:'inbound',
    referenceDate:'2027-04-01',associationAssignedCode:'E2SE7A',applicationReference:'23-DGI-PRODAT' }).associationAssignedCode).toBe('E2SE7A')
  expect(answer.legalReceiverId).toBe(legal)
  expect(question.legalSenderId).toBe(legal)
  for(const parsed of [answer,question]) expect(parsed.lineItems[0].lineItemReference).toBe(ref)
  const retry = reissueEdifactInterchangeReference(original,'NEXT'+legal)
  expect(readEdifactInterchangeReference(retry)).toBe('NEXT'+legal)
  expect(readEdifactInterchangeReference(original)).toBe('I')
  expect(retry).toContain(version('Z13',march).messageTypeToken)
  expect(retry).not.toContain(version('Z13',april).messageTypeToken)
  expect(parseProdatMessage(retry).lineItems).toEqual(question.lineItems)
})
