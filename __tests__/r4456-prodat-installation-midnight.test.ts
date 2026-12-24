// r4456: D02, D03, J10
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'
import { vi,it,expect } from 'vitest'
import { edielSendVersion } from '@/lib/ediel/rulebook/guideRegistry'
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { NETWORK } from './helpers/supplyReceptionStack'
const c = {id:'00000000-0000-4000-8000-000000000200',n:2}
const brp='51002', identity='199001011234',point='735999888000000024',li='LI0001',start='2027-05-01',sender={transportEdielId:'41001',legalEdielId:'41002'}
const midnight='2027-03-31T22:00:00Z'
function build(t:string,sitePostalCode:string|null,siteCity:string|null) {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(t))
  const version=edielSendVersion('PRODAT',currentStockholmCalendarDate())
  try {
    const rendered = renderProdat({
      code: 'Z03', mode: 'production', variant:'L',
      actor: { senderEdielId: sender.transportEdielId, receiverEdielId: NETWORK }, route: { applicationReference: '23-DDQ-PRODAT' },
      version: { selectedVersion: version, messageTypeToken: 'PRODAT:D:97A:UN:'+version },
      context: {
        code: 'Z03', bgmReference: 'DOC' + c.n, transactionReference: li, senderEdielId: sender.transportEdielId, receiverEdielId: NETWORK,
        legalSenderId: sender.legalEdielId, legalReceiverId: NETWORK, customerName: 'Syntetisk Kund', customerId: identity, customerIdCodeListQualifier: 'SE2',
        customerIdAgency: '260', meterPointId: point, meterPointIdAgency: '9', gridAreaId: 'TES', startDate: start, customerAddress: 'Street', customerCity: 'Town', customerPostalCode: '12345', customerCountry: 'SE',
        siteAddress: 'Street', siteCity, sitePostalCode, siteCountry: 'SE', reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: 'POA', balanceResponsibleId: brp, dependentConditionFacts: { market: 'electricity', endUserAddressObjects: [selectedAddressFact(point, c.id, '9', identity, ['Street'], 'SE2')], invoiceeObjects: [selectedInvoiceeFact(point, c.id, '9', identity, ['Street'], 'SE2', '12345', 'Town')] }
      }
    })

    return rendered
  } finally { vi.useRealTimers() }
}

it.each(['2027-03-31T21:59:59.999Z',midnight])('uses the installation address on the correct object at %s', t=>{
  const result=build(t,'123 45','Två Ord')
  expect(result.issues.filter(i=>i.severity==='error')).toEqual([])
  const installation=result.segments.find(v=>v.startsWith('NAD+IT'))
  expect(installation).toContain('+Två Ord++12345+SE')
})

it.each([[null,'Town'],['12345',null],[null,null]])('keeps independent availability of %s and %s', (post,city)=>{
  const result=build(midnight,post,city)
  expect(result.issues.filter(i=>i.severity==='error')).toEqual([])
  const installation=result.segments.find(v=>v.startsWith('NAD+IT'))
  expect(installation).toContain('+'+(city??'')+'++'+(post??'')+'+SE')
})

it.each([['1234567890','Town'],['12345','X'.repeat(36)]])('rejects invalid supplied address values %s %s',(post,city)=>{
  expect(()=>build(midnight,post,city)).toThrow('prodat_party_field_invalid')
})
