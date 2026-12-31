// r4456: NY.41, NY.63
// Har ingen sparat ett val av fakturamottagare i ärendet kommer uppgiften ur kundens avtal. NAD+IV skickas bara
// när avtalet faktureras till en annan adress än kundens. En ofullständig adress stoppar med ett skäl.
// Referensen till avtalet i fält 261 är avtalsnumret.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ contracts: [] as Record<string, unknown>[], filters: [] as [string, unknown][] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  expect(table).toBe('customer_contracts')
  const where: [string, unknown][] = []
  const query = {
    select: () => query, returns: () => query,
    eq: (key: string, value: unknown) => { where.push([key, value]); io.filters.push([key, value]); return query },
    maybeSingle: async () => ({ data: io.contracts.find(row => where.every(([key, value]) => row[key] === value)) ?? null, error: null }),
  }
  return query
} } }))

import { readContractAgreementReference, readContractInvoicee } from '@/lib/ediel/production/contractInvoicee'
import { invoiceeAddressesDiffer } from '@/lib/ediel/prodat/prodatInvoicee'
import { heldBasisText } from '@/lib/ediel/production/registeredBasisText'

const contract = (changes: Row = {}) => ({ id: 'avtal', company_id: 'bolag', customer_id: 'kund', invoice_recipient: null, billing_street: null, billing_postal_code: null, billing_city: null, billing_country: 'SE', billing_address_same_as_site: false, ...changes })
const own = { billing_street: 'Fakturagatan 9', billing_postal_code: '543 21', billing_city: 'Fakturastad' }
const customer = { billing_street: 'Testgatan 1', billing_postal_code: '12345', billing_city: 'Teststad' }
const site = { street: 'Testgatan 1', postalCode: '12345', city: 'Teststad', country: 'SE' }
const read = (changes: Row = {}) => readContractInvoicee({
  companyId: 'bolag', customerId: 'kund', contractId: 'avtal', meteringPointId: '735999888000000017', identityAgency: '9', site,
  endUser: { identity: { id: '190001010000', qualifier: 'SE2', agency: '260' }, nameParts: ['Test Kund'], streetParts: ['Testgatan 1'], postalCode: '123 45', city: 'Teststad', country: 'SE' }, ...changes })
const reason = async (promise: Promise<unknown>) => promise.then(() => 'inget stopp', (error: Error) => heldBasisText(error.message))
beforeEach(() => { io.contracts = [contract()]; io.filters = [] })

describe('fakturamottagaren ur kundens avtal', () => {
  it.each([
    ['avtalets egen adress är kundens, med annat skrivsätt i postnumret', customer, site],
    ['avtalet faktureras till anläggningen, som har kundens adress', { billing_address_same_as_site: true }, site],
  ])('%s: inget NAD+IV', async (_, billing, address) => {
    io.contracts = [contract(billing)]
    const { fact, invoicee } = await read({ site: address })
    expect(invoicee).toBeNull()
    expect(invoiceeAddressesDiffer(fact.endUser.address, fact.invoicee.address)).toBe(false)
  })

  it.each([
    ['avtalets egen adress', own, site, ['Fakturagatan 9', '54321', 'Fakturastad']],
    ['avtalets egen adress även när den är markerad som anläggningens', { ...own, billing_address_same_as_site: true }, site, ['Fakturagatan 9', '54321', 'Fakturastad']],
    ['anläggningens adress', { billing_address_same_as_site: true }, { ...site, street: 'Annan gata 3' }, ['Annan gata 3', '12345', 'Teststad']],
  ])('%s avviker från kundens: NAD+IV med den', async (_, billing, address, [street, postalCode, city]) => {
    io.contracts = [contract(billing)]
    const { fact, invoicee } = await read({ site: address })
    expect(invoicee).toMatchObject({ address: street, postalCode, city, country: 'SE', name: 'Test Kund' })
    expect(fact.source).toMatchObject({ companyId: 'bolag', reference: 'customer_contract:avtal' })
  })

  it.each([
    ['ingen adress alls', {}, site],
    ['ingen gata', { ...own, billing_street: ' ' }, site],
    ['inget postnummer', { ...own, billing_postal_code: null }, site],
    ['ingen ort', { ...own, billing_city: null }, site],
    // En halv adress fylls aldrig ut med anläggningens.
    ['bara gata, fast avtalet är markerat som anläggningens', { billing_street: 'Fakturagatan 9', billing_address_same_as_site: true }, site],
    ['anläggningens adress, som är ofullständig', { billing_address_same_as_site: true }, { ...site, city: null }],
    ['anläggningens adress, som saknas', { billing_address_same_as_site: true }, null],
  ])('avtalet har %s: stopp med skäl', async (_, billing, address) => {
    io.contracts = [contract(billing)]
    expect(await reason(read({ site: address }))).toBe('Avtalet saknar en fullständig faktureringsadress. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida och gör anmälan på nytt.')
  })

  it('en för lång adress klipps inte', async () => {
    io.contracts = [contract({ ...own, billing_street: 'F'.repeat(36) })]
    expect(await reason(read())).toBe('Avtalets faktureringsadress är för lång för anmälan. Gata och ort får ha högst 35 tecken var. Välj fakturaadress under "Fakturamottagare i anmälan" på ärendets sida.')
  })

  it('skiljer bara postnumret skickas det avtalets, även när kundens är skrivet med mellanslag', async () => {
    io.contracts = [contract({ ...customer, billing_postal_code: '543 21' })]
    const { fact, invoicee } = await read()
    expect(invoicee).toMatchObject({ address: 'Testgatan 1', postalCode: '54321' })
    expect(invoiceeAddressesDiffer(fact.endUser.address, fact.invoicee.address)).toBe(true)
  })

  it('Z03C och omsändning, som läser avtalet utan anläggningens adress, skickar också postnumret utan mellanslag', async () => {
    io.contracts = [contract(own)]
    expect((await read({ site: undefined })).invoicee).toMatchObject({ postalCode: '54321' })
  })

  it.each([[undefined], [site]])('en annan betalare i avtalet utan eget id stoppas, och kundens id används aldrig (%j)', async address => {
    io.contracts = [contract({ ...own, invoice_recipient: 'Annan Betalare AB' })]
    expect(await reason(read({ site: address }))).toBe('Avtalet har en annan fakturamottagare än kunden, och mottagarens eget id saknas. Fyll i mottagarens namn, id och adress under "Fakturamottagare i anmälan" på ärendets sida.')
  })

  it.each(['Test Kund', 'Kund, Test', ' test  kund '])('mottagaren %j är kunden själv', async invoice_recipient => {
    io.contracts = [contract({ ...own, invoice_recipient })]
    expect((await read()).invoicee).toMatchObject({ id: '190001010000', idCodeListQualifier: 'SE2', nameLines: ['Test Kund'] })
  })

  it('en annan betalare med kundens adress skickas inte, och ingens id blandas ihop', async () => {
    io.contracts = [contract({ ...customer, invoice_recipient: 'Annan Betalare AB' })]
    const { fact, invoicee } = await read()
    expect(invoicee).toBeNull()
    expect(fact.invoicee).toMatchObject({ identity: { id: '190001010000' }, nameLines: ['Test Kund'] })
  })

  it('tecken som inte går att skicka stoppas', async () => {
    io.contracts = [contract({ ...own, billing_city: 'Łódź' })]
    expect(await reason(read())).toContain('tecken som inte går att skicka')
  })

  it.each([['ett annat bolags avtal', { company_id: 'annat bolag' }], ['en annan kunds avtal', { customer_id: 'annan kund' }]])('%s läses aldrig', async (_, owner) => {
    io.contracts = [contract({ ...own, ...owner })]
    await expect(read()).rejects.toThrow('contract_invoicee_scope_mismatch')
    expect(io.filters).toContainEqual(['company_id', 'bolag'])
  })
})

describe('handläggarens val går före avtalet', () => {
  const address = { street: 'Valgatan 5', postalCode: '54321', city: 'Valstad', country: 'SE' }
  const other = { kind: 'other', name: 'Annan Betalare AB', idType: 'SE1', id: '5560362138', ...address }

  it('kunden till kundens adress: inget NAD+IV, fast avtalet saknar adress och har en annan betalare', async () => {
    io.contracts = [contract({ invoice_recipient: 'Annan Betalare AB' })]
    expect((await read({ choice: { kind: 'customer' } })).invoicee).toBeNull()
  })

  it('kunden till en annan adress: kundens namn och id', async () => {
    io.contracts = [contract({ ...own, invoice_recipient: 'Annan Betalare AB' })]
    expect((await read({ choice: { kind: 'address', ...address } })).invoicee).toMatchObject({ id: '190001010000', nameLines: ['Test Kund'], address: 'Valgatan 5', postalCode: '54321' })
  })

  it.each([['SE2', '190001010000'], ['SE1', '0001010000']])('kundens eget id för en annan mottagare stoppas även om valet redan är sparat (%s %s)', async (idType, id) => {
    expect(await reason(read({ choice: { ...other, idType, id } }))).toContain('id:t är kundens eget')
  })

  it('samma typ och id som kundens stoppas även för födelsedatum; samma dag som i kundens personnummer gör det inte', async () => {
    const born = { ...other, idType: '1', id: '19000101', name: 'Annan Person' }
    const endUser = (id: string, qualifier: string) => ({ identity: { id, qualifier, agency: '260' }, nameParts: ['Test Kund'], streetParts: ['Testgatan 1'], postalCode: '12345', city: 'Teststad', country: 'SE' })
    expect(await reason(read({ choice: born, endUser: endUser('19000101', '1') }))).toContain('id:t är kundens eget')
    expect((await read({ choice: born, endUser: endUser('190001010000', 'SE2') })).invoicee).toMatchObject({ id: '19000101', nameLines: ['Annan Person'] })
  })

  it('samma adress med andra stora och små bokstäver är samma adress', async () => {
    const same = { street: 'TESTGATAN 1', postalCode: '12345', city: 'teststad', country: 'SE' }
    expect((await read({ choice: { ...other, ...same } })).invoicee).toBeNull()
    expect((await read({ choice: { ...other, ...same, street: 'TESTGATAN 2' } })).invoicee).toMatchObject({ id: '5560362138', address: 'TESTGATAN 2' })
  })

  it.each([[undefined], [site]])('en annan betalare: mottagarens eget namn och id, aldrig kundens (%j)', async given => {
    io.contracts = [contract(own)]
    const { fact, invoicee } = await read({ choice: other, site: given })
    expect(invoicee).toMatchObject({ id: '5560362138', idCodeListQualifier: 'SE1', idAgency: '260', nameLines: ['Annan Betalare AB'], address: 'Valgatan 5' })
    expect(fact.endUser.identity.id).toBe('190001010000')
    expect(JSON.stringify(fact.invoicee)).not.toContain('190001010000')
  })

  it.each([
    ['delning mitt i ett ord', 'Synteseföretaget för Mycket Långa Namnexempel Aktiebolag'],
    ['mellanslag som tecken 35', `${'A'.repeat(34)} ${'B'.repeat(10)}`],
    ['mellanslag som tecken 36', `${'A'.repeat(35)} ${'B'.repeat(10)}`],
    ['mellanslag som tecken 34', `${'A'.repeat(33)} ${'B'.repeat(10)}`],
    ['70 tecken', 'F'.repeat(70)],
  ])('ett långt företagsnamn delas på två rader och kan fogas ihop igen, men en persons namn stoppas: %s', async (_, name) => {
    io.contracts = [contract(own)]
    const lines = (await read({ choice: { ...other, name } })).invoicee!.nameLines
    expect(lines).toHaveLength(2)
    expect(lines.every(line => line.length <= 35)).toBe(true)
    expect(lines.join(lines[0].length === 34 ? ' ' : '')).toBe(name)
    const stopped = 'Fakturamottagarens namn är för långt för anmälan. En person får ha högst 35 tecken och ett företag högst 70.'
    expect(await reason(read({ choice: { ...other, name: 'F'.repeat(71) } }))).toBe(stopped)
    expect(await reason(read({ choice: { ...other, idType: '1', id: '19010101', name } }))).toBe(stopped)
  })

  it('ett ofullständigt eller för långt val stoppas', async () => {
    io.contracts = [contract(own)]
    expect(await reason(read({ choice: { kind: 'address', ...address, city: ' '.trim() } }))).toContain('fullständig faktureringsadress')
    expect(await reason(read({ choice: { kind: 'address', ...address, street: 'F'.repeat(36) } }))).toContain('för lång')
  })
})

describe('referensen till avtalet i fält 261', () => {
  const reference = () => readContractAgreementReference({ companyId: 'bolag', customerId: 'kund', contractId: 'avtal' })

  it('är avtalsnumret', async () => {
    io.contracts = [contract({ contract_number: ' AVT-2026/0001 ' })]
    expect(await reference()).toBe('AVT-2026/0001')
  })

  it.each([null, '', 'A'.repeat(36), 'A+B', "A'B", 'A:B', 'A?B', 'AVT-Ł1', 'AVT-Ω', 'AVT-Ж'])('avtalsnumret %j går inte att skicka: stopp med skäl', async contract_number => {
    io.contracts = [contract({ contract_number })]
    expect(await reason(reference())).toContain('Avtalsnumret saknas eller går inte att skicka i anmälan.')
  })

  it.each([{ company_id: 'annat bolag' }, { customer_id: 'annan kund' }])('ett avtal med %j läses aldrig', async owner => {
    io.contracts = [contract({ contract_number: 'AVT-1', ...owner })]
    await expect(reference()).rejects.toThrow('contract_agreement_reference_scope_mismatch')
  })
})

it.each([['Box 22', ['', 'Box 22']], ['c/o Test', ['', '', 'c/o Test']]])('behåller tomma rader före %s i både underlag och fakturamottagare', async (value, expected) => {
  io.contracts = [contract({ ...own, billing_street: value })]
  for (const siteValue of [site, undefined]) {
    const result = await read({ site: siteValue })
    expect(result.invoicee?.addressLines).toEqual(expected)
    expect(result.fact.invoicee.address.lines).toEqual([...expected, ...Array(3 - expected.length).fill('')])
  }
})

it('NY.41 väljer enbart avtalets egna rader för två uppdragsbolag och egen handel', async () => {
  const suppliers = ['40001', '40002', '21660']
  io.contracts = suppliers.map((supplier, index) => contract({
    ...own, company_id: supplier, billing_street: 'Box ' + (index + 1),
  }))
  const results = await Promise.all(suppliers.map(companyId => read({companyId})))
  expect(results.map(result => result.invoicee?.addressLines)).toEqual([['','Box 1'],['','Box 2'],['','Box 3']])
})
