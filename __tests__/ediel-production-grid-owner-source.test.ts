import { describe, expect, it } from 'vitest'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { assessProductionGridOwnerSource, isProductionTestActor } from '@/lib/actor-registry/productionGridOwnerSource'

const id = '70123'
function route(family = 'PRODAT', recipient = id, subaddress = '', environment = 'production') {
  return `<EDIFACTDetails Type="${family}" Environment="${environment}">
    <CommunicationAddress Type="SMTP">inbox@example.invalid</CommunicationAddress>
    <InterchangePartyId>${recipient}</InterchangePartyId><PartyId>${id}</PartyId>
    ${subaddress ? '<SubAddress>' + subaddress + '</SubAddress>' : ''}
  </EDIFACTDetails>`
}
function market(routes = route(), market = 'EL', role = 'Netowner') {
  return `<Market Code="${market}" CountryCode="SE"><Company><Name>Solsta Elnät</Name>
    <Identifiers><Key Type="EdielId">${id}</Key></Identifiers>
    <Roles><Role>${role}</Role></Roles>${routes}</Company></Market>`
}
const parse = (xml: string) => parseActorRegistryXml('<CompanyListMessage>' + xml + '</CompanyListMessage>')
const check = (xml: string, family: 'PRODAT' | 'UTILTS' = 'PRODAT') => assessProductionGridOwnerSource(parse(xml), id, family)
const held = (reason: string) => ({ status: 'held', reason })

describe('production electricity grid-owner XML candidates', () => {
  it.each(['91100', '91109', '91999', '123456', '65999'])('holds the known test party %s even with normal roles and addresses', testId => {
    const source = parse(market().replaceAll(id, testId))
    expect(assessProductionGridOwnerSource(source, testId, 'PRODAT')).toEqual(held('test_actor'))
  })
  it.each(['DUMMY Systemleverantör', 'Testaktör', 'Exempel (test)', 'test', 'Test-bolag', 'TEstnätägare'])('holds a possible test name %s', name => {
    expect(check(market().replace('Solsta Elnät', name))).toEqual(held('test_actor'))
  })
  it('does not count an unrelated substring as a test name', () => {
    expect(isProductionTestActor(id, 'Testebo Energi')).toBe(false)
  })
  it('holds a vanished actor, unknown country and unknown market', () => {
    expect(check(market().replaceAll(id, '70333'))).toEqual(held('missing_actor'))
    expect(check(market().replace('CountryCode="SE"', 'CountryCode="NO"'))).toEqual(held('unknown_identity'))
    expect(check(market(route(), 'OTHER') + market())).toEqual(held('unknown_market'))
    expect(assessProductionGridOwnerSource([], '1234', 'PRODAT')).toEqual(held('invalid_id'))
  })
  it('keeps gas separate even when EL and GAS have the same id', () => {
    const gas = market(route('PRODAT',id,'GAS'), 'GAS')
    expect(check(gas)).toEqual(held('gas_only'))
    expect(check(gas + market(route(), 'EL', 'PowerSupplier'))).toEqual(held('grid_owner_role_missing'))
    expect(check(market(route('UTILTS')) + gas)).toEqual(held('missing_route'))
    expect(check(market() + gas)).toMatchObject({ status:'candidate', route:{ market:'EL', subaddress:null } })
  })
  it('never picks an ambiguous row or siblings with identical addresses', () => {
    expect(check(market() + market())).toEqual(held('ambiguous_actor'))
    expect(check(market(route() + route('PRODAT','70145')))).toEqual(held('ambiguous_route'))
    expect(check(market(route() + route()))).toEqual(held('ambiguous_route'))
  })
  it('keeps a parser diagnostic about an omitted route for the affected family', () => {
    const xml = market(route() + route('UTILTS') + '<EDIFACTDetails Type="PRODAT" />')
    expect(check(xml)).toEqual(held('incomplete_source'))
    expect(check(xml,'UTILTS').status).toBe('candidate')
    expect(check(market(route() + '<EDIFACTDetails />'))).toEqual(held('incomplete_source'))
  })
  it('holds a represented party without inferring any mandate', () => {
    expect(check(market(route('PRODAT','70999')))).toEqual(held('mandate_required'))
    expect(check(market(route('UTILTS','70999')),'UTILTS')).toEqual(held('mandate_required'))
    expect(check(market(route('PRODAT','91100')))).toEqual(held('test_actor'))
    expect(check(market(route().replace('<PartyId>'+id, '<PartyId>70151')))).toEqual(held('identity_mismatch'))
  })
  it('keeps valid blanks and registered subaddresses and ignores test routes without mutating them', () => {
    const test = route('PRODAT',id,'TEST','test')
    expect(check(market(test))).toEqual(held('missing_route'))
    const rows = parse(market(test + route('PRODAT',id,'XYZ') + route('UTILTS')))
    const before = structuredClone(rows)
    expect(assessProductionGridOwnerSource(rows,id,'PRODAT')).toMatchObject({ status:'candidate', route:{ subaddress:'XYZ' } })
    expect(assessProductionGridOwnerSource(rows,id,'UTILTS')).toMatchObject({ status:'candidate', route:{ subaddress:null } })
    expect(rows).toEqual(before)
  })
  it('holds malformed or unverified production addresses', () => {
    expect(check(market(route().replace('example.invalid','EDIEL.SE')))).toEqual(held('test_address'))
    expect(check(market(route().replace('inbox@example.invalid','not-mail')))).toEqual(held('invalid_address'))
    expect(check(market(route().replace('SMTP','FTP')))).toEqual(held('invalid_address'))
    const rows = parse(market())
    rows[0].routes[0].isVerified = false
    expect(assessProductionGridOwnerSource(rows,id,'PRODAT')).toEqual(held('route_unverified'))
  })
})

it('never treats an unknown or conflicting explicit environment as production',()=>{
  expect(check(market(route('PRODAT',id,'','staging')))).toEqual(held('route_unverified'))
  expect(check(market(route().replace('<PartyId>','<Env>TEST</Env><PartyId>')))).toEqual(held('route_unverified'))
})
