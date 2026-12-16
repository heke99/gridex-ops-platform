import { describe, expect, it } from 'vitest'
import { buildProdatMessage, type BuildProdatMessageInput } from '@/lib/ediel/prodat/buildProdat'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'

function message(referenceDate: string, point = '735123456789012345'): BuildProdatMessageInput {
  return {
    companyId: 'company', role: 'supplier', businessCode: 'Z03', transactionSubtype: 'L',
    environment: 'test', referenceDate,
    sender: { edielId: '12345' }, receiver: { edielId: '54321' },
    legalSenderId: '22222', legalReceiverId: '44444',
    meteringPoint: { id: point, gridArea: 'TES' }, brp: { edielId: '77777' },
    references: { documentReference: 'DOC', LI: 'LINREF', XA: '5560000000' },
    dates: { messageDate: referenceDate.replaceAll('-', '') + '0845', contractStartDate: '202705010000' },
    codedAttributes: { Z13: 'Z22', Z04: 'Z03' },
    customer: { id: 'USER', idAgency: '89', name: 'Alfa', country: 'SE' },
    dependentConditionFacts: {
      market: 'electricity',
      endUserAddressObjects: [selectedAddressFact(point, 'company', '9', 'USER')],
      invoiceeObjects: [selectedInvoiceeFact(point, 'company', '9', 'USER')],
    },
  }
}

const parts = (input: BuildProdatMessageInput) => tokenizeEdifact(buildProdatMessage(input).rawEdifact)
describe.each(['2027-03-31', '2027-04-01'])('PRODAT on %s', day => {
  it('uses the profile even when an override was provided (F311)', () => {
    const input = message(day)
    expect(buildProdatMessage(input).applicationReference).toBe('23-DDQ-PRODAT')
    expect(buildProdatMessage({ ...input, applicationReference: '23-DDQ-PRODAT' }).applicationReference).toBe('23-DDQ-PRODAT')
    expect(() => parts({ ...input, applicationReference: '23-DGI-PRODAT' })).toThrow(/Application Reference/)
  })
})

const z18: BuildProdatMessageInput = {
  companyId: 'company', role: 'energy_service_company', businessCode: 'Z18', transactionSubtype:'V',
  environment: 'test', referenceDate: '2027-04-01',
  sender: {edielId:'12345'}, receiver: {edielId:'54321'},
  legalSenderId:'22222', legalReceiverId:'44444',
  meteringPoint: {id:'735123456789012345', gridArea:'TES'},
  dates: {messageDate:'202704010845',permissionTimestamp:'202704010845',permissionEndDate:'202705010000'},
  codedAttributes:{Z13:'S17',Z25:'B79'}, references:{LI:'CASE-ALPHA',Z09:'PERMISSION'},
  customer:{id:'001',idAgency:'89',name:'Synthetic',country:'SE'},
  dependentConditionFacts: {market: 'electricity'},
}
it('builds a Z18 with the DGI profile', () => {
  expect(buildProdatMessage(z18).applicationReference).toBe('23-DGI-PRODAT')
})
it('rejects DDQ for a DGI profile', () => {
  expect(() => parts({...z18, applicationReference:'23-DDQ-PRODAT'})).toThrow(/Application Reference/)
})
it('writes the canonical Z18 reference on the wire and keeps the agent separate', () => {
  const built = buildProdatMessage({...z18, applicationReference: ' 23-dgi-prodat '})
  const segments = tokenizeEdifact(built.rawEdifact).segments
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[7]).toBe('23-DGI-PRODAT')
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[2]).toMatch(/^12345(:|$)/)
  expect(segments.some(s => s.raw.startsWith('NAD+FR+22222:'))).toBe(true)
  expect(segments.some(s => s.raw.startsWith('NAD+DO+44444:'))).toBe(true)
})
it('rejects a missing legal sender independently of a correct reference', () => {
  expect(() => parts({...z18, legalSenderId:' ', applicationReference:'23-DGI-PRODAT'})).toThrow('prodat_legal_sender_required:Z18')
})
it('rejects an unsupported code before accepting an explicit reference', () => {
  expect(() => parts({...z18, businessCode:'Z99', applicationReference:'23-DGI-PRODAT'})).toThrow(/Z99/)
})

it.each([undefined, null, '', '  ', ' 44444'])('requires an explicit legal recipient in production for %j', legalReceiverId => {
  expect(() => parts({...z18, environment:'production', legalReceiverId})).toThrow('prodat_legal_receiver_required:Z18')
})
it('keeps the legal recipient distinct from the production transport endpoint', () => {
  const segments = parts({...z18, environment:'production'}).segments
  expect(segments.find(s => s.tag === 'UNB')?.raw.split('+')[3]).toMatch(/^54321(:|$)/)
  expect(segments.some(s => s.raw.startsWith('NAD+DO+44444:'))).toBe(true)
})
