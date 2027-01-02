import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'
import { listCompatiblePortalDocuments, listPortalDocuments, portalContextFromResolved, readPortalDocumentReferenceAlias } from '@/lib/customer-portal/apiData'
import { publicPortalDocument, publicPortalPowerOfAttorney } from '@/lib/customer-portal/publicDto'
import { listCustomerPoaArchives } from '@/lib/customer-portal/poaArchiveRead'

const io = vi.hoisted(() => ({ version: '', profile: null as string | null, db: null as unknown as FakeDb, rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/integrations/websiteIntegrationContract', async original => ({
  ...await original<typeof import('@/lib/integrations/websiteIntegrationContract')>(),
  get API_DOCUMENTATION_VERSION() { return io.version },
}))
vi.mock('@/lib/integrations/apiResponseProfile', () => ({ currentApiResponseProfile: () => io.profile ? { revision: io.profile } : null }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))

const release = '2027-01-01.1', locked = '2026-12-29.1'
const spec = (version: string, name: string) => JSON.parse(readFileSync('docs/openapi/releases/' + version + '/' + name + '.json', 'utf8'))
const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema: (document: unknown, value: unknown, schema: unknown) => string[]
}
const id = (n: number) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0')
const owner = { company_id: id(1), customer_id: id(2) }
const context = portalContextFromResolved({ companyId: owner.company_id, customerId: owner.customer_id })
const page = { cursor: null, limit: 50 }
const revoked = '2026-12-25T13:03:00Z'
const poa = { ...owner, id: id(3), contract_id: id(4), customer_site_id: id(5), status: 'signed', signed_at: '2026-12-01T10:00:00Z',
  valid_to: '2099-12-31', valid_until: '2027-02-01', revoked_at: revoked, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup', 'not-public', 'supplier_switch'] }
const contract = 'contract_abcdefghijklmnopqrstuvwxy0123456'
const facility = 'facility_abcdefghijklmnopqrstuvwxy0123456'
const document = { id: id(6), source_table: 'customer_documents', public_reference_source: id(6), cursor_created_at: revoked, cursor_source_rank: 2, cursor_id: id(6) }
const list = async () => (await listCustomerPoaArchives(context, page)).data[0]
beforeEach(() => {
  io.version = release
  io.profile = null
  io.db = createFakeDb({
    powers_of_attorney: [poa],
    customer_contracts: [{ ...owner, id: id(4), customer_contract_reference: contract }],
    customer_sites: [{ ...owner, id: id(5), facility_reference: facility }],
    customer_documents: [{ ...owner, id: id(6), contract_id: id(4), created_at: revoked }],
    customer_authorization_documents: [{ ...owner, id: id(7), customer_contract_id: id(4), created_at: revoked, status: 'active' }],
    customer_portal_api_access_logs: [],
  })
  io.from.mockReset().mockImplementation(table => io.db.client.from(table))
  io.rpc.mockReset().mockResolvedValue({ data: [document], error: null })
})

it.each([true, false])('hämtar dokumentets publika avtalsreferens även för paginering, ny markör %s', async canonical => {
  const result = await listCompatiblePortalDocuments(context, page, canonical)
  const dto = publicPortalDocument(context.companyId, result.items[0])
  expect(dto.contract_reference).toBe(contract)
  expect(JSON.stringify(dto)).not.toContain(id(4))
})

it('visar samma avtal för arkivkopian, dokumentalias och portalpaket', async () => {
  const documents = await listPortalDocuments(context)
  expect(documents.map(row => publicPortalDocument(context.companyId, row).contract_reference)).toEqual([contract, contract])
  io.rpc.mockResolvedValue({ data: { kind: 'matched', document: { id: id(7), source_table: 'customer_authorization_documents' } }, error: null })
  const alias = await readPortalDocumentReferenceAlias(context, 'test')
  expect(alias.kind === 'matched' && publicPortalDocument(context.companyId, alias.document).contract_reference).toBe(contract)
})

it('visar återkallelse utan att flytta fullmaktens tidigare giltighetsgräns', () => {
  expect(publicPortalPowerOfAttorney(context.companyId, { ...poa, status: 'revoked' })).toMatchObject({ status: 'revoked', revoked_at: revoked, valid_to: '2027-02-01' })
  expect(publicPortalPowerOfAttorney(context.companyId, { ...poa, revoked_at: null })).toMatchObject({ revoked_at: null })
})

it('visar publika referenser och unika undertecknade ändamål i arkivlistan utan att kräva en PDF', async () => {
  const row = await list()
  expect(row).toMatchObject({ contract_reference: contract, facility_reference: facility, signed_scopes: ['supplier_switch', 'facility_information_lookup'], archive_status: 'missing' })
  expect(JSON.stringify(row)).not.toContain('11111111-1111')
  const archive = spec(release, 'poa-archive-v1')
  expect(validateSchema(archive, row, archive.components.schemas.CustomerPoaArchiveSummary)).toEqual([])
})

it.each(['customer_id', 'company_id'])('skiljer på %s i referens- och dokumentfrågorna', async key => {
  for (const table of ['customer_contracts', 'customer_sites']) io.db.tables[table][0][key] = id(8)
  expect(await list()).toMatchObject({ contract_reference: null, facility_reference: null })
  io.db.tables.customer_contracts[0][key] = owner[key as keyof typeof owner]
  io.db.tables.customer_documents[0][key] = id(9)
  const result = await listCompatiblePortalDocuments(context, page, true)
  expect(publicPortalDocument(context.companyId, result.items[0]).contract_reference).toBeNull()
})

it('visar inga undertecknade ändamål utan undertecknande eller godkännande', async () => {
  Object.assign(io.db.tables.powers_of_attorney[0], { signed_at: null, accepted_at: null, status: 'draft' })
  expect(await list()).toMatchObject({ signed_scopes: [] })
})

it.each([['låst dokumentation', locked, null], ['äldre kundprofil', release, '2026-10-04.1']])('behåller tidigare svar för %s', async (_, version, profile) => {
  io.version = String(version)
  io.profile = profile
  expect(publicPortalPowerOfAttorney(context.companyId, poa)).not.toHaveProperty('revoked_at')
  const result = await listCompatiblePortalDocuments(context, page, true)
  expect(publicPortalDocument(context.companyId, result.items[0])).not.toHaveProperty('contract_reference')
  const row = await list()
  expect(row).not.toHaveProperty('contract_reference')
  expect(row).not.toHaveProperty('facility_reference')
  expect(row).not.toHaveProperty('signed_scopes')
  expect(io.from.mock.calls.map(([table]) => table)).not.toContain('customer_contracts')
})

it('beskriver tilläggen bara i den kommande versionen och behåller den stängda verifieringsdetaljen', () => {
  const archive = spec(release, 'poa-archive-v1'), portal = spec(release, 'customer-portal-v1')
  const old = spec(locked, 'poa-archive-v1').components.schemas
  for (const doc of [archive, portal]) expect(doc.info.version).toBe(release)
  const schemas = archive.components.schemas
  expect(schemas.CustomerPoaArchiveVerification).toEqual(old.CustomerPoaArchiveVerification)
  expect(schemas.CustomerPoaArchiveSummary.required).toEqual(old.CustomerPoaArchiveSummary.required)
  for (const key of ['contract_reference', 'facility_reference', 'signed_scopes']) {
    expect(old.CustomerPoaArchiveSummary.properties).not.toHaveProperty(key)
    expect(schemas.CustomerPoaArchiveSummary.properties).toHaveProperty(key)
  }
  expect(portal.components.schemas.PortalDocument.properties).toHaveProperty('contract_reference')
  expect(portal.components.schemas.PortalPowerOfAttorney.properties).toHaveProperty('revoked_at')
  expect(spec(locked, 'customer-portal-v1').components.schemas).not.toHaveProperty('PortalDocument')
})

it('lämnar tvetydiga länkar tomma och exponerar inga interna id', async () => {
  expect(publicPortalDocument(context.companyId, { contract_reference: id(4) }).contract_reference).toBeNull()
  io.db.tables.customer_documents[0].customer_contract_id = id(8)
  const result = await listCompatiblePortalDocuments(context, page, true)
  expect(publicPortalDocument(context.companyId, result.items[0]).contract_reference).toBeNull()
  io.db.tables.customer_contracts[0].customer_contract_reference = id(4)
  io.db.tables.customer_sites[0].facility_reference = id(5)
  expect(await list()).toMatchObject({ contract_reference: null, facility_reference: null })
})

it('använder avtalsfältens schema för listor och båda metoderna för portalpaket', () => {
  const portal = spec(release, 'customer-portal-v1')
  const validate = (resource: string, method: string, data: unknown) => validateSchema(portal,
    { data, request_id: 'request', contract_schema_version: portal['x-contract-schema-version'] },
    portal.paths['/api/v1/customer/' + resource][method].responses['200'].content['application/json'].schema)
  const doc = publicPortalDocument(context.companyId, { contract_reference: contract })
  const power = publicPortalPowerOfAttorney(context.companyId, poa)
  expect(validate('documents', 'get', [doc])).toEqual([])
  expect(validate('documents', 'get', [{ contract_reference: 17 }])).not.toEqual([])
  expect(validate('powers-of-attorney', 'get', [power])).toEqual([])
  expect(validate('powers-of-attorney', 'get', [{ revoked_at: 'ogiltigt' }])).not.toEqual([])
  for (const method of ['get', 'post']) {
    expect(validate('portal-bundle', method, { documents: [doc], powers_of_attorney: [power] })).toEqual([])
    expect(validate('portal-bundle', method, { documents: [{ contract_reference: 42 }] })).not.toEqual([])
  }
})

// portal_customer_document_reference_v2 returns physical documents without
// source_table or contract IDs when legacy_reference supplied the match.
function legacyDocument(documentId: string, authorization = false) {
  return {
    id: documentId, document_type: 'agreement', status: 'active', title: 'Avtal',
    file_name: 'avtal.pdf', mime_type: 'application/pdf', file_size_bytes: 123,
    public_url: null, document_version: null, created_at: revoked,
    ...(authorization ? { uploaded_at: revoked } : {}),
  }
}

it.each(['customer_documents', 'customer_authorization_documents'])('behåller avtalet från %s vid uppslag utan fullmakt med sidans dokumentreferens', async table => {
  const physical = io.db.tables[table][0]
  physical.power_of_attorney_id = null
  const projected = legacyDocument(String(physical.id), table === 'customer_authorization_documents')
  io.rpc.mockResolvedValueOnce({ data: [{ ...document, ...projected, source_table: table, cursor_id: physical.id,
    public_reference_source: physical.id, cursor_source_rank: table === 'customer_authorization_documents' ? 1 : 2, power_of_attorney_id: null }], error: null })
  const result = await listCompatiblePortalDocuments(context, page, true)
  const listed = publicPortalDocument(context.companyId, result.items[0])
  expect(listed.contract_reference).toBe(contract)
  io.rpc.mockResolvedValueOnce({ data: { kind: 'matched', document: projected }, error: null })
  const alias = await readPortalDocumentReferenceAlias(context, String(listed.document_reference))
  expect(io.rpc).toHaveBeenLastCalledWith('portal_customer_document_reference_v2', {
    p_company_id: owner.company_id, p_customer_id: owner.customer_id, p_public_reference: listed.document_reference,
  })
  expect(alias.kind === 'matched' && publicPortalDocument(context.companyId, alias.document)).toMatchObject({
    contract_reference: contract, document_reference: listed.document_reference,
  })
})

it('lämnar anläggningen tom vid motstridiga kopplingar till två av samma kunds anläggningar', async () => {
  io.db.tables.customer_sites.push({ ...owner, id: id(9), facility_reference: 'facility_zyxwvutsrqponmlkjihgfedcba012345' })
  const power = io.db.tables.powers_of_attorney[0]
  power.site_id = id(9)
  expect(await list()).toMatchObject({ contract_reference: contract, facility_reference: null })
  power.site_id = power.customer_site_id
  expect(await list()).toMatchObject({ facility_reference: facility })
  power.customer_site_id = null
  expect(await list()).toMatchObject({ facility_reference: facility })
})

it.each(['annan kund', 'annat bolag', 'arkiverat', 'dubbla källor', 'utbytt källa', 'fel referens'])('avvisar osäker avtalskoppling i äldre dokumentuppslag, %s', async reason => {
  const source = io.db.tables.customer_authorization_documents[0]
  const projected = legacyDocument(String(source.id), true)
  const dto = publicPortalDocument(context.companyId, projected)
  if (reason === 'annan kund') source.customer_id = id(10)
  if (reason === 'annat bolag') source.company_id = id(11)
  if (reason === 'arkiverat') source.status = 'archived'
  if (reason === 'dubbla källor' || reason === 'utbytt källa') io.db.tables.customer_documents[0].id = source.id
  if (reason === 'utbytt källa') io.db.tables.customer_authorization_documents = []
  io.rpc.mockResolvedValueOnce({ data: { kind: 'matched', document: projected }, error: null })
  const reference = reason === 'fel referens' ? 'document_abcdefghijklmnopqrstuvwxy0123456' : String(dto.document_reference)
  const alias = await readPortalDocumentReferenceAlias(context, reference)
  expect(alias.kind === 'matched' && publicPortalDocument(context.companyId, alias.document).contract_reference).toBeNull()
})
