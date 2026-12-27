// r4456: NY.61, PM.14
// Real parsing, case staging and approval. The database is a declared in-memory fake; the SQL side is proven in
// r4456-production-direction-sql.test.ts.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, commands: [] as Record<string, unknown>[], message: null as unknown }))
vi.mock('@/app/admin/ediel/actions', () => ({ approveEdielInboundCaseAction: vi.fn(), rejectEdielInboundCaseAction: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async () => ({ data: { customer: null, site: null, metering_point: null }, error: null }), from: (table: string) => {
  const filters: Array<(row: Row) => boolean> = []
  let inserted: Row | null = null
  const rows = () => inserted ? [inserted] : (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row))).map(row => structuredClone(row))
  const query = {
    select: () => query, order: () => query, limit: () => query, update: () => query,
    eq: (column: string, value: unknown) => { filters.push(row => value !== null && row[column] === value); return query },
    is: (column: string, value: unknown) => { filters.push(row => (row[column] ?? null) === value); return query },
    in: (column: string, values: unknown[]) => { filters.push(row => values.includes(row[column])); return query },
    or: (expression: string) => {
      const terms = [...expression.matchAll(/(\w+)\.eq\."?([^",)]+)"?/g)].map(([, column, value]) => [column, value])
      if (!terms.length) throw Error(`unsupported filter ${expression}`)
      filters.push(row => terms.some(([column, value]) => row[column] === value)); return query
    },
    insert: (row: Row) => { inserted = { id: 'inserted', ...structuredClone(row) }; (io.tables[table] ??= []).push(inserted); return query },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }), single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
  }
  return query
} } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: async () => io.message, createEdielMessageEvent: vi.fn(), linkEdielMessage: vi.fn() }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(),
  onboardCustomerGraph: async (command: Row) => { io.commands.push(structuredClone(command)); throw Error('command captured') } }))

import EdielInboundCasesPanel, { directionNotice } from '@/components/admin/ediel/EdielInboundCasesPanel'
import { describeProdatCaseType, edielCodeLabel } from '@/lib/ediel/codeLabels'
import { approveEdielInboundCase, createOrUpdateInboundProdatCase, parseInboundProdatBusinessData, type EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import { matchMeteringPointIdByIdentifier } from '@/lib/ediel/matching'
import { matchMeteringPointForAutomation } from '@/lib/ediel/matching/meteringPointMatcher'
import { evaluateZ01Prerequisites } from '@/lib/customer-operations/z01Prerequisites'
import { meterPointIdentifier } from '@/lib/ediel/intent/renderers/customerMasterdataZ01'
import { validateProdatSwitchContext } from '@/lib/ediel/prodat/compatAdapter'
import { switchPointIdentifier } from '@/lib/ediel/prodat/bilateralSwitchScope'
import { prodatProductDirection, resolveProdatDirection } from '@/lib/ediel/prodat/productDirection'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { characteristic, common, line, qty, raw, type Parts } from './fixtures/prodat-register'
import { head } from './fixtures/prodat-identity'

const A = '00000000-0000-4000-8000-0000000003a0', B = '00000000-0000-4000-8000-0000000003b0', ACTOR = '00000000-0000-4000-8000-0000000003c0'
const CASE = '00000000-0000-4000-8000-0000000003c1', MESSAGE = '00000000-0000-4000-8000-0000000003c2', CUSTOMER = '00000000-0000-4000-8000-0000000003c3'
const OWN = '735999100000000016', REFERENCE = '735999100000000023'
type Wire = { code?: string; reason?: string; own?: string; reference?: string; messageCode?: string }

function message({ code, reason = 'Z22', own = OWN, reference, messageCode = 'Z04' }: Wire = {}, company = A): EdielMessageRow {
  const body: Parts[] = [...head(), line('1', own, undefined, '9'), qty('10')]
  for (const part of common('1', 'Syntet Testsson')) {
    if (part[0] === 'RFF' && (part[1] as string[])[0] === 'MG') {
      if (code) body.push(...characteristic('Z14', code, 3))
      if (reference) body.push(['RFF', ['Z07', reference]])
    }
    body.push(part[0] === 'CAV' && String(part[1]) === 'Z22' ? ['CAV', reason] : part)
  }
  return { id: MESSAGE, company_id: company, direction: 'inbound', message_family: 'PRODAT', message_code: messageCode, message_standard: 'edifact',
    environment: 'test', parsed_payload: {}, raw_payload: raw(body, messageCode) } as unknown as EdielMessageRow
}
const point = (company: string, meterPointId: string, extra: Row = {}): Row => ({ id: `${company.slice(-3)}-${meterPointId}`, company_id: company, customer_id: CUSTOMER,
  site_id: `site-${meterPointId}`, meter_point_id: meterPointId, metering_point_id: meterPointId, normalized_metering_point_id: meterPointId, site_facility_id: meterPointId,
  ediel_reference: null, product_direction: null, measurement_type: 'consumption', metering_type: 'consumption', status: 'active', ...extra })
const site = (company: string, facility: string, extra: Row = {}): Row => ({ id: `site-${facility}`, company_id: company, customer_id: CUSTOMER, facility_id: facility,
  normalized_facility_id: facility, site_type: 'consumption', status: 'active', ...extra })
const stage = async (source: EdielMessageRow) => (await createOrUpdateInboundProdatCase({ actorUserId: ACTOR, message: source }))!
const caseRow = (source: EdielMessageRow, extra: Row = {}): Row => {
  const parsed = parseInboundProdatBusinessData(source)
  return { id: CASE, company_id: source.company_id, ediel_message_id: MESSAGE, case_type: parsed.caseType, message_family: 'PRODAT', message_code: source.message_code,
    transaction_type: parsed.transactionType, status: 'pending_review', customer_id: null, site_id: null, metering_point_id: null, parsed_customer: parsed.customer, parsed_site: parsed.site,
    parsed_metering_point: parsed.meteringPoint, parsed_contract: parsed.contract, parsed_production: parsed.production, proposed_action: parsed.proposedAction, review_decision: null, ...extra }
}
type Mode = 'create_new_customer' | 'update_existing_customer' | 'link_existing_only'
const attempt = (source: EdielMessageRow, mode: Mode = 'create_new_customer', extra: Row = {}, selection: Row = mode === 'create_new_customer' ? {} : { selectedCustomerId: CUSTOMER }) => {
  io.message = source; io.commands = []; io.tables.ediel_inbound_cases = [caseRow(source, extra)]
  return approveEdielInboundCase({ actorUserId: ACTOR, companyId: source.company_id!, caseId: CASE, mode, ...selection })
}
const command = async (...args: Parameters<typeof attempt>) => {
  await expect(attempt(...args)).rejects.toThrow('command captured')
  return io.commands[0] as { site: Row; metering_point: Row; existing_metering_point_id: unknown }
}
const refused = async (text: string, ...args: Parameters<typeof attempt>) => { await expect(attempt(...args)).rejects.toThrow(text); expect(io.commands).toEqual([]) }

beforeEach(() => { io.commands = []; io.message = null
  io.tables = { ediel_inbound_cases: [], grid_owners: [], platform_grid_areas: [], platform_grid_owners: [], customers: [{ id: CUSTOMER, company_id: A }], customer_sites: [], metering_points: [], audit_logs: [] } })

describe('field 242 decides the direction', () => {
  it.each(['L633Q', 'L634Q', 'L635Q', 'L636Q', 'L637Q', 'L638Q', 'L641Q', 'L642Q', 'L651Q', 'L652Q'])('%s is fed-in energy', code => {
    expect(prodatProductDirection(code)).toBe('production')
    expect(parseInboundProdatBusinessData(message({ code }))).toMatchObject({ site: { siteType: 'production' }, meteringPoint: { measurementType: 'production' }, production: { direction: 'production', directionIssue: null } })
    expect(edielCodeLabel('product_code', code)).toBe(`${code} – inmatning`)
  })
  it.each(['L639Q', 'L640Q', 'L653Q', 'L654Q', 'L917'])('%s is withdrawn energy', code => {
    expect(prodatProductDirection(code)).toBe('consumption')
    expect(parseInboundProdatBusinessData(message({ code }))).toMatchObject({ site: { siteType: 'consumption' }, meteringPoint: { measurementType: 'consumption' }, production: { direction: 'consumption', isMicroProduction: false } })
    expect(edielCodeLabel('product_code', code)).toBe(`${code} – förbrukning`)
  })
  // L918 is a consumption series in the catalogue but is no PRODAT field 242 code.
  it.each(['L999Q', 'L918', '6109', undefined])('%s has no direction', code => {
    expect(resolveProdatDirection({ productCode: code, reasonForTransaction: 'Z22' })).toEqual({ direction: null, issue: 'unknown' })
    expect(parseInboundProdatBusinessData(message({ code }))).toMatchObject({ site: { siteType: null }, meteringPoint: { measurementType: null }, production: { directionIssue: 'unknown' } })
  })
  it('Z70 without a code is fed-in, Z70 with a consumption code is a contradiction and an unknown code stays unknown', () => {
    expect(resolveProdatDirection({ reasonForTransaction: 'Z70' })).toEqual({ direction: 'production', issue: null })
    expect(resolveProdatDirection({ productCode: 'L639Q', reasonForTransaction: 'Z70' })).toEqual({ direction: null, issue: 'contradiction' })
    expect(resolveProdatDirection({ productCode: 'L999Q', reasonForTransaction: 'Z70' })).toEqual({ direction: null, issue: 'unknown' })
  })
  it.each([['Z24', 'L641Q', 'Z04C'], ['Z70', 'L635Q', 'Z04D'], ['Z70', undefined, 'Z04D'], ['Z22', 'L641Q', 'Z04L']])('the reason names the case before the product: %s + %s', (reason, code, name) => {
    expect(describeProdatCaseType({ messageCode: 'Z04', reasonForTransaction: reason, productCode: code })).toContain(name)
  })
})

describe('approval creates production as its own facility', () => {
  it('creates facility and point on the own id with the direction and the link to field 319', async () => {
    const source = message({ code: 'L635Q', reason: 'Z70', reference: REFERENCE })
    expect(parseInboundProdatBusinessData(source).production).toMatchObject({ direction: 'production', isMicroProduction: true, referenceToMeteringPoint: REFERENCE })
    const result = await command(source)
    expect(result.site).toMatchObject({ facility_id: OWN, site_type: 'production' })
    expect(result.metering_point).toMatchObject({ meter_point_id: OWN, metering_point_id: OWN, ediel_metering_point_id: OWN, product_direction: 'production', measurement_type: 'production',
      metering_type: 'production', consumption_point_reference: REFERENCE, grid_area_code: 'NET-1', grid_owner_ediel_id: '12345' })
    expect(result.metering_point).not.toHaveProperty('ediel_reference')
  })
  it('an energy storage keeps its two ids and directions apart', async () => {
    expect((await command(message({ code: 'L652Q', reason: 'Z70', reference: REFERENCE }))).metering_point).toMatchObject({ meter_point_id: OWN, product_direction: 'production' })
    const consumption = (await command(message({ code: 'L653Q', own: REFERENCE }))).metering_point
    expect(consumption).toMatchObject({ meter_point_id: REFERENCE, product_direction: 'consumption' })
    expect(consumption).not.toHaveProperty('consumption_point_reference')
  })
  it('the original decides, not a direction guessed when an older case was staged', async () => {
    const source = message({ code: 'L635Q', reason: 'Z70', reference: REFERENCE }), old = caseRow(source)
    const guessed = { parsed_site: { ...old.parsed_site as Row, siteType: 'consumption' }, parsed_metering_point: { ...old.parsed_metering_point as Row, measurementType: 'consumption' },
      parsed_production: { ...old.parsed_production as Row, direction: 'consumption', isMicroProduction: false } }
    expect(await command(source, 'create_new_customer', guessed)).toMatchObject({ site: { site_type: 'production' }, metering_point: { product_direction: 'production' } })
  })
  it('adds the production to the existing customer without touching the consumption facility', async () => {
    io.tables.metering_points = [point(A, REFERENCE)]; io.tables.customer_sites = [site(A, REFERENCE)]
    const result = await command(message({ code: 'L641Q', reason: 'Z70', reference: REFERENCE }), 'update_existing_customer')
    expect(result.existing_metering_point_id).toBeNull()
    expect(result.metering_point).toMatchObject({ meter_point_id: OWN, product_direction: 'production', consumption_point_reference: REFERENCE })
  })
})

describe('approval stops instead of guessing', () => {
  it.each<[string, Wire, string]>([
    ['an unknown code', { code: 'L999Q' }, 'Riktningen måste avgöras'],
    ['no code', {}, 'Riktningen måste avgöras'],
    ['Z70 with a consumption code', { code: 'L639Q', reason: 'Z70' }, 'PRODAT_DIRECTION_CONTRADICTION'],
    ['production on the consumption id', { code: 'L635Q', reason: 'Z70', own: REFERENCE, reference: REFERENCE }, 'PRODAT_PRODUCTION_OWN_ID_REQUIRED'],
  ])('%s, for a new customer and for an existing one', async (_name, wire, text) => {
    await refused(text, message(wire)); await refused(text, message(wire), 'update_existing_customer'); await refused(text, message(wire), 'link_existing_only')
  })
  it('no direction needs both a registered facility and a registered point, of this customer', async () => {
    io.tables.metering_points = [point(A, OWN)]
    await refused('PRODAT_DIRECTION_UNKNOWN', message(), 'update_existing_customer')
    io.tables.customer_sites = [site(A, OWN, { customer_id: 'another customer' })]
    await refused('PRODAT_DIRECTION_UNKNOWN', message(), 'update_existing_customer')
    io.tables.customer_sites = [site(A, OWN)]; await command(message(), 'update_existing_customer')
  })
  it('a missing own id never falls back to field 319', async () => {
    const source = message({ code: 'L635Q', reason: 'Z70', reference: REFERENCE }), old = caseRow(source)
    source.raw_payload = null
    io.message = source; io.tables.ediel_inbound_cases = [{ ...old, parsed_metering_point: { ...old.parsed_metering_point as Row, meterPointId: null } }]
    await expect(approveEdielInboundCase({ actorUserId: ACTOR, companyId: A, caseId: CASE, mode: 'create_new_customer' })).rejects.toThrow('Mätpunkt/anläggnings-id saknas i inbound-caset.')
    expect(io.commands).toEqual([])
  })
  it.each<[string, string, Row]>([['production', 'L635Q', {}], ['consumption', 'L639Q', { product_direction: 'production', measurement_type: 'production' }]])('%s never uses an existing point of the opposite direction', async (_name, code, stored) => {
    io.tables.metering_points = [point(A, OWN, stored)]
    for (const mode of ['update_existing_customer', 'link_existing_only'] as const) {
      await refused('PRODAT_DIRECTION_OPPOSITE', message({ code }), mode)
      await refused('PRODAT_DIRECTION_OPPOSITE', message({ code }), mode, {}, { selectedCustomerId: CUSTOMER, selectedMeteringPointId: `3a0-${OWN}` })
    }
  })
  it('production is not placed on a consumption facility', async () => {
    io.tables.customer_sites = [site(A, OWN)]
    await refused('PRODAT_DIRECTION_OPPOSITE', message({ code: 'L635Q' }), 'update_existing_customer')
  })
  it('an existing point keeps its direction, reference and link, also when the message states no direction', async () => {
    io.tables.metering_points = [point(A, OWN, { ediel_reference: 'OWN-REFERENCE', consumption_point_reference: null })]; io.tables.customer_sites = [site(A, OWN)]
    for (const wire of [{}, { code: 'L639Q', reference: REFERENCE }]) {
      const { metering_point: meter } = await command(message(wire), 'update_existing_customer')
      expect({ ...io.tables.metering_points[0], ...meter }).toMatchObject({ ediel_reference: 'OWN-REFERENCE', product_direction: null, measurement_type: 'consumption', consumption_point_reference: null })
      expect(JSON.stringify(meter)).not.toContain(REFERENCE)
    }
  })
})

describe('staging finds the right point and shows a contradiction', () => {
  const oldLink = { product_direction: 'production', measurement_type: 'production', ediel_reference: REFERENCE }
  it('a message about the consumption id finds that point, never the production that refers to it', async () => {
    io.tables.metering_points = [point(A, OWN, oldLink), point(A, REFERENCE)]
    expect((await stage(message({ own: REFERENCE, code: 'L639Q' }))).metering_point_id).toBe(`3a0-${REFERENCE}`)
    io.tables.ediel_inbound_cases = []; io.tables.metering_points = [point(A, OWN, oldLink)]
    expect((await stage(message({ own: REFERENCE, code: 'L639Q' }))).metering_point_id).toBeNull()
  })
  it('an opposite point is not proposed, its customer is, and the case says so', async () => {
    io.tables.metering_points = [point(A, OWN)]; io.tables.customer_sites = [site(A, OWN)]
    const row = await stage(message({ code: 'L635Q', reason: 'Z70', reference: REFERENCE }))
    expect(row).toMatchObject({ metering_point_id: null, site_id: null, customer_id: CUSTOMER, proposed_action: { directionConflicts: [OWN] } })
    const html = renderToStaticMarkup(createElement(EdielInboundCasesPanel, { cases: [row] } as never))
    expect(html).toContain(`Riktningen i meddelandet stämmer inte med den registrerade mätpunkten: ${OWN}`)
    expect(html).toContain('Mottagningspliktig inmatning'); expect(html).toContain(REFERENCE); expect(html).not.toContain('Ediel-referens')
  })
  it('the case panel asks a handler to decide an unknown direction', async () => {
    const html = renderToStaticMarkup(createElement(EdielInboundCasesPanel, { cases: [await stage(message({ code: 'L999Q' })) as EdielInboundCaseRow] } as never))
    expect(html).toContain('Riktningen måste avgöras')
  })
  it('the case panel says what is missing instead of an empty reference, and how to go on without a direction', async () => {
    const html = async (wire: Wire) => renderToStaticMarkup(createElement(EdielInboundCasesPanel, { cases: [await stage(message(wire)) as EdielInboundCaseRow] } as never))
    const missing = await html({ code: 'L635Q', reason: 'Z70' })
    expect(missing).toContain('Meddelandet saknar referens till förbrukningsanläggningen (fält 319).'); expect(missing).not.toContain('Den kopplas till')
    io.tables.ediel_inbound_cases = []
    expect(directionNotice({ message_code: 'Z05', parsed_production: { directionIssue: 'unknown' }, proposed_action: {} }, false)).toEqual(['Meddelandet anger ingen riktning. Koppla ärendet till en registrerad mätpunkt. Ingen ny mätpunkt skapas.'])
  })
})

describe('messages without a direction code in field 242 (Z14V, Z14N, Z01)', () => {
  const ENERGY = '8716867000030'
  const without = (messageCode: string, reason: string, installation?: string): EdielMessageRow => {
    const source = message({ messageCode, reason, code: undefined })
    const body = `PIA+5+${ENERGY}`
    source.raw_payload = source.raw_payload!.replace(/(LIN\+1[^']*')/, `$1${body}'`).replace(/(CAV\+S17')/, `$1${installation ? `CCI++Z22'CAV+${installation}'` : ''}`)
    return source
  }
  it.each([['E17', 'consumption'], ['E18', 'production']])('Z14V with %s in field 513 creates %s', async (installation, direction) => {
    expect((await command(without('Z14', 'S17', installation))).metering_point).toMatchObject({ product_direction: direction, measurement_type: direction })
  })
  const undirected: [string, () => EdielMessageRow][] = [['Z14V with E19', () => without('Z14', 'S17', 'E19')], ['Z14V without field 513', () => without('Z14', 'S17')], ['Z14N', () => without('Z14', 'Z96')], ['Z01L', () => without('Z01', 'Z22')]]
  it.each(undirected)('%s is staged for a handler, creates no point and uses a registered one unchanged', async (_name, source) => {
    expect(await stage(source())).toMatchObject({ status: 'pending_review', parsed_production: { direction: null } })
    await refused('PRODAT_DIRECTION_UNKNOWN', source())
    io.tables.metering_points = [point(A, OWN, { product_direction: 'production', measurement_type: 'production' })]; io.tables.customer_sites = [site(A, OWN, { site_type: 'production' })]
    const { metering_point: meter } = await command(source(), 'update_existing_customer')
    expect({ ...io.tables.metering_points[0], ...meter }).toMatchObject({ product_direction: 'production', measurement_type: 'production' })
  })
  it('field 513 against an energy code is a contradiction, also when it says both directions', () => {
    for (const installationType of ['E18', 'E19']) expect(resolveProdatDirection({ productCode: 'L639Q', installationType })).toEqual({ direction: null, issue: 'contradiction' })
    expect(resolveProdatDirection({ productCode: 'L635Q', installationType: 'E18' })).toEqual({ direction: 'production', issue: null })
    expect(resolveProdatDirection({ installationType: 'E20' })).toEqual({ direction: null, issue: 'unknown' })
  })
  it('field 513 in another message is ignored', () => {
    const source = without('Z14', 'S17', 'E18'); source.raw_payload = source.raw_payload!.replace('BGM+Z14', 'BGM+Z04'); source.message_code = 'Z04'
    expect(parseInboundProdatBusinessData(source).production.direction).toBeNull()
  })
})

describe('a consumption id never leads to the production point that refers to it', () => {
  const fedIn = () => point(A, OWN, { ediel_reference: REFERENCE, product_direction: 'production', measurement_type: 'production' })
  const byId = (companyId = A, id = REFERENCE) => matchMeteringPointIdByIdentifier({ companyId, identifiers: [id], requireUnique: true })
  it('finds the own point, nothing when only the production refers to the id, and never company B', async () => {
    io.tables.metering_points = [fedIn()]
    expect(await byId()).toBeNull(); expect(await byId(A, OWN)).toBe(`3a0-${OWN}`)
    io.tables.metering_points.push(point(A, REFERENCE), point(B, REFERENCE))
    expect(await byId()).toBe(`3a0-${REFERENCE}`); expect(await byId(B)).toBe(`3b0-${REFERENCE}`)
    io.tables.metering_points = [point(A, OWN, { ediel_reference: 'OLD-REFERENCE' })]; expect(await byId(A, 'OLD-REFERENCE')).toBe(`3a0-${OWN}`)
  })
  it('an older fed-in point stored as consumption is not the consumption point either', async () => {
    io.tables.metering_points = [point(A, OWN, { ediel_reference: REFERENCE })]; io.tables.customer_sites = [site(A, OWN)]
    expect(await byId()).toBeNull(); expect(await byId(A, OWN)).toBe(`3a0-${OWN}`)
    expect(await matchMeteringPointForAutomation({ message: message({ own: REFERENCE }), companyId: A } as never)).toEqual([])
    expect(await stage(message({ code: 'L917', own: REFERENCE }))).toMatchObject({ metering_point_id: null, site_id: null })
    io.tables.ediel_inbound_cases = []; io.tables.metering_points = [point(A, 'INTERNAL', { ediel_reference: REFERENCE })]
    expect(await byId()).toBe('3a0-INTERNAL'); expect(await stage(message({ code: 'L917', own: REFERENCE }))).toMatchObject({ metering_point_id: '3a0-INTERNAL' })
  })
  it('the own id counts in whichever column an older fed-in point has it', async () => {
    const none = { meter_point_id: null, metering_point_id: null, normalized_metering_point_id: null, site_facility_id: null, ediel_reference: REFERENCE }
    for (const own of [{ metering_point_id: OWN }, { site_facility_id: OWN }, { meter_point_id: OWN }]) for (const direction of ['consumption', 'production']) {
      const row = point(A, OWN, { ...none, ...own, measurement_type: direction }), source = message({ code: 'L917', own: REFERENCE })
      io.tables.metering_points = [row]; io.tables.ediel_inbound_cases = []
      expect(await byId()).toBeNull(); expect(await matchMeteringPointForAutomation({ message: source, companyId: A } as never)).toEqual([])
      expect(await stage(source)).toMatchObject({ metering_point_id: null }); expect(switchPointIdentifier(row, false)).toBe('site_facility_id' in own && direction === 'production' ? '' : OWN)
    }
    io.tables.metering_points = [point(A, OWN, { ...none, metering_point_id: REFERENCE, ediel_reference: null })]; io.tables.ediel_inbound_cases = []
    expect(await byId()).toBe(`3a0-${OWN}`); expect(await stage(message({ code: 'L917', own: REFERENCE }))).toMatchObject({ metering_point_id: `3a0-${OWN}` })
  })
  it("a fed-in point stored with the site's consumption id yields to the consumption point", async () => {
    io.tables.metering_points = [point(A, OWN, { site_facility_id: REFERENCE }), point(A, REFERENCE)]
    expect(await byId()).toBe(`3a0-${REFERENCE}`)
    io.tables.metering_points = [point(A, OWN, { site_facility_id: REFERENCE, product_direction: 'production' })]
    expect(await byId()).toBeNull()
    // Also when it was saved as consumption: its own facility id decides.
    io.tables.metering_points = [point(A, OWN, { site_facility_id: REFERENCE })]
    expect(await byId()).toBeNull()
  })
  it("no message names a fed-in point by its site's id, which may be the consumption facility", async () => {
    const consumptionSite = { site_type: 'consumption', facility_id: REFERENCE, normalized_facility_id: REFERENCE }, productionSite = { site_type: 'production', facility_id: OWN, normalized_facility_id: OWN }
    const z01 = (meteringPoint: Row | null, own: Row | null) => meterPointIdentifier({ meteringPoint, site: own } as never)
    const none = point(A, 'INTERNAL', { site_facility_id: REFERENCE, product_direction: 'production' }), empty = { ...none, meter_point_id: null, metering_point_id: null, normalized_metering_point_id: null }
    expect([none, empty].map(row => switchPointIdentifier(row, false))).toEqual(['INTERNAL', ''])
    expect([none, empty].map(row => z01(row, consumptionSite))).toEqual(['INTERNAL', null])
    for (const code of ['Z03', 'Z09', 'Z13'] as const) expect(validateProdatSwitchContext({ code, switchRequest: {}, site: consumptionSite, meteringPoint: empty } as never).issues.map(issue => issue.code)).toContain('meter_point_id_missing')
    expect(z01(empty, productionSite)).toBe(OWN)
    expect(z01({ ...empty, product_direction: null, site_facility_id: null }, consumptionSite)).toBe(REFERENCE)
    expect(z01(null, consumptionSite)).toBe(REFERENCE)
  })
  it('an older consumption point is found and named by the same id', async () => {
    const row = point(A, 'INTERNAL', { ediel_reference: REFERENCE, site_facility_id: null })
    io.tables.metering_points = [row]
    expect(await byId()).toBe('3a0-INTERNAL'); expect(switchPointIdentifier(row, false)).toBe(REFERENCE)
    expect(switchPointIdentifier({ ...row, product_direction: 'production' }, false)).toBe('INTERNAL')
  })
  it('Z03 names the own id, and a fed-in point never lends the id it refers to', () => {
    const consumption = point(A, REFERENCE), production = fedIn(), old = point(A, OWN, { ediel_reference: REFERENCE })
    expect([consumption, production, old].map(row => switchPointIdentifier(row, false))).toEqual([REFERENCE, OWN, OWN])
    expect(switchPointIdentifier({ ediel_reference: REFERENCE, product_direction: 'production' }, false)).toBe('')
    // NY.61, 25.18: referensfältet används bara när det innehåller ett riktigt anläggnings-id. En egen referens skickas aldrig som ett.
    expect(switchPointIdentifier({ ediel_reference: REFERENCE, meter_point_id: null }, false)).toBe(REFERENCE)
    expect(switchPointIdentifier({ ediel_reference: 'OLD-REFERENCE', meter_point_id: null }, false)).toBe('')
    expect(switchPointIdentifier({ ediel_reference: 'OLD-REFERENCE', meter_point_id: OWN }, false)).toBe(OWN)
    expect(switchPointIdentifier(consumption, true)).toBe('')
  })
  it('Z01 asks about the consumption point when a linked production is on the same site, per company', async () => {
    const same = { site_id: 'site-1' }, check = (companyId = A, meteringPointId?: string) => evaluateZ01Prerequisites({ companyId, customerId: CUSTOMER, siteId: 'site-1', meteringPointId } as never)
    io.tables.customer_sites = [site(A, REFERENCE, { id: 'site-1' })]
    io.tables.metering_points = [{ ...fedIn(), ...same }, point(A, REFERENCE, same), point(B, 'FOREIGN', same)]
    expect((await check()).meteringPointId).toBe(REFERENCE)
    expect((await check(A, OWN)).meteringPointId).toBe(REFERENCE)
    io.tables.metering_points = [{ ...fedIn(), ...same }]
    expect((await check(A, REFERENCE)).meteringPointId).toBe(OWN)
    io.tables.metering_points = [{ ...fedIn(), ...same }, point(A, REFERENCE, { ...same, meter_point_id: null, metering_point_id: null, normalized_metering_point_id: null, site_facility_id: null })]
    expect((await check()).meteringPointId).toBeNull()
    expect((await check(B)).meteringPointId).toBeNull()
  })
  it('the candidate list follows the same rule', async () => {
    const find = async () => (await matchMeteringPointForAutomation({ message: message({ own: REFERENCE }), companyId: A } as never)).map(row => row.entityId)
    io.tables.metering_points = [fedIn()]; expect(await find()).toEqual([])
    io.tables.metering_points.push(point(A, REFERENCE), point(B, REFERENCE)); expect(await find()).toEqual([`3a0-${REFERENCE}`])
  })
})

describe('company boundary', () => {
  it("company B's points never reach company A's case or approval", async () => {
    io.tables.metering_points = [point(B, REFERENCE), point(B, OWN)]; io.tables.customer_sites = [site(B, OWN)]
    const source = message({ code: 'L635Q', reason: 'Z70', reference: REFERENCE }), row = await stage(source)
    expect(row).toMatchObject({ company_id: A, metering_point_id: null, site_id: null, customer_id: null }); expect(row.proposed_action).not.toHaveProperty('directionConflicts')
    expect((await command(source, 'update_existing_customer')).metering_point).toMatchObject({ product_direction: 'production', consumption_point_reference: REFERENCE })
    expect(JSON.stringify(io.commands)).not.toContain(B)
  })
})
