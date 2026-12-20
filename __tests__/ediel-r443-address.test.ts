import { expect, it } from 'vitest'
import { buildProdatMessage, type BuildProdatMessageInput } from '@/lib/ediel/prodat/buildProdat'
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { prodatInstallationNadSegment } from '@/lib/ediel/prodat/render/segments'
import { prodatPartyState } from '@/lib/ediel/prodat/prodatPartyFields'
import type { ProdatEngineProductionContext } from '@/lib/ediel/prodat/types'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'

const profileBase: ProdatEngineProductionContext = {
  code: 'Z03', bgmReference: 'DOCUMENT', transactionReference: 'CASE',
  senderEdielId: '12345', legalSenderId: '12345', receiverEdielId: '54321', meterPointId: 'OBJECT-A', meterPointIdAgency: '89',
  customerId: 'USER', customerName: 'Synthetic User', customerIdAgency: '89', customerCountry: 'SE',
  siteAddress: 'Site A', siteCountry: 'SE', reasonForTransaction: 'Z22', startDate: '2026-10-01',
}

const genericBase: BuildProdatMessageInput = {
  dependentConditionFacts:{endUserAddressObjects:[selectedAddressFact('OBJECT-A','synthetic-company','89','USER')],invoiceeObjects:[selectedInvoiceeFact('OBJECT-A','synthetic-company','89','USER')]},
  companyId: 'synthetic-company', role: 'supplier', businessCode: 'Z03', transactionSubtype: 'L',
  sender: { edielId: '12345' }, legalSenderId: '12345', receiver: { edielId: '54321' },
  meteringPoint: { id: 'OBJECT-A', identityAgency: '89' }, environment: 'test',
  customer: { identity: 'USER', idAgency: '89', name: 'Synthetic User', country: 'SE' },
  dates: { startDate: '2026-10-01' }, references: { LI: 'CASE', Z05: 'TES', ANJ: 'AUTH' }, codedAttributes: { Z13: 'Z22' },
}

// R44.3 D01–D03, P26/P27 pp. 83, 119–120. Only the installation is selected.
it('renders F234–236 in the generic builder without borrowing customer data', () => {
  const installation = { addressLines: ['', '', 'Box:3'], city: 'Norra  Å', postalCode: '00A 23', idAgency: '89' as const }
  const built = buildProdatMessage({ ...genericBase, installation })
  expect(built.rawEdifact).toContain('NAD+IT+OBJECT-A::89+++.::Box?:3+Norra  Å++00A23+')
  expect(installation.addressLines).toEqual(['', '', 'Box:3'])
  expect(installation.postalCode).toBe('00A 23')
})

it('roundtrips positions and escaped content in the profile builder', () => {
  const result = buildProfiledProdatSegments({ context: { ...profileBase, siteAddressLines: ['  ', 'A+B'],
    siteCity: 'Norra Å', sitePostalCode: '001 23' }, variant: 'L' })
  const rows = result.segments.filter(s => s.startsWith('NAD+IT+'))
  expect(rows).toEqual(['NAD+IT+OBJECT-A::89+++.:A?+B+Norra Å++00123+SE'])
  for (const [field, value] of Object.entries({233:'OBJECT-A',234:'.\nA+B',235:'00123',236:'Norra Å'})) {
    expect(prodatPartyState(field, rows)).toMatchObject({ value, malformed: false, tooLong: false })
  }
})

it('does not invent a first line when later lines are blank or absent', () => {
  const row = prodatInstallationNadSegment({ meterPointId:'X', addressLines:['', '  '] })
  expect(prodatPartyState('234',[row]).present).toBe(false)
  expect(prodatPartyState('235',[row]).present).toBe(false)
  expect(row).not.toContain('.')
})

it('measures F235 on the wire and preserves leading zeroes', () => {
  const row = prodatInstallationNadSegment({meterPointId:'X',postalCode:'00123 4567'})
  expect(prodatPartyState('235',[row]).value).toBe('001234567')
})

it('retains existing component limits and rejects controls before formatting', () => {
  for (const overrides of [{addressLines:['','B','C','D']},{addressLines:['\t','B']},
    {postalCode:'123\n45'},{postalCode:'12345 67890'},{addressLines:['','X'.repeat(36)]}]) {
    expect(() => prodatInstallationNadSegment({meterPointId:'X',...overrides})).toThrow()
  }
})

it('keeps object-specific addresses separate and keeps an empty middle slot', () => {
  const rows = [
    prodatInstallationNadSegment({meterPointId:'A',addressLines:['Street','','C'],postalCode:'AB\u00a012'}),
    prodatInstallationNadSegment({meterPointId:'B',addressLines:['','B'],postalCode:null}),
  ]
  expect(rows).toEqual(['NAD+IT+A::9+++Street::C+++AB12+','NAD+IT+B::9+++.:B++++'])
})

it.each([null, undefined, '', 'NO', 'SE'] as const)('F237 uses only the installation country %s in both builders', country => {
  const built = buildProdatMessage({ ...genericBase, installation: { address: 'Site A', idAgency: '89', country } })
  const profile = buildProfiledProdatSegments({ context: { ...profileBase, siteCountry: country }, variant: 'L' })
  const expected = 'NAD+IT+OBJECT-A::89+++Site A++++' + (country ?? '')
  expect(built.rawEdifact).toContain(expected + "'")
  expect(profile.segments.filter(segment => segment.startsWith('NAD+IT+'))).toEqual([expected])
})
