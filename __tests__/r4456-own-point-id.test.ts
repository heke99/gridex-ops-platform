// r4456: NY.61
// Which id a facility answers to and is named by, in every place that decides it. The database is a declared fake
// that returns the rows PostgREST would, so the choice between the rows is what is tested.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, context: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: null, error: null }), from: (table: string) => {
  const filters: Array<(row: Row) => boolean> = []
  const rows = () => (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
  const query = {
    select: () => query, order: () => query, limit: () => query,
    eq: (column: string, value: unknown) => { filters.push(row => row[column] === value); return query },
    is: (column: string, value: unknown) => { filters.push(row => (row[column] ?? null) === value); return query },
    in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return query },
    or: (expression: string) => {
      const terms = [...expression.matchAll(/(\w+)\.eq\."?([^",)]+)"?/g)].map(([, column, value]) => [column, value])
      if (!terms.length) throw Error(`unsupported filter ${expression}`)
      filters.push(row => terms.some(([column, value]) => row[column] === value)); return query
    },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }), single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
  }
  return query
} } }))
vi.mock('@/lib/cis/db-shared', async original => ({ ...await original<Row>(), getCustomerExportContext: async () => io.context }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', async original => ({ ...await original<Row>(), resolveCanonicalTenantEdielIdentity: async () => ({ companyId: 'company', environment: 'test',
  legalActorId: 'legal', legalEdielId: '12345', transportActorId: 'legal', transportEdielId: '12345', roleCodes: ['electricity_supplier'], representedByTransportAgent: false, transportRelationId: null }) }))

import { evaluateZ01Prerequisites } from '@/lib/customer-operations/z01Prerequisites'
import { matchMeteringPointIdByIdentifier } from '@/lib/ediel/matching'
import { matchMeteringPointForAutomation } from '@/lib/ediel/matching/meteringPointMatcher'
import { meterPointIdentifier } from '@/lib/ediel/intent/renderers/customerMasterdataZ01'
import { buildProdatZ09FromSwitch } from '@/lib/ediel/prodat/compatAdapter'
import { pointsWithOwnId } from '@/lib/ediel/prodat/productDirection'
import { selectedAddressFact, selectedInvoiceeFact } from './fixtures/prodat-ud'

const OWN = '735999100000000016', REFERENCE = '735999100000000023', PERSON = '199001012385'
const bare = { meter_point_id: null, metering_point_id: null, normalized_metering_point_id: null, site_facility_id: null, ediel_reference: null, product_direction: null, measurement_type: 'consumption', status: 'active' }
const point = (id: string, extra: Row, company = 'company'): Row => ({ ...bare, id, company_id: company, customer_id: 'customer', site_id: 'site', ...extra })
beforeEach(() => { io.tables = {}; io.context = null })

const automation = async (id = REFERENCE, companyId = 'company') => (await matchMeteringPointForAutomation({ companyId, message: { company_id: companyId, message_family: 'PRODAT', external_reference: id, parsed_payload: {}, raw_payload: '' } } as never)).map(row => row.entityId)

describe('which stored point a received id means', () => {
  it('two points share the site id: only the consumption point is meant, never the production', async () => {
    const production = point('production', { meter_point_id: 'P-1', site_facility_id: REFERENCE, product_direction: 'production' }), consumption = point('consumption', { meter_point_id: 'C-1', site_facility_id: REFERENCE })
    expect(pointsWithOwnId([production, consumption], [REFERENCE])).toEqual([consumption])
    io.tables.metering_points = [production, consumption]
    expect(await automation()).toEqual(['consumption'])
    io.tables.metering_points = [production]
    expect(await automation()).toEqual([])
  })
  it('a point with another facility id of its own is not the facility of its site, whatever direction it was saved with', async () => {
    const other = point('other', { metering_point_id: OWN, site_facility_id: REFERENCE })
    expect(pointsWithOwnId([other], [REFERENCE])).toEqual([])
    io.tables.metering_points = [other]
    expect(await automation()).toEqual([])
    expect(await automation(OWN)).toEqual(['other'])
    io.tables.metering_points = [point('internal', { metering_point_id: 'C-1', site_facility_id: REFERENCE })]
    expect(await automation()).toEqual(['internal'])
  })
  it("company B's point is never the answer for company A", async () => {
    io.tables.metering_points = [point('b', { metering_point_id: REFERENCE }, 'other-company')]
    expect(await automation()).toEqual([]); expect(await matchMeteringPointIdByIdentifier({ companyId: 'company', identifiers: [REFERENCE] })).toBeNull()
    expect(await automation(REFERENCE, 'other-company')).toEqual(['b'])
  })
})

describe('which id a message states', () => {
  const older = { meter_point_id: 'INTERNAL', metering_point_id: OWN, ediel_reference: REFERENCE }
  it('Z01 states the facility id, not an internal id and not the reference', async () => {
    expect(meterPointIdentifier({ meteringPoint: point('p', older), site: { site_type: 'consumption', facility_id: REFERENCE } } as never)).toBe(OWN)
    io.tables.customer_sites = [{ id: 'site', company_id: 'company', customer_id: 'customer', facility_id: OWN, normalized_facility_id: OWN, site_type: 'consumption', status: 'active' }]
    io.tables.metering_points = [point('p', older)]
    expect((await evaluateZ01Prerequisites({ companyId: 'company', customerId: 'customer', siteId: 'site' } as never)).meteringPointId).toBe(OWN)
  })
  it('a supplier message states the facility id in the message and in its saved basis', async () => {
    const invoicee = selectedInvoiceeFact(OWN, 'company', '9', PERSON, ['Street'], '', '12345', 'Town')
    const portalData = { customerId: 'USER', customerIdAgency: '89', powerOfAttorneyReference: 'POA', customerName: 'Synthetic', customerAddress: 'Street', customerPostalCode: '12345', customerCity: 'Town', customerCountry: 'SE',
      siteAddress: 'Street', siteCountry: 'SE', gridAreaId: 'TES', agreementStartDateTime: '202610010000', validityDateTime: '202610010000', registers: [], balanceResponsibleId: '11111', reasonForTransaction: 'E32', meteringMethod: 'Z03',
      dependentConditionFacts: { market: 'electricity', endUserAddressObjects: [selectedAddressFact(OWN, 'company', '9', 'USER', ['Street'])],
        invoiceeObjects: [{ ...invoicee, endUser: { identity: { id: PERSON, qualifier: 'SE2', agency: '260' }, address: invoicee.endUser.address } }] } }
    const site = { id: 'site', company_id: 'company', customer_id: 'customer', facility_id: null, grid_owner_id: 'owner', move_in_date: '2026-10-01', street: 'Street', postal_code: '12345', city: 'Town', country: 'SE' }
    const meteringPoint = { ...point('meter', older), grid_owner_id: 'owner', grid_area_code: 'TES' }
    io.context = { companyId: 'company', tenantIssues: [], customer: { id: 'customer', company_id: 'company', personal_number: PERSON, full_name: 'Source Customer' }, site, meteringPoint, contacts: [], contract: null,
      customerLifeEvent: { status: 'authorized', companyId: 'company', customerId: 'customer', sourceMessageId: 'source', customerVersion: 1, effectiveVersionCount: 1, customerFields: {}, endUserMasterdata: { street: ['Street'], postCode: '12345', city: 'Town', country: 'SE' } } }
    const draft = await buildProdatZ09FromSwitch({ actorUserId: 'actor', senderEdielId: '12345', receiverEdielId: '54321', senderSubAddress: 'DDQ', receiverSubAddress: 'DDQ', applicationReference: '23-DDQ-PRODAT', environment: 'test',
      switchRequest: { id: 'switch', customer_contract_id: 'contract', company_id: 'company', customer_id: 'customer', site_id: 'site', metering_point_id: 'meter', grid_owner_id: 'owner', requested_start_date: '2026-10-01',
        request_type: 'supplier_switch', status: 'draft', current_supplier_name: 'Existing', power_of_attorney_id: 'poa', validation_snapshot: { portalData } },
      site, meteringPoint, gridOwner: { id: 'owner', ediel_id: '54321', owner_code: 'TES' } } as never)
    expect(draft.rawPayload).toContain(OWN); expect(draft.rawPayload).not.toContain(REFERENCE); expect(draft.rawPayload).not.toContain('INTERNAL')
    expect(JSON.stringify(draft.parsedPayload)).toContain(`"edielReference":"${OWN}"`)
  })
})
