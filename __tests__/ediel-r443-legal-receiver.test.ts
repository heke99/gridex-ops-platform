import { expect, it } from 'vitest'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { switchGridArea } from '@/lib/ediel/prodat/legalReceiver'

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
