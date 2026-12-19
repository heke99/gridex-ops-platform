import { expect, it } from 'vitest'
import { buildProdatMessage, type BuildProdatMessageInput } from '@/lib/ediel/prodat/buildProdat'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { switchLegalReceiver, switchGridArea } from '@/lib/ediel/prodat/legalReceiver'

function message(referenceDate: string, point = '735123456789012345'): BuildProdatMessageInput {
  return {
    companyId: 'company', role: 'supplier', businessCode: 'Z03', transactionSubtype: 'L',
    environment: 'test', applicationReference: '23-DDQ-PRODAT', referenceDate,
    sender: { edielId: '12345' }, receiver: { edielId: '54321' },
    legalSenderId: '22222', legalReceiverId: '44444',
    meteringPoint: { id: point, gridArea: 'TES' }, brp: { edielId: '77777' },
    references: { documentReference: 'DOC', LI: 'LINREF', ANJ: 'AUTH', XA: '5560000000' },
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



function render(legalReceiverId?: string | null, previewArea?: string, sourceArea = 'TES', transactionReference = 'LI1') {
  return buildProfiledProdatSegments({
    portalSnapshot: { gridAreaId: previewArea },
    mode: 'production', variant: 'L', selectedVersion: 'E2SE6A', generatedAt: new Date('2027-03-31T12:00Z'),
    context: { code: 'Z03', bgmReference: 'DOC1', transactionReference, senderEdielId: '21660', receiverEdielId: '54321',
      legalSenderId: '12345', legalReceiverId, customerName: 'Kund', customerId: 'USER', customerIdAgency: '89',
      meterPointId: '735999888000000017', gridAreaId: sourceArea, startDate: '2027-06-01', reasonForTransaction: 'Z22',
      meteringMethod: 'Z03', powerOfAttorneyReference: 'POA', balanceResponsibleId: '11111' },
  }).segments
}

it.each([null, undefined, '', '  '])('F208 stops missing recipient %j in the send renderer', id => {
  expect(() => render(id)).toThrow(/prodat_legal_receiver_required/)
})
it.each([null, undefined, '', '  '])('F208 stops missing recipient %j before generic production output', id => {
  expect(() => buildProdatMessage({ ...message('2027-04-01'), legalReceiverId: id, environment: 'production' }))
    .toThrow(/prodat_legal_receiver_required/)
})
it.each(['54321', '44444'])('F208 allows explicit direct or represented legal recipient %s', id => {
  const segment = 'NAD+DO+' + id + ':160:SVK+++++++SE'
  expect(render(id).filter(s => s.startsWith('NAD+DO'))).toEqual([segment])
  const wire = buildProdatMessage({ ...message('2027-04-01'), legalReceiverId: id, environment: 'production' }).rawEdifact
  expect(wire.split("'").filter(s => s.startsWith('NAD+DO'))).toEqual([segment])
})


const selection = {
  code: 'Z09', companyId: 'company', environment: 'test', owner: { id: 'grid', ediel_id: '44444', environment: 'test', is_active: true, lifecycle_status: 'active' },
  switchOwner: 'grid', siteOwner: 'grid', pointOwner: 'grid', storedSiteOwner: 'grid', storedPointOwner: 'grid',
}
it('F208 obtains the test network identity independently from the transport route', () => {
  expect(switchLegalReceiver(selection)).toBe('44444')
  expect(switchLegalReceiver({ ...selection, code: 'Z03', environment: 'production', signed: '44444',
    owner: { ...selection.owner, environment: 'production' } })).toBe('44444')
})
it.each(['switchOwner', 'siteOwner', 'pointOwner', 'storedSiteOwner', 'storedPointOwner'])('F208 rejects conflicting %s', key => {
  expect(() => switchLegalReceiver({ ...selection, [key]: 'other' })).toThrow()
})
it.each([{ code: 'Z03' }, { code: 'Z03', signed: '33333' }, { environment: 'production', owner: { ...selection.owner, environment: 'production' } },
  { owner: null }, { owner: { ...selection.owner, ediel_id: ' ' } }, { owner: { ...selection.owner, is_active: false } },
  { owner: { ...selection.owner, environment: 'production' } }])('F208 holds unsupported switch evidence %j', change => {
  expect(() => switchLegalReceiver({ ...selection, ...change })).toThrow()
})

it('F208 holds conflicting company even if every network row id agrees', () => {
  const owner = { ...selection.owner, company_id: 'other' }
  expect(() => switchLegalReceiver({ ...selection, owner })).toThrow()
  expect(switchLegalReceiver({ ...selection, owner: { ...owner, company_id: 'company' } })).toBe('44444')
})
it('F208 never treats explicit missing recipient as an omitted catalog fixture', () => {
  expect(() => buildProdatMessage({ ...message('2027-04-01'), legalReceiverId: null })).toThrow(/prodat_legal_receiver_required/)
})

it('F208 Z03 keeps the signed legal recipient behind a separately identified transport agent', () => {
  const routed = { ...selection, code: 'Z03', signed: '67890', transport: '54321',
    owner: { ...selection.owner, company_id: 'company', ediel_id: '54321', platform_market_actor_id: 'network' } }
  expect(switchLegalReceiver(routed)).toBe('67890')
  expect(switchLegalReceiver({...routed,owner:{...routed.owner,company_id:null}})).toBe('67890')
  expect(() => switchLegalReceiver({...routed,owner:{...routed.owner,company_id:undefined}})).toThrow()
  expect(() => switchLegalReceiver({ ...routed, signed: null })).toThrow()
  expect(() => switchLegalReceiver({ ...routed, transport: 'other' })).toThrow()
  expect(() => switchLegalReceiver({ ...routed, owner: { ...routed.owner, platform_market_actor_id: null } })).toThrow()
  expect(() => switchLegalReceiver({ ...routed, owner: { ...routed.owner, company_id: 'other' } })).toThrow()
})

it('F260 keeps the selected Z03 area even with a stale portal preview', () => {
  expect(render('44444', 'ERR').filter(segment => segment.startsWith('RFF+Z05'))).toEqual(['RFF+Z05:TES'])
})

it('F260 checks the agreement against the selected point before Z03 rendering', () => {
  expect(switchGridArea('TES', 'TES')).toBe('TES')
  expect(switchGridArea('TES', null)).toBe('TES')
  expect(() => switchGridArea('TES', 'ABC')).toThrow(/grid_area/)
  expect(() => switchGridArea(' ', 'TES')).toThrow(/grid_area/)
  expect(() => switchGridArea(undefined, 'TES')).toThrow(/grid_area/)
})

it.each(['AB', 'TEST', 'A B', ' ABC', 'A\u0001B'])('F260 rejects matching malformed area %j before serialization', area => {
  expect(() => switchGridArea(area, area)).toThrow(/grid_area/)
  expect(() => render('44444', 'TES', area)).toThrow(/grid_area/)
})
it('F260 takes the signed three-character area even with a different preview', () => {
  expect(render('44444', 'TES', switchGridArea('A12', 'A12'))).toContain('RFF+Z05:A12')
})
it.each(['', '   ', 'X'.repeat(36), 'A\nB'])('F226 rejects %j instead of substituting or shortening LI', li => {
  expect(() => render('44444', 'TES', 'A12', li)).toThrow(/RFF\+LI/)
})
it('F226 counts the decoded identifier and preserves separators on the wire', () => {
  const prefix = 'R'.repeat(29)
  expect(render('44444', 'TES', 'A12', prefix + 'A+B:1?')).toContain('RFF+LI:' + prefix + 'A?+B?:1??')
})
