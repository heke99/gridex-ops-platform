import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { reviewedElectricityRecords } from '@/lib/actor-registry/registryPublicationRecords'
import { parseActorRegistryXml } from '@/lib/actor-registry/parseActorRegistryXml'
import { buildRegistryFileReview, registryReviewSnapshot } from '@/lib/actor-registry/registryFileReview'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const owner = (id: string, role = 'Netowner', receiver = id) => `<Company>
<Name>Exempelnät</Name><Identifiers><Key Type="EdielId">${id}</Key><Key Type="OrgNo">555555-5555</Key>
<Key Type="EIC">46X000000000353H</Key></Identifiers>
<Roles><Role>${role}</Role><Role>Other</Role></Roles><EdielAddressing>
<EDIFACTDetails Type="PRODAT"><CommunicationAddress Type="SMTP">shared@example.invalid</CommunicationAddress>
<PartyId>${id}</PartyId><InterchangePartyId>${receiver}</InterchangePartyId><Subaddress>ABC</Subaddress></EDIFACTDetails>
<EDIFACTDetails Type="UTILTS"><CommunicationAddress Type="SMTP">shared@example.invalid</CommunicationAddress>
<PartyId>${id}</PartyId><InterchangePartyId>${id}</InterchangePartyId></EDIFACTDetails></EdielAddressing>
<Certificate><FingerprintSha256>${'a'.repeat(64)}</FingerprintSha256></Certificate></Company>`
const snapshot = registryReviewSnapshot.parse({ snapshotHash: 'b'.repeat(64), actors: [], gridOwners: [], unidentified: [] })
function archive(el = owner('70101'), gas = owner('70303')) {
  const xml = `<CompanyListMessage><Header GeneratedAt="2026-12-27T15:52:55Z"/>
<Market Code="EL" CountryCode="SE">${el}</Market><Market Code="GAS" CountryCode="SE">${gas}</Market></CompanyListMessage>`
  return {
    bytes: Buffer.from(xml), sourceSha256: createHash('sha256').update(xml).digest('hex'),
    snapshotSha256: snapshot.snapshotHash,
    plan: buildRegistryFileReview(parseActorRegistryXml(xml), snapshot),
  }
}

describe('private production register projection of a reviewed source', () => {
  it('keeps only reviewed EL roles and routes, withholding identifiers claimed in GAS too', () => {
    const a = archive(owner('70101') + owner('70102', 'PowerSupplier') + owner('91999') + owner('91100'))
    const result = reviewedElectricityRecords(a, snapshot)
    expect(result.records.map(r => [r.edielId, r.roles, r.routes.length])).toEqual([
      ['70101', ['grid_owner'], 2], ['70102', ['electricity_supplier'], 0],
    ])
    expect(result.records[0].routes.map(r => [r.messageFamily, r.subaddress])).toEqual([['PRODAT', 'ABC'], ['UTILTS', null]])
    expect(result.records[0].raw.sourceFragment).toContain('70101')
    expect(result.records[0].routes[0].metadata?.sourceFragment).toContain('PRODAT')
    expect(result.records.every(a => a.market === 'EL' && a.certificates.length === 0 && !a.eic)).toBe(true)
    expect(result.review.publication?.entries.find(e => e.edielId === '91999')?.status).toBe('held')
    expect(reviewedElectricityRecords(a, snapshot)).toEqual(result)
  })
  it('keeps the original role evidence for a Netowner that also acts as an agent', () => {
    const row = owner('70101').replace('<Role>Other</Role>', '<Role>EDI_operator</Role>')
    const result = reviewedElectricityRecords(archive(row), snapshot)
    expect(result.records[0].roles).toEqual(['grid_owner'])
    expect(result.records[0].raw.originalRoles).toEqual(['Netowner', 'EDI_operator'])
    expect(result.records[0].raw.importRoleScope).toEqual({
      includedRoles: ['grid_owner', 'electricity_supplier', 'balance_responsible'], skippedRoles: ['edi_operator'],
    })
  })
  it('does not reinstate a held family from another party sharing the address', () => {
    const a = archive(owner('70101') + owner('70102', 'Netowner', '70101'))
    const result = reviewedElectricityRecords(a, snapshot)
    expect(result.records[1].routes.map(r => r.messageFamily)).toEqual(['UTILTS'])
    expect(result.review.publication?.routes.find(r => r.edielId === '70102' && r.family === 'PRODAT')?.reason).toBe('mandate_required')
  })
  it('checks one legal identity before discarding GAS for the same Ediel id', () => {
    const row = owner('70101')
    expect(reviewedElectricityRecords(archive(row, row), snapshot).records).toHaveLength(1)
    for (const other of ['333333-3333', 'SE5555555555', '']) {
      const a = archive(row, row.replace('555555-5555', other))
      expect(() => reviewedElectricityRecords(a, snapshot)).toThrow('market_identity_conflict')
    }
  })
  it('rejects a partial source with no direct owner route', () => {
    expect(() => reviewedElectricityRecords(archive(owner('70101', 'PowerSupplier')), snapshot)).toThrow('no_owner_routes')
  })
  it('checks original bytes, register version, and every reviewed field separately', () => {
    const a = archive()
    expect(() => reviewedElectricityRecords({ ...a, bytes: Buffer.concat([a.bytes, Buffer.from(' ')]) }, snapshot)).toThrow('source_changed')
    expect(() => reviewedElectricityRecords(a, { ...snapshot, snapshotHash: 'c'.repeat(64) })).toThrow('source_changed')
    const changed = structuredClone(a.plan)
    changed.publication!.routes[0].routeSha256 = 'f'.repeat(64)
    expect(() => reviewedElectricityRecords({ ...a, plan: changed }, snapshot)).toThrow('plan_changed')
    expect(() => reviewedElectricityRecords({ ...a, plan: { ...a.plan, rows: [] } }, snapshot)).toThrow('plan_changed')
    expect(() => reviewedElectricityRecords({ ...a, plan: { ...a.plan, publication: undefined } }, snapshot)).toThrow('plan_changed')
  })
})
