// r4456: NY.41
import { expect, it, vi } from 'vitest'
import { registerContractSource } from '@/lib/ediel/production/registeredContractSource'
import { prodatCustomerNadSegment, prodatInvoiceeNadSegment, prodatInstallationNadSegment } from '@/lib/ediel/prodat/render/segments'
import { readProdatParty } from '@/lib/ediel/prodat/prodatPartyFields'

const archive = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ediel/production/contractOriginalSourceIntake', () => ({ archiveContractOriginalSource: archive }))
const base = { contractId:'10000000-0000-4000-8000-000000000001', environment:'test', agreementBase64:'YWJj',
  sourceReference:'case', sourceVersion:'1', kind:'masterdata_declaration', identityType:'person', identity:'synthetic',
  name:'Prov', street:'Testväg 1', postalCode:'12345', city:'Teststad', country:'SE', validFrom:'2027-01-01' } as const
async function record(patch: Record<string,string | undefined>) {
  await registerContractSource({ ...base, ...patch })
  const { sourceBase64 } = archive.mock.lastCall![0]
  return JSON.parse(Buffer.from(sourceBase64,'base64').toString()).claims.endUserMasterdata
}
it('stores named components before review and preserves sparse positions',async () => {
  expect(await record({ firstName:'Ada', box:'Box 45', careOf:'c/o A+B' })).toMatchObject({
    nameParts:['Prov','Ada'], streetParts:['Testväg 1','Box 45','c/o A+B'] })
  expect((await record({ street:'', box:'Box 4' })).streetParts).toEqual(['','Box 4'])
  expect((await record({ street:'', careOf:'c/o A' })).streetParts).toEqual(['','','c/o A'])
  expect((await record({ street:'Box 45' })).streetParts).toEqual(['','Box 45'])
})
it.each([{ street:'' }, { street:'c/o A', careOf:'c/o B' }, { street:'Box 4', box:'Box 5' },
  { identityType:'organization', firstName:'A' }, { box:'c/o A' }, { street:'.' }])('rejects invalid entry %o', async patch => {
  await expect(record(patch)).rejects.toThrow()
})
it.each(['UD','IV','IT'] as const)('checks explicit %s positions before rendering', role => {
  const render = (addressLines?: string[], address?: string) => {
    const params = { customerName:'Test', meterPointId:'X', addressLines, address }
    return role==='UD' ? prodatCustomerNadSegment(params) : role==='IV' ? prodatInvoiceeNadSegment(params) : prodatInstallationNadSegment(params)
  }
  expect(() => render(['c/o A','Testväg 1'])).toThrow()
  expect(() => render(['Testväg 1','c/o A','Box 45'])).toThrow()
  expect(readProdatParty(role,[render(undefined,'Box 45')]).addressLines).toEqual(['.','Box 45'])
  expect(readProdatParty(role,[render(undefined,'c/o A')]).addressLines).toEqual(['.','','c/o A'])
  const parts = ['Testväg 1','Box 45','c/o A+B']
  expect(readProdatParty(role,[render(parts)]).addressLines).toEqual(parts)
})

it('preserves the word boundary in a long company name', async () => {
  const name = 'A'.repeat(34)
  const data = await record({ identityType:'organization', name:name + ' AB' })
  expect(data.nameParts).toEqual([name,'AB'])
})
