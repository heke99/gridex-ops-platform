import { expect, it, vi } from 'vitest'
import { buildPortalTestData, type CreateEdielPortalTestCustomerInput } from '@/lib/ediel/portalTestCustomer'

const imported = vi.hoisted(() => vi.fn((): unknown => null))
vi.mock('@/lib/ediel/testing/tgtTestData', () => ({ getEdielTgtTestDataForCase: imported }))
const input: CreateEdielPortalTestCustomerInput = {
  companyId: 'company', actorUserId: 'actor', testSuite: 'PRODAT', roleCode: 'supplier',
  testCaseCode: 'synthetic', agreementStartDateTime: '202704010000', powerOfAttorneyReference: 'POA',
  customerName: 'Synthetic', customerPersonalNumber: '12345', customerPhone: '123',
  facilityId: '735123456789012345', gridAreaId: 'TES',
}

for (const field of ['annualEnergyKwh', 'register1AnnualEnergyKwh', 'register2AnnualEnergyKwh']) {
  it.each(['-1', '0.5', '1,2', '12 kWh', '1(2)', '1e2', '1000000000000000'])(
    'F213 rejects %s in ' + field, value => {
      expect(() => buildPortalTestData({ ...input, [field]: value })).toThrow(/F213/)
    })
}

it('F213 preserves both manual register positions including zero', () => {
  const data = buildPortalTestData({ ...input, register1AnnualEnergyKwh: '0', register2AnnualEnergyKwh: '999999999999999' })
  expect(data.registers.map(row => row.annualEnergyKwh)).toEqual([0, 999999999999999])
})

it('F213 distinguishes absent and zero', () => {
  expect(buildPortalTestData(input).annualEnergyKwh).toBeNull()
  expect(buildPortalTestData({ ...input, annualEnergyKwh: ' 0 ' }).annualEnergyKwh).toBe(0)
})

function fixture(value: string) {
  imported.mockReturnValueOnce({ groups: [{
    columns: [{ name: 'Z03' }, { name: 'register 1' }, { name: 'register 2' }],
    fields: [{ fieldCode: '213', values: { Z03: '5800 (optional)', 'register 1': value, 'register 2': '12' } }],
  }] })
}

it('F213 preserves imported zero and the annotated Z03 value', () => {
  fixture('0')
  const data = buildPortalTestData(input)
  expect(data.annualEnergyKwh).toBe(5800)
  expect(data.registers.map(row => row.annualEnergyKwh)).toEqual([0, 12])
})

it.each(['-2', '1.5', '1(2)'])('F213 rejects malformed imported register %s', value => {
  fixture(value)
  expect(() => buildPortalTestData(input)).toThrow(/F213/)
})
