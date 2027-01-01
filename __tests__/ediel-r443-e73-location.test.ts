import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { renderProdat } from '@/lib/ediel/prodatEngine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { buildUtiltsOutboundDraft } from '@/lib/ediel/utilts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertE73RequestAgreement, reviewE73AgreementTerms, reviewE73Locations as compare, type E73LocationSource, type E73LocationScope } from '@/lib/ediel/utilts/e73LocationReview'

const binding = {
  companyId: 'company', environment: 'test' as const, transactionId: 'T1', legalSender: '12345',
  legalReceiver: '54321', mandateId: 'mandate', routeId: 'route', certificateId: 'cert', agreementId: 'agreement',
  seriesId: 'series', periodStart: '2026-10-31T23:00:00Z', periodEnd: '2026-11-01T23:00:00Z',
  role: 'DDQ' as const, requested: 'E66' as const, installation: 'E17' as const,
}
const scope = { ...binding, now: new Date('2026-11-10T00:00:00Z') }
const source: E73LocationSource = {
  ...binding, validFrom: new Date('2026-10-31T23:00:00Z'), validUntil: new Date('2026-12-01T00:00:00Z'),
  queryRight: true, receiveRight: true, routeVerified: true, networkRole: 'MDR',
  objectKind: 'point', objectId: '735999260731000007', agency: '9', area: 'TES',
}
const point = 'LOC+172+735999260731000007::9'
const single = 'LOC+239+TES:SVK:260'
const group = 'LOC+175+RG01::89'
const pair = ['LOC+232+AAA:SVK:260', 'LOC+233+BBB:SVK:260']
const exchange = { ...scope, installation: 'E20' as const }
const boundary = { ...source, installation: 'E20' as const, area: null, areaOut: 'AAA', areaIn: 'BBB' }
const station = { ...source, objectKind: 'regulating' as const, objectId: 'RG01', agency: '89' as const }
function wire(s: E73LocationScope, locations: readonly string[]) {
  return [
    'UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E73::260+DOC+9',
    'NAD+MS+12345:SVK:260','NAD+MR+54321:SVK:260','NAD+' + s.role,
    'IDE+24+T1', ...locations, 'LIN+++8716867000030:::9',
    'DTM+324:202611010000202611020000:719', 'RFF+' + s.requested,
    'CCI+++E12::260', 'CAV+' + s.installation + '::260', 'UNT+' + (12 + locations.length) + '+1', '',
  ].join("'")
}
function reviewE73Locations(s: E73LocationScope, basis: E73LocationSource, loc: readonly string[]) {
  return compare(s, basis, wire(s, loc))
}
const held = { matches: false, canSend: false, grantsAccess: false }
const match = { ...held, matches: true }

it.each(['DDQ','DGI'] as const)('compares separate object and area choices for %s E66', role => {
  const grant = { ...scope, role }
  expect(reviewE73Locations(grant, { ...source, role }, [point, single])).toEqual(match)
  expect(reviewE73Locations(grant, { ...station, role }, [group, single])).toEqual(match)
  expect(reviewE73Locations({ ...exchange, role }, { ...boundary, role }, [point, ...pair])).toEqual(match)
  expect(reviewE73Locations({ ...exchange, role }, { ...boundary, role, objectKind: 'regulating', objectId: 'RG01', agency: '89' }, [group, ...pair])).toEqual(match)
})
it('requires a single point and area for DDQ S02 and holds DGI S02', () => {
  const s = { ...scope, requested: 'S02' as const }
  const b = { ...source, requested: 'S02' as const }
  expect(reviewE73Locations(s, b, [point, single])).toEqual(match)
  expect(reviewE73Locations(s, { ...station, requested: 'S02' }, [group, single])).toEqual(held)
  expect(reviewE73Locations({ ...s, role:'DGI' }, { ...b, role:'DGI' }, [point, single])).toEqual(held)
  expect(reviewE73Locations({ ...s, installation:'E20' }, { ...boundary, requested:'S02' }, [point, ...pair])).toEqual(held)
})
it('F533 checks GS1 including the last digit and never borrows F209', () => {
  const gs = { ...source, objectKind: 'regulating' as const }
  expect(reviewE73Locations(scope, gs, [point.replace('172','175'), single])).toEqual(match)
  expect(reviewE73Locations(scope, { ...gs, objectId:'735999260731000008' }, ['LOC+175+735999260731000008::9', single])).toEqual(held)
  expect(reviewE73Locations(scope, gs, [point, single])).toEqual(held)
})
it.each([
  ['missing F533', [single]], ['both objects', [point, group, single]], ['extra F260b', [group, single, pair[0]]],
  ['wrong agency', ['LOC+175+RG01::9',single]], ['duplicate', [group,group,single]], ['wrong ID', ['LOC+175+RG02::89',single]],
])('holds station with %s', (_, loc) => {
  expect(reviewE73Locations(scope, station, loc)).toEqual(held)
})
it.each([
  ['missing F260b', [point,pair[1]]], ['missing F260c', [point,pair[0]]], ['mixed', [point,single,...pair]],
  ['swapped', [point,'LOC+232+BBB:SVK:260','LOC+233+AAA:SVK:260']], ['other IDE', [point,pair[0],'IDE+24+T2',pair[1]]],
])('holds exchange with %s', (_, loc) => {
  expect(reviewE73Locations(exchange, boundary, loc)).toEqual(held)
})
it.each(Object.keys(binding))('holds a different binding for %s', key => {
  expect(reviewE73Locations({ ...scope, [key]: 'other' }, source, [point,single])).toEqual(held)
})
it('binder certifikatlösa E73 till samma produktionsprofil', () => {
  const transport = { certificateId: null, environment: 'production', tlsProfileId: 'profile' } as const
  const s = { ...scope, ...transport }
  const b = { ...source, ...transport }
  expect(reviewE73Locations(s, b, [point,single])).toEqual(match)
  expect(reviewE73Locations(s, { ...b, tlsProfileId:'other' }, [point,single])).toEqual(held)
  expect(reviewE73Locations(s, { ...source, environment:'production' }, [point,single])).toEqual(held)
  expect(reviewE73Locations({ ...s, environment:'test' }, { ...b, environment:'test' }, [point,single])).toEqual(held)
  expect(reviewE73Locations({ ...s, tlsProfileId:'' }, { ...b, tlsProfileId:'' }, [point,single])).toEqual(held)
})
it.each([
  { queryRight: false }, { receiveRight: false }, { routeVerified: false }, { networkRole:'DEA' },
  { validUntil:scope.now }, { validFrom:new Date(NaN) }, { areaIn:'AAA' }, { areaOut:'AAA' },
  { objectId:' ' }, { area:'TE' },
])('holds incomplete or denied evidence %j', change => {
  expect(reviewE73Locations(scope, { ...source, ...change }, [point,single])).toEqual(held)
})
it.each([
  ['MS+12345','MS+54321'], ['MR+54321','MR+12345'], ['IDE+24+T1','IDE+24+T2'],
  ['RFF+E66','RFF+S02'], ['202611010000','202611010100'], ['CAV+E17','CAV+E20'],
  ['NAD+DDQ','NAD+DGI'], ['E73::260','E74::260'], ['RFF+E66',"RFF+S02'RFF+E66"],
])('holds a different message component %s', (before,after) => {
  const raw = wire(scope, [point,single])
  expect(raw).toContain(before)
  expect(compare(scope, source, raw.replace(before,after))).toEqual(held)
})
it('never joins transactions or messages to complete a location set', () => {
  const raw = wire(scope,[point,single])
  expect(compare(scope,source, raw + raw)).toEqual(held)
  expect(compare(scope,source, wire(scope,[point,'IDE+24+T2',single]))).toEqual(held)
})
it.each(['DDQ','DGI'] as const)('compares the real %s E66 point builder and an altered wire area', async role => {
  const built = await buildUtiltsOutboundDraft({
    code:'E73', environment:'test', senderEdielId:'11111', receiverEdielId:'22222',
    externalReference:'DOC', transactionReference:'T1', applicationReference:role === 'DGI' ? '23-DGI-E66-T' : '23-DDQ-E66-S',
    payload: {
      requestedMessageCode:'E66', legalSenderEdielId:'12345', legalReceiverEdielId:'54321',
      meterPointId:source.objectId, gridAreaId:'TES', periodStart:scope.periodStart, periodEnd:scope.periodEnd,
    },
  })
  const raw = built.rawPayload!
  expect(raw).toContain(single)
  expect(compare({ ...scope, role }, { ...source, role }, raw)).toEqual(match)
  if (role === 'DGI') {
    expect(raw).toContain('23-DGI-E66-T')
    expect(compare({ ...scope, role }, { ...source, role }, raw.replace('23-DGI-E66-T','23-DGI-E66-S'))).toEqual(held)
  }
  expect(compare({ ...scope, role }, { ...source, role }, raw.replace(single,'LOC+239+ZZZ:SVK:260'))).toEqual(held)
})
it('does not silently round the separately authorized period', () => {
  const periodStart = '2026-10-31T23:00:15Z'
  expect(reviewE73Locations({ ...scope, periodStart }, { ...source, periodStart }, [point,single])).toEqual(held)
})
it('holds repeated direction data or migrated legal parties', () => {
  const raw = wire(scope,[point,single])
  expect(compare(scope,source, raw.replace('CAV+E17::260',"CAV+E17::260'CAV+E20::260"))).toEqual(held)
  const moved = raw.replace("NAD+DDQ'IDE+24+T1'", "IDE+24+T1'").replace('LIN+++',"NAD+DDQ'LIN+++")
  expect(compare(scope,source,moved)).toEqual(held)
})

it.each(['DDQ', 'DGI'] as const)('binds E73 F533 and both D52 areas for %s', role => {
  const basis = { ...station, role, installation: 'E20' as const, area: null, areaOut: 'AAA', areaIn: 'BBB' }
  const check = (loc: string[]) => reviewE73Locations({ ...exchange, role }, basis, loc)
  expect(check([group, ...pair])).toEqual(match)
  for (const loc of [[point, ...pair], [group, pair[0]], [group, pair[1]], [group, ...pair, pair[0]],
    [group, pair[0], pair[1].replace('BBB', 'BBC')], [group, pair[0].replace('AAA', 'AAC'), pair[1]]]) {
    expect(check(loc)).toEqual(held)
  }
})

// SG5 object and area choices are independent. Compare the selected field
// against the same mandate and period, including the opposite branch.
const choices = [
  ['04', '209', scope, source, [point, single], point, 'LOC+172+735999888000001014::9', scope, station, [group, single]],
  ['05', '533', scope, station, [group, single], group, 'LOC+175+RG02::89', scope, source, [point, single]],
  ['06', '260a', scope, source, [point, single], single, 'LOC+239+ABC:SVK:260', exchange, boundary, [point, ...pair]],
  ['07', '260b', exchange, boundary, [point, ...pair], pair[0], 'LOC+232+ABC:SVK:260', scope, source, [point, single]],
  ['08', '260c', exchange, boundary, [point, ...pair], pair[1], 'LOC+233+ABC:SVK:260', scope, source, [point, single]],
] as const
it.for(choices.map(([row, field, on, basis, loc, value, wrong, off, other, alt]) => ({
  id: 'FK-U-F-063-1-' + row + '/E73', field, on, basis, loc, value, wrong, off, other, alt,
})))('$id', ({ field, on, basis, loc, value, wrong, off, other, alt }, { task }) => {
  const full = wire(on, loc)
  expect(compare(on, basis, full)).toEqual(match)
  for (const replacement of ['', wrong + "'", value + "'" + value + "'"]) {
    expect(compare(on, basis, full.replace(value + "'", replacement))).toEqual(held)
  }
  expect(compare(off, other, wire(off, alt))).toEqual(match)
  expect(compare(off, other, wire(off, [...alt, value]))).toEqual(held)
  expect(compare(on, { ...basis, companyId: 'other' }, full)).toEqual(held)
  Object.assign(task.meta, { field, value, wrong, loc, alt })
})

it('FK-U-F-064-1-13/E73', async ({ task }) => {
  const refs = ['23-DDQ-E66-S', '23-DGI-E66-T', '23-DDQ-S02-S']
  for (const applicationReference of refs) {
    const role = applicationReference.includes('DGI') ? 'DGI' as const : 'DDQ' as const
    const requested = applicationReference.includes('S02') ? 'S02' as const : 'E66' as const
    const s = { ...scope, role, requested }
    const b = { ...source, role, requested }
    const built = await buildUtiltsOutboundDraft({
      code: 'E73', environment: 'test', senderEdielId: '11111', receiverEdielId: '22222',
      externalReference: 'DOC', transactionReference: 'T1', applicationReference,
      payload: {
        requestedMessageCode: requested, legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
        meterPointId: b.objectId, gridAreaId: 'TES', periodStart: s.periodStart, periodEnd: s.periodEnd,
      },
    })
    const payload = built.rawPayload!
    const ref = 'RFF+' + requested
    expect(payload).toContain(applicationReference)
    expect(compare(s, b, payload)).toEqual(match)
    if (role === 'DGI') expect(compare(s, b, payload.replace(applicationReference, '23-DGI-E66-S'))).toEqual(held)
    for (const wrong of refs.filter(r => r !== applicationReference)) {
      expect(compare(s, b, payload.replace(applicationReference, wrong))).toEqual(held)
    }
    for (const invalid of ['', applicationReference + ':EXTRA', applicationReference.toLowerCase()]) {
      expect(compare(s, b, payload.replace(applicationReference, invalid))).toEqual(held)
    }
    expect(compare(s, b, payload.replace('UNH+', "UNB+UNOC:3+11111+22222'UNH+"))).toEqual(held)
    const absent = payload.replace(ref + "'", '')
    for (const changed of [absent, payload.replace(ref, ref + ':OTHER'), payload.replace(ref, ref + "'" + ref),
      absent.replace('UNT+', ref + "'UNT+"), absent.replace('DTM+324', ref + "'DTM+324")]) {
      expect(compare(s, b, changed)).toEqual(held)
    }
  }
  Object.assign(task.meta, { field: '503', refs })
})

it('FK-U-F-065-1-04/E73', ({ task }) => {
  const types = ['E17', 'E18', 'E20'] as const
  for (const installation of types) {
    const s = { ...scope, installation }
    const b = installation === 'E20' ? boundary : { ...source, installation }
    const payload = wire(s, installation === 'E20' ? [point, ...pair] : [point, single])
    const cci = 'CCI+++E12::260'
    const cav = 'CAV+' + installation + '::260'
    expect(compare(s, b, payload)).toEqual(match)
    for (const segment of [cci, cav]) {
      for (const replacement of ['', segment + ' ', segment.replace('260', '9'), segment + "'" + segment]) {
        expect(compare(s, b, payload.replace(segment, replacement)), segment + ' -> ' + replacement).toEqual(held)
      }
    }
  }
  Object.assign(task.meta, { field: '513', types })
})

// AV07, U §3.3. Simulated agreement rows are separate from the message.
const db = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
const bulk=vi.hoisted(()=>({create:vi.fn(),send:vi.fn(),task:vi.fn()}))
// Månadsjobbets egna kontroller har egna prov. Här prövas avtal och fullmakt utan attrapp.
vi.mock('@/lib/metering/requestSettings',()=>({automaticMeteringRequestsEnabled:async()=>true,meteringRequestEnvironment:async()=>'test'}))
vi.mock('@/lib/metering/validation',()=>({evaluateMeteringCompletenessForMonth:async()=>({issues:[{code:'metering_values_missing'}]})}))
vi.mock('@/lib/metering/contractMeteringResolution',()=>({loadMeteringResolutionRequirements:async()=>new Map()}))
vi.mock('@/lib/customers/dataTasks',()=>({createCustomerDataTask:bulk.task}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/cis/db',()=>({createGridOwnerDataRequest:bulk.create}))
vi.mock('@/lib/ediel/orchestrator',()=>({prepareAndQueueUtiltsE73:bulk.send}))
vi.mock('@/lib/tenant/scope',()=>({assertUserCanOperateCompany:async()=>undefined}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: db }))
describe('AV07 E73 object and requested type', () => {
  const companyId = '00000000-0000-4000-8000-000000000001'
  const networkActorId = '00000000-0000-4000-8000-000000000002'
  const agreementRowId = '00000000-0000-4000-8000-000000000003'
  const selection = { ...binding, companyId, networkActorId, agreementRowId, sourceReference: 'signed' }
  const basis = { ...source, companyId }
  const body = wire(scope, [point, single])
  const terms = {
    agreementId: 'agreement', mandateId: 'mandate', seriesId: 'series',
    legalEdielId: '12345', networkEdielId: '54321', senderRole: 'DDQ', receiverRole: 'MDR',
    requestedType: 'E66', queryRight: true, receiveRight: true,
    series: { objectKind: 'point', objectId: '735999260731000007', agency: '9', installation: 'E17',
      area: 'TES', areaIn: null, areaOut: null, periodStart: binding.periodStart, periodEnd: binding.periodEnd },
  }
  const row = { id: agreementRowId, company_id: companyId, environment: 'test', counterparty_actor_id: networkActorId,
    capability_code: 'utilts_e73', is_enabled: true, valid_from: '2026-11-10T00:00:00Z', valid_to: null,
    source_reference: 'signed', terms }
  function store(patch: Record<string, unknown> = {}) {
    const saved: Record<string, unknown> = { ...row, ...patch }
    db.from.mockImplementation((table: string) => {
      let found = table === 'tenant_bilateral_agreements'
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => { found = found && saved[field] === value; return query },
        maybeSingle: async () => ({ data: found ? saved : null, error: null }),
      }
      return query
    })
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(scope.now)
    db.from.mockReset()
    store()
  })
  afterEach(() => vi.useRealTimers())
  it.each([['DDQ','E66'], ['DGI','E66'], ['DDQ','S02']] as const)(
    'compares %s %s without granting dispatch or access', async (role, requested) => {
      store({ terms: { ...terms, senderRole: role, requestedType: requested } })
      const raw = wire({ ...scope, role, requested }, [point, single])
      expect(await reviewE73AgreementTerms({ ...selection, role, requested }, { ...basis, role, requested }, raw)).toEqual(match)
    })
  it.each([
    { company_id: networkActorId }, { environment: 'production' }, { counterparty_actor_id: companyId },
    { id: companyId }, { capability_code: 'utilts_e66' }, { is_enabled: false }, { source_reference: 'other' },
    { valid_from: '2026-11-10T00:00:00.000001Z' }, { valid_to: '2026-11-10T01:00:00+01:00' },
    { valid_from: '2026-02-29T00:00:00Z' }, { valid_to: 'invalid' }, { terms: { queryRight: true } },
  ])('holds a different or incomplete record %j', async patch => {
    store(patch)
    expect(await reviewE73AgreementTerms(selection, basis, body)).toEqual(held)
  })
  it.each([
    { queryRight: false }, { receiveRight: false }, { requestedType: 'S02' }, { senderRole: 'DGI' },
    { receiverRole: 'DDQ' }, { agreementId: 'other' }, { mandateId: 'other' }, { seriesId: 'other' },
    { legalEdielId: '33333' }, { networkEdielId: '33333' }, { extraRestriction: true },
    ...Object.keys(terms.series).map(key => ({ series: { ...terms.series, [key]: 'other' } })),
  ])('holds nonmatching agreement terms %j', async patch => {
    store({ terms: { ...terms, ...patch } })
    expect(await reviewE73AgreementTerms(selection, basis, body)).toEqual(held)
  })
  it('refuses a changed physical object or data type before reading agreements', async () => {
    for (const raw of [body.replace(point, group), body.replace('RFF+E66', 'RFF+S02')]) {
      expect(await reviewE73AgreementTerms(selection, basis, raw)).toEqual(held)
    }
    expect(db.from).not.toHaveBeenCalled()
  })
  it('uses the server clock even when an earlier instant is supplied', async () => {
    vi.setSystemTime(source.validUntil)
    expect(await reviewE73AgreementTerms({ ...selection, ...scope, companyId }, basis, body)).toEqual(held)
  })
  it('rechecks the evidence expiry after waiting for the agreement', async () => {
    const read = db.from.getMockImplementation()!
    db.from.mockImplementationOnce((table: string) => {
      vi.setSystemTime(source.validUntil)
      return read(table)
    })
    expect(await reviewE73AgreementTerms(selection, basis, body)).toEqual(held)
    expect(db.from).toHaveBeenCalledOnce()
  })
  it('rejects DGI S02 even with corresponding terms', async () => {
    const target = { role: 'DGI', requested: 'S02' } as const
    store({ terms: { ...terms, senderRole: 'DGI', requestedType: 'S02' } })
    expect(await reviewE73AgreementTerms({ ...selection, ...target }, { ...basis, ...target },
      wire({ ...scope, ...target }, [point, single]))).toEqual(held)
    expect(db.from).not.toHaveBeenCalled()
  })
  it('keeps the last microsecond inside the agreement interval', async () => {
    store({ valid_to: '2026-11-10T00:00:00.000001Z' })
    expect(await reviewE73AgreementTerms(selection, basis, body)).toEqual(match)
  })
  it('holds a failed lookup', async () => {
    db.from.mockImplementation(() => { throw new Error('unavailable') })
    expect(await reviewE73AgreementTerms(selection, basis, body)).toEqual(held)
  })
})

const ports = vi.hoisted(() => ({
  authorize: vi.fn(), identity: vi.fn(), structure: vi.fn(), certificate: vi.fn(), assignment: vi.fn(),
}))
vi.mock('@/lib/ediel/services/authorization', () => ({
  assertEdielTenantActor: ports.authorize, assessEdielServiceAssignment: ports.assignment,
}))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({
  resolveCanonicalTenantEdielIdentityWithEvidence: ports.identity,
  EDIEL_TRANSPORT_AGENT_RELATION_TYPE: 'ediel_transport_agent',
}))
vi.mock('@/lib/ediel/sources/dataRequestStructure', () => ({ requireDataRequestStructure: ports.structure }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/security/outboundRecipientCertificate')>(),
  resolveOutboundRecipientCertificate: ports.certificate,
}))

describe('AV07 live source selection with synthetic database ports', () => {
  const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const companyId = id(1), actorUserId = id(2), requestId = id(3), routeId = id(4), environment = 'test'
  const own = { company_id: companyId }, tenant = { ...own, environment }
  const customer = { ...own, customer_id: id(5) }
  const site = { ...customer, site_id: id(6), grid_owner_id: id(7) }
  const subject = { ...site, metering_point_id: id(8) }
  const times = { valid_from: '2026-10-01T00:00:00Z', valid_to: '2027-01-01T00:00:00Z' }
  const active = { ...tenant, ...times, is_enabled: true }
  const app = '23-DDQ-E66-S'
  const request = { ...subject, id: requestId, request_scope: 'meter_values', status: 'pending', request_payload: {},
    requested_period_start: binding.periodStart, requested_period_end: binding.periodEnd, authorization_document_id: id(9) }
  const transactionId = 'T73' + requestId.replaceAll('-', '')
  const expected = { customerId: id(5), siteId: id(6), pointId: id(8), ownerId: id(7),
    requestedMessageCode: 'E66' as const, transactionReference: transactionId, applicationReference: app,
    start: binding.periodStart, end: binding.periodEnd, routeProfileId: id(10), bilateralCapabilityId: id(11),
    meterIdentifier: source.objectId, sender: '12345', receiver: '54321' }
  const input = { companyId, actorUserId, environment, requestId, routeId, expected } as const
  const agreement = { ...active, id: id(12), capability_code: 'utilts_e73', counterparty_actor_id: id(13),
    source_reference: 'signed', terms: {
      agreementId: id(12), mandateId: id(14), seriesId: id(8), legalEdielId: '12345', networkEdielId: '54321',
      senderRole: 'DDQ', receiverRole: 'MDR', requestedType: 'E66', queryRight: true, receiveRight: true,
      series: { objectKind: 'point', objectId: source.objectId, agency: '9', installation: 'E17',
        area: 'TES', areaIn: null, areaOut: null, periodStart: binding.periodStart, periodEnd: binding.periodEnd },
    } }
  const identity = { companyId, environment, legalActorId: id(15), legalEdielId: '12345', transportActorId: id(15),
    transportEdielId: '12345', roleCodes: ['electricity_supplier'], representedByTransportAgent: false, transportRelationId: null }
  const resolution='60', method='Z02'
  const selection = { status:'selected', coverage:{supplyPeriodId:id(71), baselineSourceMessageId:id(72)},
    states:[{sourceMessageId:id(73), assessmentId:id(74), meterSourceMessageId:id(75), registerSourceMessageId:id(76),
      measurements:{measurementMethod:{value:method, sourceMessageId:id(77)}}}] }
  const parsed = { measurementMethod:method, resolution, readingFrequency:'D', timeSeriesProduct:'8716867000030',
    structuralSource:{snapshotId:id(78), readsetHash:'a'.repeat(64), selection} }
  const common = { id: id(16), ...subject, environment, direction: 'outbound', message_standard: 'edifact',
    message_family: 'UTILTS', message_code: 'E73', grid_owner_data_request_id: requestId, communication_route_id: routeId,
    sender_ediel_id: '12345', receiver_ediel_id: '54321', route_profile_id: id(10), transaction_reference: transactionId,
    application_reference: app, receiver_email: 'grid@example.invalid', status: 'prepared' }
  type Row = Record<string, unknown>
  let rows: Record<string, Row[]>
  let raw: string
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(scope.now)
    db.from.mockReset()
    ports.authorize.mockReset().mockResolvedValue(undefined)
    ports.assignment.mockReset()
    ports.identity.mockReset().mockImplementation(async ({asOf}) => ({ identity, evidence: { evaluatedAt: asOf, completeness: 'exact_count' } }))
    ports.structure.mockReset().mockResolvedValue({ legalSupplier: '12345', legalNetwork: '54321', objectId: source.objectId,
      identityAgency: '9', periodStart: binding.periodStart, periodEnd: binding.periodEnd, snapshotId:id(79), readsetHash:'b'.repeat(64),
      selection:structuredClone(selection), resolution,
      fields: { productCode: '8716867000030', measurementMethod:method, reportingFrequency:'D' } })
    ports.certificate.mockReset().mockResolvedValue({ id: id(17), fingerprintSha256:'a'.repeat(64), recipientCertificates:[{id:id(17),fingerprintSha256:'a'.repeat(64)}], skippedCertificates:[] })
    raw = (await buildUtiltsOutboundDraft({
      code: 'E73', environment, senderEdielId: '12345', receiverEdielId: '54321',
      externalReference: 'E73' + requestId.replaceAll('-', ''), transactionReference: transactionId, applicationReference: app,
      payload: { requestedMessageCode: 'E66', legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
        meterPointId: source.objectId, gridAreaId: 'TES', periodStart: binding.periodStart, periodEnd: binding.periodEnd },
    })).rawPayload!
    rows = structuredClone({
      grid_owner_data_requests: [request],
      ediel_messages: [{ ...common, raw_payload: raw, parsed_payload:parsed }],
      tenant_message_capabilities: [{ ...active, id: id(11), message_family: 'UTILTS', message_code: 'E73', direction: 'outbound', bilateral: true }],
      platform_actor_identifiers: [{ actor_id:id(13), identifier_type:'EdielId', identifier_value:'54321', is_verified:true, valid_from:null,valid_to:null }],
      grid_owners: [{ ...tenant, id: id(7), platform_market_actor_id: id(13), ediel_id: '54321', is_active: true }],
      customer_sites: [{ ...customer, id: id(6), grid_owner_id: id(7), site_type: 'consumption', grid_area_code: 'TES' }],
      metering_points: [{ ...site, id: id(8), meter_point_id: source.objectId }],
      communication_routes: [{ ...own, id: routeId, environment_type: 'bilateral_test', grid_owner_id: id(7), is_active: true }],
      ediel_route_profiles: [{ ...active, id: id(10), communication_route_id: routeId, sender_ediel_id: '12345',
        receiver_ediel_id: '54321', receiver_email: common.receiver_email, receiver_certificate_id: id(17), is_active: true }],
      tenant_bilateral_agreements: [agreement],
      customer_authorization_documents: [{ ...customer, id: id(9), site_id: id(6), metering_point_id: id(8), status: 'signed', power_of_attorney_id: id(18) }],
      authorization_scopes: [{ ...customer, id: id(14), authorization_document_id: id(9), status: 'active', revoked_at: null,
        valid_from: '2026-10-01', valid_to: null, covers_metering_data: true, signed_scope_snapshot: ['metering_data'] }],
      powers_of_attorney: [{ ...customer, id: id(18), signed_scope_snapshot:['metering_data'], document_id:id(9), site_id: id(6), metering_point_id: id(8), status: 'signed',
        revoked_at: null, signed_at: times.valid_from, valid_from: '2026-10-01', valid_to: null, valid_until: null, expires_at: null }],
    })
    db.from.mockImplementation((table: string) => {
      let found = rows[table] ?? []
      const query = {
        select: () => query,
        eq: (field: string, value: unknown) => {
          found = found.filter(row => (field.startsWith('terms->>') ? (row.terms as Row)[field.slice(8)] : row[field]) === value)
          return query
        },
        contains: (field:string, required:string[]) => {
          found=found.filter(row=>Array.isArray(row[field]) && required.every(v=>(row[field] as unknown[]).includes(v)))
          return query
        },
        ilike: (field: string, value: string) => query.eq(field, value),
        is: (field: string, value: unknown) => query.eq(field, value),
        lte: (field: string, value: string) => { found = found.filter(r => String(r[field]) <= value); return query },
        lt: (field: string, value: string) => { found = found.filter(r => String(r[field]) < value); return query },
        gt: (field: string, value: string) => { found = found.filter(r => String(r[field]) > value); return query },
        or: (filter: string) => {
          if (filter.startsWith('company_id.')) {
            expect(filter).toBe(`company_id.is.null,company_id.eq."${companyId}"`)
            found = found.filter(r => r.company_id === null || r.company_id === companyId)
          } else found = found.filter(r => r.valid_to === null || String(r.valid_to) > scope.now.toISOString())
          return query
        },
        in: (field: string, values: unknown[]) => { found = found.filter(row => values.includes(row[field])); return query },
        order: () => query,
        range: async (from: number, to: number) => ({ data: found.slice(from, to + 1), error: null }),
        limit: async (n: number) => ({ data: found.slice(0, n), count: found.length, error: null }),
        maybeSingle: async () => ({ data: found.length === 1 ? found[0] : null, error: found.length > 1 ? {} : null }),
      }
      return query
    })
  })
  afterEach(() => { vi.useRealTimers() })
  const check = () => assertE73RequestAgreement({ ...input, stage: 'draft', raw })
  describe('UTILTS E73 till nätägare över TLS', () => {
    const production = { ...input, environment: 'production' } as const
    const legal = { ...times, actor_id:identity.legalActorId, identifier_value:identity.legalEdielId }
    beforeEach(async () => {
      for (const table of ['ediel_messages','tenant_message_capabilities','tenant_bilateral_agreements','grid_owners','ediel_route_profiles']) {
        for (const row of rows[table]) row.environment = 'production'
      }
      Object.assign(rows.communication_routes[0], {
        environment_type: 'production', route_scope: 'meter_values', route_type: 'ediel_partner',
        target_system: 'production_ediel', market_party_role: 'grid_owner', counterparty_ediel_id: common.receiver_ediel_id,
        target_email: common.receiver_email,
      })
      Object.assign(rows.ediel_route_profiles[0], {
        environment_type: 'production', direction: 'outbound', is_production_route: true, is_test_route: false,
        is_production_ready: true, production_mode: 'live', default_test_flag: 0, message_standard: 'edifact',
        payload_format: 'edifact', message_family: 'UTILTS', message_code: 'E73', business_code: 'E73',
        application_reference: app, transport_type: 'smtp', tls_required: true, signing_mode: 'none',
        smtp_to: common.receiver_email, certificate_required: false, receiver_certificate_id: null, certificate_id: null,
        security_policy_status: 'approved', encryption_mode: 'none', transport_security_mode: 'unencrypted',
        allow_unencrypted_production: false, sender_sub_address: null, sender_subaddress: null,
        receiver_sub_address: null, receiver_subaddress: null, receiver_message_subaddress: null,
      })
      ports.identity.mockImplementation(async ({asOf}) => ({
        identity: { ...identity, environment: 'production' },
        evidence: { evaluatedAt: asOf, completeness: 'exact_count', records:{ identifiers:[legal], relations:[] } },
      }))
      raw = (await buildUtiltsOutboundDraft({
        code: 'E73', environment: 'production', senderEdielId: '12345', receiverEdielId: '54321',
        externalReference: 'E73' + requestId.replaceAll('-', ''), transactionReference: transactionId, applicationReference: app,
        payload: { requestedMessageCode: 'E66', legalSenderEdielId: '12345', legalReceiverEdielId: '54321',
          meterPointId: source.objectId, gridAreaId: 'TES', periodStart: binding.periodStart, periodEnd: binding.periodEnd },
      })).rawPayload!
      Object.assign(rows.ediel_messages[0], { raw_payload: raw, test_flag: 0 })
    })
    function verify(stage: 'prepare' | 'draft' | 'queue' | 'recovery' | 'send', sender='12345') {
      return assertE73RequestAgreement({ ...production, expected:{ ...expected,sender }, stage, raw, messageId: common.id,
        sending: structuredClone(rows.ediel_messages[0]) as unknown as import('@/lib/ediel/types').EdielMessageRow })
    }
    it.each(['prepare','draft','queue','recovery','send'] as const)('kräver TLS och fullmakt även utan mottagarcertifikat vid %s', async stage => {
      await expect(verify(stage)).resolves.toMatchObject({
        profileId: id(10), certificateId: null, fingerprints: [], authority: { agreementId: id(12), mandateId: id(14) },
      })
      rows.powers_of_attorney[0].revoked_at = scope.now.toISOString()
      await expect(verify(stage)).rejects.toThrow('utilts_e73_agreement_required')
      expect(ports.certificate).not.toHaveBeenCalled()
    })
    function delegate() {
      const relation = { ...active, environment: 'production', id:id(62), counterparty_actor_id:id(61),
        relation_type:'ediel_transport_agent', mandate_roles:['electricity_supplier'], edi_agreement_reference:'signed',
        edi_agreement_signed_on:'2026-10-01', svk_approved_on:'2026-10-01' }
      rows.tenant_counterparty_relations = [relation]
      const records = {
        identifiers: [legal], relations: [relation],
        transportIdentifiers: [{ id:id(65), actor_id:id(61), identifier_type:'EdielId', valid_from:'2026-11-01',
          valid_to:'2026-12-01', is_verified:true, identifier_value:'11111' }],
      }
      rows.platform_actor_identifiers.push({ ...records.transportIdentifiers[0] })
      ports.identity.mockImplementation(async ({asOf}) => ({
        identity: { ...identity, environment:'production', transportActorId:id(61), transportEdielId:'11111',
          transportRelationId:relation.id, representedByTransportAgent:true },
        evidence: { evaluatedAt:asOf, completeness:'exact_count', records },
      }))
      raw = raw.replace('12345:ZZ','11111:ZZ')
      Object.assign(rows.ediel_messages[0], { sender_ediel_id:'11111', raw_payload:raw })
      return records
    }
    it.each(['prepare','draft','queue','recovery','send'] as const)('binder ombudets UNB till bolagets eget id vid %s', async stage => {
      delegate()
      await expect(verify(stage,'11111')).resolves.toMatchObject({ certificateId:null, authority:{
        legalActorId:id(15), legalSender:'12345', transportActorId:id(61), transportSender:'11111', transportRelationId:id(62),
      } })
      rows.tenant_counterparty_relations[0].svk_approved_on = null
      await expect(verify(stage,'11111')).rejects.toThrow('utilts_e73_agreement_required')
    })
    it.each(['profile','role','duplicateAgent','duplicateId','unverified','expired','differentTenant','changedUNB','changedMandate'])(
      'stoppar felaktigt eller ändrat ombud före sändning (%s)', async change => {
        const records = delegate()
        await verify('queue','11111')
        const relation = records.relations[0]
        if (change === 'profile') rows.ediel_route_profiles[0].sender_ediel_id = '11111'
        if (change === 'role') relation.mandate_roles = ['energy_service_company']
        if (change === 'duplicateAgent') records.relations.push({ ...relation, id:id(63) })
        if (change === 'duplicateId') records.identifiers.push({ ...legal })
        if (change === 'unverified') records.transportIdentifiers[0].is_verified = false
        if (change === 'expired') records.transportIdentifiers[0].valid_to = '2026-11-10'
        if (change === 'differentTenant') relation.company_id = id(63)
        if (change === 'changedUNB') {
          raw = raw.replace('11111:ZZ','12345:ZZ')
          rows.ediel_messages[0].raw_payload = raw
        }
        if (change === 'changedMandate') {
          const structure = await ports.structure()
          ports.structure.mockImplementationOnce(async () => { relation.id = id(63); return structure })
        }
        await expect(verify('send','11111')).rejects.toThrow('utilts_e73_agreement_required')
      })
    it.each(['11111','33333'])('stoppar ett andra aktivt Ediel-id för ombudet (%s)', async alias => {
      const current = delegate().transportIdentifiers[0]
      await verify('queue','11111')
      rows.platform_actor_identifiers.push({ ...current, id:id(66), identifier_type:'ediel_id', identifier_value:alias })
      await expect(verify('send','11111')).rejects.toThrow('utilts_e73_agreement_required')
    })
    it('omprövar alias, giltighet, verifiering och samma valda id före avlämning', async () => {
      const current = delegate().transportIdentifiers[0]
      const alias = { ...current, id:id(66), identifier_type:'ediel_id', valid_to:'2026-11-10', is_verified:false }
      rows.platform_actor_identifiers.push(alias)
      await verify('send','11111')
      alias.valid_to = '2026-11-11'
      await expect(verify('send','11111')).rejects.toThrow('utilts_e73_agreement_required')
      alias.valid_to = '2026-11-10'
      const selected = rows.platform_actor_identifiers.find(row => row.id === id(65))!
      selected.id = id(67)
      await expect(verify('send','11111')).rejects.toThrow('utilts_e73_agreement_required')
    })
    it('stoppar DGI-E66-S före källkontroll även med generisk profil', async () => {
      rows.ediel_route_profiles[0].application_reference = null
      await expect(assertE73RequestAgreement({ ...production,stage:'prepare',
        expected:{ ...expected,applicationReference:'23-DGI-E66-S' } })).rejects.toThrow('utilts_e73_agreement_required')
      expect(ports.identity).not.toHaveBeenCalled()
    })
    it('tillåter en generisk profil enbart med rätt referens i E73', async () => {
      rows.ediel_route_profiles[0].application_reference = null
      await expect(verify('send')).resolves.toMatchObject({ certificateId: null })
      rows.ediel_messages[0].application_reference = null
      await expect(verify('send')).rejects.toThrow('utilts_e73_agreement_required')
    })
    it.each<[string,string,unknown]>([
      ['ediel_route_profiles', 'tls_required', false],
      ['ediel_route_profiles', 'application_reference', '23-DGI-E66-T'],
      ['ediel_route_profiles', 'transport_type', 'other'],
      ['ediel_route_profiles', 'is_test_route', true],
      ['ediel_route_profiles', 'smtp_to', null],
      ['ediel_route_profiles', 'own_ediel_id', '33333'],
      ['ediel_route_profiles', 'counterparty_ediel_id', '33333'],
      ['ediel_route_profiles', 'own_subaddress', 'other'],
      ['ediel_route_profiles', 'counterparty_subaddress', 'other'],
      ['ediel_route_profiles', 'subaddress_required', true],
      ['ediel_route_profiles', 'tls_required', null],
      ['ediel_route_profiles', 'encryption_mode', 'smime'],
      ['ediel_route_profiles', 'transport_security_mode', 'needs_verification'],
      ['ediel_route_profiles', 'receiver_certificate_id', id(17)],
      ['ediel_route_profiles', 'certificate_id', id(17)],
      ['ediel_route_profiles', 'certificate_required', true],
      ['ediel_route_profiles', 'receiver_email', 'other@example.invalid'],
      ['ediel_route_profiles', 'sender_ediel_id', '54321'],
      ['ediel_route_profiles', 'company_id', id(91)],
      ['communication_routes', 'grid_owner_id', id(92)],
      ['communication_routes', 'market_party_role', 'supplier'],
      ['communication_routes', 'counterparty_ediel_id', null],
      ['ediel_messages', 'test_flag', 1],
      ['ediel_messages', 'sender_sub_address', 'INVALID'],
      ['communication_routes', 'environment_type', 'tgt_test'],
      ['ediel_messages', 'expected_receiver_certificate_id', id(17)],
      ['ediel_messages', 'was_smime_encrypted', true],
      ['tenant_bilateral_agreements', 'is_enabled', false],
      ['tenant_bilateral_agreements', 'counterparty_actor_id', id(93)],
      ['tenant_bilateral_agreements', 'terms', { ...agreement.terms, receiveRight: false }],
      ['tenant_bilateral_agreements', 'terms', { ...agreement.terms, queryRight: false }],
      ['tenant_bilateral_agreements', 'terms', { ...agreement.terms, seriesId: id(94) }],
    ])('omprövar %s.%s före sändning', async (table,key,value) => {
      await verify('queue')
      rows[table][0][key] = value
      await expect(verify('send')).rejects.toThrow('utilts_e73_agreement_required')
      expect(ports.certificate).not.toHaveBeenCalled()
    })
  })

  for (const stage of ['queue','recovery','send'] as const) {
    it.each(['missing','snapshot','hash','supply','source','meter','register','inherited','method','frequency','resolution','product'] as const)(
      'checks saved DDQ structure at '+stage+' (%s)',async change=>{
        const row=rows.ediel_messages[0]
        const verify=()=>assertE73RequestAgreement({...input,stage,raw,messageId:common.id,
          sending:structuredClone(row) as unknown as import('@/lib/ediel/types').EdielMessageRow})
        // A new protected read has a different receipt even for the same selected sources.
        await verify()
        const data=structuredClone(parsed)
        const state=data.structuralSource.selection.states[0]
        if(change==='snapshot') data.structuralSource.snapshotId='invalid'
        if(change==='hash') data.structuralSource.readsetHash='invalid'
        if(change==='supply') data.structuralSource.selection.coverage.supplyPeriodId=id(87)
        if(change==='source') state.sourceMessageId=id(87)
        if(change==='meter') state.meterSourceMessageId=id(87)
        if(change==='register') state.registerSourceMessageId=id(87)
        if(change==='inherited') state.measurements.measurementMethod.sourceMessageId=id(87)
        if(change==='method') data.measurementMethod='Z04'
        if(change==='frequency') data.readingFrequency='M'
        if(change==='resolution') data.resolution='15'
        if(change==='product') data.timeSeriesProduct='other'
        row.parsed_payload=change==='missing'?null:data
        ports.certificate.mockClear()
        await expect(verify()).rejects.toThrow('utilts_e73_agreement_required')
        expect(ports.certificate).not.toHaveBeenCalled()
      })
  }
  it('rejects DDQ when only the sending copy uses a different structural receipt',async()=>{
    const sending=structuredClone(rows.ediel_messages[0]) as unknown as import('@/lib/ediel/types').EdielMessageRow
    sending.parsed_payload={...parsed,structuralSource:{...parsed.structuralSource,snapshotId:id(98)}}
    await expect(assertE73RequestAgreement({...input,stage:'send',raw,messageId:common.id,sending}))
      .rejects.toThrow('utilts_e73_agreement_required')
  })
  it.each(['valid','revoked','changed','ambiguous'])('staff document batch %s',async mode=>{
    const {queueStaffBulkMeteringRequests,bulkMeteringPeriod}=await import('@/lib/cis/bulkMeteringCoverage')
    const period=bulkMeteringPeriod('2026-11')
    const terms=structuredClone(agreement.terms)
    terms.series.periodStart=period.start
    terms.series.periodEnd=period.end
    rows.tenant_bilateral_agreements[0].terms=terms
    if(mode==='revoked')rows.powers_of_attorney[0].revoked_at=times.valid_from
    if(mode==='ambiguous')rows.tenant_bilateral_agreements.push({...agreement,id:id(50),terms})
    const point={...site,id:id(8)}
    bulk.create.mockReset().mockImplementation(async p=>({...request,
      authorization_document_id:mode==='changed'?id(97):p.authorizationDocumentId,
      automation_origin:p.automationOrigin,automation_key:p.automationKey,
      request_payload:{...p.requestPayload,authorization_document_id:p.authorizationDocumentId,
        requested_period_start:p.requestedPeriodStart,requested_period_end:p.requestedPeriodEnd}}))
    db.rpc.mockReset().mockResolvedValue({data:'token',error:null})
    bulk.send.mockReset().mockResolvedValue({id:id(61)})
    const selection={period,sites:[{...customer,id:id(6)}],meteringPoints:[{...point,id:id(77)},point],
      coverage:new Map([id(77),id(8)].map(key=>[key,{request:'none',status:'empty'}]))}
    const result=await queueStaffBulkMeteringRequests({actorUserId,environment,
      selection:selection as unknown as Parameters<typeof queueStaffBulkMeteringRequests>[0]['selection']})
    expect(result.outcomes.map(row=>row.status)).toEqual(['review',mode==='valid'?'queued':'review'])
    expect(bulk.create).toHaveBeenCalledTimes(['revoked','ambiguous'].includes(mode)?0:1)
    if(mode==='valid')expect(bulk.create).toHaveBeenCalledWith(expect.objectContaining({
      authorizationDocumentId:id(9),automationOrigin:'staff_bulk_metering_v1',automationKey:'meter-values:'+companyId+':'+id(8)+':2026-11',
    }))
    expect(db.rpc).toHaveBeenCalledTimes(mode==='valid'?1:0)
    expect(bulk.send).toHaveBeenCalledTimes(mode==='valid'?1:0)
  })
  it.each(['valid','revoked','missing'])('månadsjobbet med %s fullmakt låser aldrig personalens begäran',async mode=>{
    const {runMeteringMarketDataAutopilot}=await import('@/lib/metering/monthlyAutopilot')
    const {queueStaffBulkMeteringRequests,bulkMeteringPeriod}=await import('@/lib/cis/bulkMeteringCoverage')
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
    const period=bulkMeteringPeriod('2026-11')
    const terms=structuredClone(agreement.terms)
    Object.assign(terms.series,{periodStart:period.start,periodEnd:period.end})
    rows.tenant_bilateral_agreements[0].terms=terms
    ports.structure.mockImplementation(async()=>({legalSupplier:'12345',legalNetwork:'54321',objectId:source.objectId,identityAgency:'9',
      periodStart:period.start,periodEnd:period.end,snapshotId:id(79),readsetHash:'b'.repeat(64),selection:structuredClone(selection),resolution,
      fields:{productCode:'8716867000030',measurementMethod:method,reportingFrequency:'D'}}))
    const powers=rows.powers_of_attorney
    if(mode==='revoked')powers[0].revoked_at=times.valid_from
    if(mode==='missing')rows.powers_of_attorney=[]
    Object.assign(rows.metering_points[0],{status:'active',customer_site_id:null})
    rows.grid_owner_data_requests=[]
    bulk.task.mockReset().mockResolvedValue(undefined)
    bulk.create.mockReset().mockImplementation(async p=>{
      const found=rows.grid_owner_data_requests.find(row=>row.automation_key===p.automationKey)
      if(found)return found
      const saved={...request,authorization_document_id:p.authorizationDocumentId??null,
        automation_origin:p.automationOrigin,automation_key:p.automationKey,
        requested_period_start:p.requestedPeriodStart.slice(0,10),requested_period_end:p.requestedPeriodEnd.slice(0,10),
        request_payload:{...p.requestPayload,authorization_document_id:p.authorizationDocumentId??null,
          requested_period_start:p.requestedPeriodStart,requested_period_end:p.requestedPeriodEnd}}
      rows.grid_owner_data_requests.push(saved)
      return saved
    })
    // Förberedelsens avtalsprövning är den riktiga. Den läser den sparade begäran.
    bulk.send.mockReset().mockImplementation(async()=>{
      await assertE73RequestAgreement({...input,stage:'prepare',expected:{...expected,start:period.start,end:period.end}})
      return {id:id(61)}
    })
    const month=()=>runMeteringMarketDataAutopilot({companyId,billingMonth:'2026-11',actorUserId,communicationRouteByPoint:new Map([[id(8),routeId]])})
    const result=await month()
    if(mode==='valid') {
      expect(result.decisions).toMatchObject([{decision:'RETRY',dataRequestId:requestId}])
      expect(rows.grid_owner_data_requests).toMatchObject([{authorization_document_id:id(9),request_payload:{ediel_environment:'test',communication_route_id:routeId}}])
      return
    }
    expect(result.decisions).toMatchObject([{decision:'REVIEW',error:expect.stringContaining('fullmakt')}])
    expect(rows.grid_owner_data_requests).toEqual([])
    expect(bulk.send).not.toHaveBeenCalled()
    // Fullmakten kompletteras. Personalens begäran för samma månad går igenom.
    rows.powers_of_attorney=[{...powers[0],revoked_at:null}]
    db.rpc.mockReset().mockResolvedValue({data:'token',error:null})
    const batch={period,sites:[{...customer,id:id(6)}],meteringPoints:[{...site,id:id(8)}],coverage:new Map([[id(8),{request:'none',status:'empty'}]])}
    const staff=await queueStaffBulkMeteringRequests({actorUserId,environment,
      selection:batch as unknown as Parameters<typeof queueStaffBulkMeteringRequests>[0]['selection']})
    expect(staff.outcomes).toMatchObject([{status:'queued'}])
    expect(rows.grid_owner_data_requests).toMatchObject([{automation_origin:'staff_bulk_metering_v1',authorization_document_id:id(9)}])
  })
  const resolve = async () => (await import('@/lib/ediel/utilts/e73LocationReview')).staffE73Document({
    companyId, actorUserId, environment, customerId:id(5), siteId:id(6), pointId:id(8), ownerId:id(7),
    start:binding.periodStart,end:binding.periodEnd,
  })
  it('staff document matches the sole DDQ mandate even with unrelated documents',async()=>{
    rows.customer_authorization_documents.unshift({...rows.customer_authorization_documents[0],id:id(87)})
    await expect(resolve()).resolves.toBe(id(9))
  })
  it('keeps the existing E73 site and meter link to a shared network', async () => {
    rows.grid_owners[0].company_id = null
    await expect(resolve()).resolves.toBe(id(9))
    await expect(check()).resolves.toBeDefined()
  })
  it('staff document keeps DGI separate',async()=>{
    rows.tenant_bilateral_agreements[0].terms={...agreement.terms,senderRole:'DGI'}
    await expect(resolve()).resolves.toBeNull()
    expect(db.from).not.toHaveBeenCalledWith('authorization_scopes')
  })
  it.each([
    ['grid_owners','environment','production'],['grid_owners','company_id',id(91)],
    ['tenant_bilateral_agreements','counterparty_actor_id',id(91)],['tenant_bilateral_agreements','is_enabled',false],
    ['customer_authorization_documents','site_id',null],['customer_authorization_documents','metering_point_id',id(91)],
    ['authorization_scopes','customer_id',id(91)],['authorization_scopes','revoked_at',times.valid_from],
    ['authorization_scopes','covers_metering_data',false],['powers_of_attorney','status','revoked'],
    ['powers_of_attorney','company_id',id(91)],['powers_of_attorney','expires_at',times.valid_from],
    ['metering_points','customer_id',id(91)],['customer_sites','grid_owner_id',id(91)],
  ] as const)('staff document refuses %s %s',async (table,field,value)=>{
    rows[table][0][field]=value
    await expect(resolve()).rejects.toThrow('utilts_e73_agreement_required')
  })
  it.each(['DDQ','DGI'])('staff document refuses ambiguous agreement with %s',async role=>{
    rows.tenant_bilateral_agreements.push({...agreement,id:id(90),terms:{...agreement.terms,senderRole:role}})
    await expect(resolve()).rejects.toThrow('utilts_e73_agreement_required')
  })
  it.each([null, '', '  ', 'unknown', 'both'])('holds DDQ E66 for an unproven site direction %j', async direction => {
    const prepare = () => assertE73RequestAgreement({ ...input, stage: 'prepare' })
    rows.customer_sites[0].site_type = direction
    ports.certificate.mockClear()
    await expect(prepare()).rejects.toThrow('utilts_e73_agreement_required')
    expect(ports.certificate).not.toHaveBeenCalled()
    rows.customer_sites[0].site_type = ' Förbrukning '
    await expect(prepare()).resolves.toMatchObject({ authority: { agreementId: rows.tenant_bilateral_agreements[0].id } })
  })
  it('rejects an otherwise identical bilateral agreement owned by another company at prepare', async () => {
    const prepare = () => assertE73RequestAgreement({ ...input, stage: 'prepare' })
    const agreements = rows.tenant_bilateral_agreements
    const original = agreements[0]
    expect(original.company_id).toBe(companyId)
    await expect(prepare()).resolves.toMatchObject({ authority: { agreementId: original.id } })
    agreements[0] = { ...original, company_id: id(77) }
    ports.certificate.mockClear()
    await expect(prepare()).rejects.toThrow('utilts_e73_agreement_required')
    expect(ports.certificate).not.toHaveBeenCalled()
    agreements[0] = original
    await expect(prepare()).resolves.toMatchObject({ authority: { agreementId: original.id } })
  })
  it.each(['receiver_message_subaddress', 'receiver_subaddress', 'receiver_sub_address'])(
    'checks the current transport %s for E73 certificates without adding it to UNB', async column => {
      const profile = rows.ediel_route_profiles[0]
      profile[column] = ' GRID01 '
      const prepared = await assertE73RequestAgreement({ ...input, stage: 'prepare' })
      await check()
      await assertE73RequestAgreement({ ...input, stage: 'queue', raw, messageId: common.id })
      expect(ports.certificate).toHaveBeenCalledTimes(3)
      for (const [scope] of ports.certificate.mock.calls) {
        expect(scope).toMatchObject({ companyId, receiverEdielId: '54321', receiverSubaddress: 'GRID01' })
      }
      expect(raw).toContain('+54321:ZZ+')
      profile[column] = 'GRID02'
      const refreshed = await check()
      expect(refreshed.authority).not.toEqual(prepared.authority)
      expect(ports.certificate).toHaveBeenLastCalledWith(expect.objectContaining({ receiverSubaddress: 'GRID02' }))
    },
  )
  it('holds a sealed E73 with a transport subaddress different from the current profile', async () => {
    rows.ediel_route_profiles[0].receiver_message_subaddress = 'GRID01'
    rows.ediel_messages[0].receiver_sub_address = 'GRID02'
    await expect(assertE73RequestAgreement({ ...input, stage: 'queue', raw, messageId: common.id }))
      .rejects.toThrow('utilts_e73_agreement_required')
    expect(ports.certificate).not.toHaveBeenCalled()
  })
  for (const stage of ['prepare', 'draft', 'queue', 'recovery', 'send'] as const) {
    it.each(['valid', 'expires', 'revoked', 'document archived', 'scope revoked'] as const)(
      'rechecks DDQ at ' + stage + ' if the mandate changes while resolving the recipient (%s)', async change => {
        const expiry = new Date(scope.now.getTime() + 10)
        rows.powers_of_attorney[0].expires_at = expiry.toISOString()
        const certificate = ports.certificate.getMockImplementation()!
        ports.certificate.mockImplementationOnce(async (...args) => {
          if (change === 'expires') vi.setSystemTime(expiry)
          if (change === 'revoked') rows.powers_of_attorney[0].revoked_at = scope.now.toISOString()
          if (change === 'scope revoked') rows.authorization_scopes[0].revoked_at = scope.now.toISOString()
          if (change === 'document archived') rows.customer_authorization_documents[0].status = 'archived'
          return certificate(...args)
        })
        const { assertSealedE73Agreement } = await import('@/lib/ediel/flows/utiltsSupplierRequest')
        const sending = structuredClone(rows.ediel_messages[0]) as unknown as import('@/lib/ediel/types').EdielMessageRow
        const result = stage === 'send' ? assertSealedE73Agreement(sending, actorUserId)
          : stage === 'queue' ? assertE73RequestAgreement({ ...input, stage, raw, messageId: common.id })
          : stage === 'recovery' ? assertE73RequestAgreement({ ...input, stage, routeId: null })
          : stage === 'draft' ? check() : assertE73RequestAgreement({ ...input, stage })
        if (change === 'valid') await expect(result).resolves.toMatchObject({ authority: { documentId: id(9) } })
        else await expect(result).rejects.toThrow('utilts_e73_agreement_required')
        expect(ports.certificate).toHaveBeenCalledOnce()
      })
  }
  it('uses the other valid certificates when the one on the route is skipped, and holds when it is not accounted for', async () => {
    const other = { id: id(18), fingerprintSha256: 'b'.repeat(64) }
    ports.certificate.mockResolvedValue({ ...other, recipientCertificates: [other], skippedCertificates: [{ id: id(17), fingerprintSha256: 'a'.repeat(64), reason: 'expired' }] })
    await expect(check()).resolves.toMatchObject({ certificateId: id(17), fingerprints: [id(18) + ':' + 'b'.repeat(64)] })
    for (const skippedCertificates of [[], [{ id: id(19), fingerprintSha256: 'c'.repeat(64), reason: 'expired' }]]) {
      ports.certificate.mockResolvedValue({ ...other, recipientCertificates: [other], skippedCertificates })
      await expect(check()).rejects.toThrow('utilts_e73_agreement_required')
    }
  })
  it('uses the independent request and fresh agreement for the actual draft and queue', async () => {
    await assertE73RequestAgreement({ ...input, stage: 'prepare' })
    await check()
    await assertE73RequestAgreement({ ...input, stage: 'queue', raw, messageId: common.id })
    expect(ports.authorize).toHaveBeenCalledWith({ companyId, actorUserId, permission: 'communication.write' })
    expect(ports.certificate).toHaveBeenCalled()
  })
  it.each([
    ['grid_owner_data_requests', { company_id: id(77) }], ['grid_owner_data_requests', { request_payload: { requestedApplication: 'S02' } }],
    ['platform_actor_identifiers',{is_verified:false}], ['platform_actor_identifiers',{identifier_value:'99999'}],
    ['platform_actor_identifiers',{valid_to:'2026-11-09'}],
    ['grid_owners', { environment: 'production' }], ['grid_owners', { platform_market_actor_id: id(99) }],
    ['metering_points', { customer_id: id(99) }], ['customer_sites', { grid_area_code: 'ZZZ' }],
    ['tenant_bilateral_agreements', { is_enabled: false }], ['tenant_bilateral_agreements', { terms: { queryRight: true } }],
    ['tenant_bilateral_agreements', { valid_to: scope.now.toISOString() }], ['tenant_message_capabilities', { bilateral: false }],
    ['customer_authorization_documents', { status: 'archived' }], ['authorization_scopes', { revoked_at: scope.now.toISOString() }],
    ['authorization_scopes', { signed_scope_snapshot: [] }], ['powers_of_attorney', { revoked_at: scope.now.toISOString() }],
    ['ediel_route_profiles', { receiver_ediel_id: '12345' }], ['communication_routes', { is_active: false }],
  ] as const)('holds changed %s %j', async (table, patch) => {
    Object.assign(rows[table][0], patch)
    await expect(check()).rejects.toThrow()
  })
  it.each([{document_id:id(99)}, {customer_site_id:id(99)}, {signed_scope_snapshot:['supplier_switch']},
    {signed_scope_snapshot:[]}, {valid_from:'2026-09-01'}])('holds a conflicting signed power %j', async patch => {
    Object.assign(rows.powers_of_attorney[0],patch)
    await expect(check()).rejects.toThrow()
  })
  it('accepts matching signed online lookup coverage', async () => {
    for (const table of ['authorization_scopes','powers_of_attorney']) {
      rows[table][0].signed_scope_snapshot = ['supplier_switch','facility_information_lookup']
    }
    await check()
  })
  it('holds a second verified owner across Ediel identifier aliases', async () => {
    const directory = rows.platform_actor_identifiers
    directory.push({...directory[0],actor_id:id(79),identifier_type:'ediel_id'})
    await expect(check()).rejects.toThrow()
    directory[1].actor_id=id(13)
    await check()
  })
  it('uses the fixed market day for both directions of the network lookup', async () => {
    rows.platform_actor_identifiers[0].valid_to='2026-11-10'
    vi.setSystemTime(new Date('2026-11-10T22:59:59Z'))
    await check()
    vi.setSystemTime(new Date('2026-11-10T23:00:00Z'))
    await expect(check()).rejects.toThrow()
  })
  it('stops a duplicate current agreement', async () => {
    rows.tenant_bilateral_agreements.push({ ...agreement, id: id(44) })
    await expect(check()).rejects.toThrow()
  })
  it('holds a changed original on queue recovery', async () => {
    rows.ediel_messages[0].raw_payload = raw.replace(point, group)
    await expect(assertE73RequestAgreement({ ...input, stage: 'recovery' })).rejects.toThrow()
  })
  it('stops the lookup before reading any protected rows for an unauthorized user', async () => {
    ports.authorize.mockRejectedValue(new Error('held'))
    await expect(check()).rejects.toThrow()
    expect(db.from).not.toHaveBeenCalled()
  })
  it('rechecks the stored message on recovery and every send attempt', async () => {
    await assertE73RequestAgreement({ ...input, routeId: null, stage: 'recovery' })
    const { assertSealedE73Agreement } = await import('@/lib/ediel/flows/utiltsSupplierRequest')
    const sending = structuredClone(rows.ediel_messages[0]) as unknown as import('@/lib/ediel/types').EdielMessageRow
    await assertSealedE73Agreement(sending, actorUserId)
    await expect(assertSealedE73Agreement({ ...sending, receiver_email:'changed@example.invalid' }, actorUserId)).rejects.toThrow()
    rows.authorization_scopes[0].revoked_at = scope.now.toISOString()
    await expect(assertSealedE73Agreement(sending, actorUserId)).rejects.toThrow()
  })
  it('keeps transport separate from legal sender and requires Svk approval', async () => {
    const identifier = { valid_from: '2026-11-11', valid_to: '2026-11-12', is_verified: true, identifier_value: '11111' }
    ports.identity.mockImplementation(async ({asOf}) => ({
      identity: { ...identity, transportActorId:id(61), transportEdielId:'11111', transportRelationId:id(62), representedByTransportAgent:true },
      evidence: { evaluatedAt:asOf, completeness:'exact_count', records:{ transportIdentifiers:[
        identifier,
      ] } },
    }))
    rows.tenant_counterparty_relations = [{ ...active, id:id(62), counterparty_actor_id:id(61), relation_type:'ediel_transport_agent',
      mandate_roles:['electricity_supplier'], edi_agreement_reference:'signed', edi_agreement_signed_on:'2026-10-01', svk_approved_on:'2026-10-01' }]
    rows.ediel_route_profiles[0].sender_ediel_id = '11111'
    const delegated = () => assertE73RequestAgreement({ ...input, stage:'draft', expected:{ ...expected, sender:'11111' },
      raw:raw.replace('12345','11111') })
    vi.setSystemTime(new Date('2026-11-10T22:59:59.999Z'))
    await expect(delegated()).rejects.toThrow()
    vi.setSystemTime(new Date('2026-11-10T23:00:00Z'))
    await delegated()
    expect(ports.identity).toHaveBeenLastCalledWith(expect.objectContaining({ transportCalendar: 'E73' }))
    vi.setSystemTime(new Date('2026-11-11T23:00:00Z'))
    await expect(delegated()).rejects.toThrow()
    vi.setSystemTime(new Date('2026-11-10T23:00:00Z'))
    rows.tenant_counterparty_relations[0].svk_approved_on = null
    await expect(delegated()).rejects.toThrow()
  })
  it.each(['BGM+','MKS+','STS+','LIN+','UNB+','+54321:','+12345:'])('rejects altered wire %s', async part => {
    expect(raw).toContain(part)
    raw = raw.replace(part,part+'1')
    await expect(check()).rejects.toThrow()
  })
  it.each([
    ['grid_owner_data_requests',{status:'cancelled'}],
    ['ediel_route_profiles',{smtp_to:'other@example.invalid'}],
    ['communication_routes',{counterparty_ediel_id:'99999'}],
    ['ediel_route_profiles',{message_code:'S07'}],
  ] as const)('rejects superseded scope %s %j', async (table, patch) => {
    Object.assign(rows[table][0],patch)
    await expect(check()).rejects.toThrow()
  })
  it.each(['tgt_test','agt_test','bilateral_test'])('resolves registered %s routes against the test profile',async kind => {
    rows.communication_routes[0].environment_type=kind
    rows.ediel_route_profiles[0].environment_type=kind
    await check()
  })
  it.each(['test','production',null,''])('rejects non-test route subtype %s',async kind => {
    rows.communication_routes[0].environment_type=kind
    await expect(check()).rejects.toThrow()
  })
  it.each(['production','agt_test'])('rejects conflicting profile subtype %s',async kind => {
    rows.ediel_route_profiles[0].environment_type=kind
    await expect(check()).rejects.toThrow()
  })
  it.each([{ediel_metering_point_id:'another'},{customer_site_id:id(90)},{grid_area_code:'ANN'},
    {grid_owner_ediel_id:'99999'}])('holds a contradictory local metering record %j',async patch=>{
    Object.assign(rows.metering_points[0],patch)
    await expect(check()).rejects.toThrow()
  })
  it('rejects a product outside the actual E73 LIN before intent creation', async () => {
    const current = await ports.structure()
    ports.structure.mockResolvedValue({...current,fields:{productCode:'other'}})
    await expect(assertE73RequestAgreement({...input,stage:'prepare'})).rejects.toThrow()
  })

  describe('AV07 DGI checks assignment, grant and current Z14 before the draft', () => {
    const product = '8716867000030', ref = '23-DGI-E66-T'
    const approved = {point:source.objectId,identityAgency:'9',permissionId:'TEST-74',gridArea:'TES',
      product,reason:'S17',status:'A74',li:'REQ74'}
    const assessment = { status:'authorized', providerCompanyId:companyId, providerActorId:id(15),
      beneficiaryCompanyId:id(70), assignmentId:id(14), assignmentVersion:2, environment, customerId:id(5),
      dsoActorId:id(13), mode:'V', purpose:'metering' }
    function renderWire(variant:'V'|'VH') {
      const mode=variant==='V'?'S17':'S18'
      const app='23-DGI-PRODAT'
      const rendered=renderProdat({
        code:'Z14',variant,mode:'test',actor:{senderEdielId:'54321',receiverEdielId:'12345'},
        route:{applicationReference:app},version:{selectedVersion:'E2SE6A',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A'},
        context:{code:'Z14',bgmReference:'TEST74',transactionReference:'REQ74',senderEdielId:'54321',receiverEdielId:'12345',
          legalSenderId:'54321',legalReceiverId:'12345',customerName:'Synthetic Customer',customerId:'199001011234',
          customerIdCodeListQualifier:'SE2',customerIdAgency:'260',customerCountry:'SE',meterPointId:source.objectId,
          gridAreaId:'TES',reasonForTransaction:mode,permissionStatus:'A74',permissionPurpose:'B72',permissionId:'TEST-74',
          permissionTimestamp:'2026-10-25T00:00:00Z',reportStartDate:binding.periodStart,reportEndDate:binding.periodEnd,
          reportingFrequency:'D',energyProductId:product,observationLength:'15',observationLengthFormat:'806',
          meteringMethod:'Z04',installationDirection:'E17',siteAddress:'Synthetic Street 1',siteCity:'Teststad',
          sitePostalCode:'12345',siteCountry:'SE',siteIdAgency:'9'},
      })
      expect(rendered.issues.filter(x=>x.severity==='error'&&!/_UNDETERMINED$/.test(x.code))).toEqual([])
      const wire=EdifactEnvelopeCodec.encode({sender:'54321',receiver:'12345',applicationReference:app,
        interchangeReference:'SYN74',environment:'test',acknowledgementRequest:true,
        messages:[{messageReference:'1',messageTypeToken:'PRODAT:D:97A:UN:E2SE6A',businessSegments:rendered.segments}]})
      return wire
    }
    const hash=(wire:string)=>createHash('sha256').update(wire).digest('hex')
    const received='2026-10-25T01:00:00Z'
    const report=vi.fn()
    const original={evidenceVersion:'v1',evidenceSha256:'c'.repeat(64),evidenceArchivedAt:received,
      evidenceReviewedAt:received,originCreatedAt:received,sealedAt:received,acceptedObservedAt:received,messageId:id(75),assignmentId:id(14),permissionId:id(73),scopeBasisVersion:1,
      payloadHash:'a'.repeat(64),originIntentId:id(76),acceptedAttemptId:id(77),evidenceId:id(78)}
    const selection={lineIndex:0,objectId:source.objectId,identityAgency:'9',lineItemReference:'REQ74',
      reason:'S17',customer:{id:'199001011234',qualifier:'SE2',agency:'260'}}
    function bindOriginal(wire:string,reason='S17') {
      const digest=hash(wire)
      const birth={version:1,contextOrigin:'database_insert',sourceMessageId:id(74),companyId,environment,
        messageCode:'Z14',payloadHash:digest,sourceReceivedAt:received,capturedAt:received}
      Object.assign(rows.ediel_messages[1],{message_standard:'edifact',raw_payload:wire,message_received_at:received,
        execution_context_snapshot:{receivedProdatContext:birth}})
      report.mockResolvedValue({data:{status:'qualified',companyId,actorUserId,environment,sourceMessageId:id(74),
        sourcePayloadHash:digest,sourceReceivedAt:received,sourceReceivedContext:birth,sourceContextHash:"d".repeat(64),evaluationUtcMs:Date.now(),
        objects:[{scope:{...selection,reason},classification:'private',
          term:{kind:'bounded',endMinute:'202611020000'},purpose:{kind:'present',code:'B72'},original:{...original}}],heldObjects:[]},error:null})
    }
    const rpc = vi.fn()
    const verify = () => assertE73RequestAgreement({ ...input, stage:'draft',
      expected:{ ...expected, applicationReference:ref }, raw })
    beforeEach(() => {
      rpc.mockReset().mockResolvedValue({data:true,error:null})
      report.mockReset()
      Object.assign(db,{rpc:(name:string,args:unknown)=>name==='gridex_ediel_received_z14_reporting_source_basis_v1'
        ? report(args) : rpc(name,args)})
      ports.assignment.mockResolvedValue(assessment)
      ports.identity.mockImplementation(async ({asOf}) => ({
        identity:{ ...identity, roleCodes:['energy_service_company'] },
        evidence:{ evaluatedAt:asOf, completeness:'exact_count' },
      }))
      rows.tenant_bilateral_agreements[0].terms = { ...agreement.terms, senderRole:'DGI' }
      raw = raw.replace(app,ref).replace('NAD+DDQ','NAD+DGI').replace('E88::260','E23::260')
      rows.ediel_route_profiles[0].application_reference = ref
      const basis = { ...own, ...times, beneficiary_company_id:id(70), status:'active', purpose:'metering',
        object_ids:[source.objectId], product_ids:[product], data_start:binding.periodStart, data_end:binding.periodEnd }
      rows.ediel_service_assignments = [{ ...basis, environment, id:id(14), customer_id:id(5), provider_actor_id:id(15),
        dso_actor_id:id(13), scope_basis_version:1, version:2, mode:'V', field_sets:['quantity'] }]
      rows.ediel_data_access_grants = [{ ...basis, id:id(71), assignment_id:id(14), permission_link_id:id(72),
        revoked_at:null, fields:['quantity'] }]
      rows.ediel_assignment_permission_links = [{ ...own, id:id(72), assignment_id:id(14), permission_id:id(73) }]
      rows.metering_permissions = [{ ...subject, id:id(73),source_z13_message_id:id(75),outbound_z13_message_id:id(75), rff_li_reference:'REQ74', status:'active', inbound_z14_message_id:id(74),
        source_z14_message_id:id(74), grid_owner_ediel_id:'54321', product_code:product,
        approved_start_at:binding.periodStart, approved_end_at:binding.periodEnd,
        metadata:{marketPermission:{ objects:[{...approved}], mode:'S17', sourceZ14:id(74), legalActor:'12345', dsoActor:'54321' }} }]
      rows.metering_permission_sites = [{ ...customer, metering_permission_id:id(73), grid_area_code:'TES', facility_id:source.objectId,
        status:'approved', start_at:binding.periodStart, end_at:binding.periodEnd,
        metadata:{ permissionId:'TEST-74',source:'inbound_prodat_z14', edielMessageId:id(74), mode:'S17', product } }]
      rows.tenant_actor_identifiers = [{ ...tenant, ...times, actor_id:id(15), identifier_type:'EdielId', identifier_value:'12345' }]
      rows.ediel_messages.push({ ...tenant, id:id(74), direction:'inbound', message_family:'PRODAT', message_code:'Z14' })
      bindOriginal(renderWire('V'))
      ports.structure.mockRejectedValue(new Error('ESCO cannot use supplier structure'))
    })
    afterEach(() => { Reflect.deleteProperty(db,'rpc') })
    const setObjects = (objects: unknown) => {
      const metadata = rows.metering_permissions[0].metadata as {marketPermission:Row}
      metadata.marketPermission.objects=objects
    }
    function projectedPermission() {
      Object.assign(rows.metering_permissions[0],{grid_owner_id:null,metering_point_id:null,site_id:null,
        customer_site_id:null,approved_start_at:null,approved_end_at:null,product_code:null})
      Object.assign(rows.metering_permission_sites[0],{site_id:null,metering_point_id:null})
    }
    it.each(['V','VH'] as const)('checks a rendered Z14 %s through the SQL object decoder',async variant=>{
      const mode=variant==='V'?'S17':'S18'
      const wire=renderWire(variant)
      bindOriginal(wire,mode)
      const sql=new PGlite()
      try {
        const schema=readFileSync('supabase/schema.sql','utf8')
        await sql.exec('CREATE SCHEMA gridex_received_sources;CREATE SCHEMA gridex_utilts_binding')
        const split=schema.indexOf('CREATE FUNCTION gridex_utilts_binding.wire_tokens_by_split_v1(')
        expect(split).toBeGreaterThan(0)
        await sql.exec(schema.slice(split,schema.indexOf('$$;',split)+3))
        for(const name of ['wire_tokens_bounded_v1','closure_wire_tokens_v2','received_prodat_spacing_v1','permission_partition_wire_v1']){
          const offset=schema.indexOf('CREATE FUNCTION gridex_received_sources.'+name+'(')
          expect(offset).toBeGreaterThan(0)
          const body=schema.slice(offset)
          const delim=body.match(/AS (\$[^$]*\$)/)?.[1]
          if(!delim)throw Error('Missing SQL delimiter')
          const end=body.indexOf(delim+';',body.indexOf(delim)+delim.length)
          expect(end).toBeGreaterThan(0)
          await sql.exec(body.slice(0,end+delim.length+1))
        }
        const {rows:[{proof}]}=await sql.query<{proof:{objects:Row[]}}>(
          'SELECT gridex_received_sources.permission_partition_wire_v1($1) AS proof',[wire])
        expect(proof).toMatchObject({sender:'54321',receiver:'12345',objects:[{...approved,reason:mode}]})
        projectedPermission()
        setObjects(proof.objects)
        ports.assignment.mockResolvedValue({...assessment,mode:variant})
        rows.ediel_service_assignments[0].mode=variant
        const metadata=rows.metering_permissions[0].metadata as {marketPermission:Row}
        metadata.marketPermission.mode=mode
        const siteMetadata=rows.metering_permission_sites[0].metadata as Row
        siteMetadata.mode=mode
        await verify()
        expect(rpc).toHaveBeenCalledOnce()
      } finally {await sql.close()}
    },60000)
    it('holds a short interval DGI on the monthly S profile before preparing',async()=>{
      const wrong='23-DGI-E66-S'
      rows.ediel_route_profiles[0].application_reference=wrong
      await expect(assertE73RequestAgreement({...input,stage:'prepare',expected:{...expected,applicationReference:wrong}})).rejects.toThrow()
    })
    it.each([{term:{kind:'bounded',endMinute:'202611012359'}},{purpose:{kind:'present',code:'B71'}},
      {purpose:{kind:'absent'}},{classification:null}])('holds inconsistent Z13 facts %j',async patch=>{
      Object.assign((await report()).data.objects[0],patch)
      await expect(verify()).rejects.toThrow()
    })
    it('selects independently proven Z14 structure and never reads a supplier baseline',async()=>{
      const result=await verify()
      expect(result).toMatchObject({dgi:{legalSender:'12345',legalNetwork:'54321',resolution:'15',
        fields:{measurementMethod:'Z04',reportingFrequency:'D',productCode:product},
        source:{kind:'z14',sourceMessageId:id(74),assignmentId:id(14),permissionId:id(73),scopeBasisVersion:1}}})
      expect(ports.structure).not.toHaveBeenCalled()
      expect(report).toHaveBeenCalledWith({p_actor_user_id:actorUserId,p_source_message_id:id(74)})
    })
    it.each([{acceptedObservedAt:'2026-10-25T01:00:00.000001Z'},{evidenceSha256:null},{evidenceVersion:''},
      {originCreatedAt:'2026-10-25T00:59:59Z'},{sealedAt:null},{assignmentId:id(91)},{permissionId:id(91)},{scopeBasisVersion:2},{messageId:id(91)}])(
      'rejects other Z13 origin %j',async patch=>{
        const result=await report()
        Object.assign(result.data.objects[0].original,patch)
        await expect(verify()).rejects.toThrow('utilts_e73_agreement_required')
      })
    it.each([{status:'held'},{companyId:id(90)},{environment:'production'},{actorUserId:id(90)},
      {sourcePayloadHash:'b'.repeat(64)},{objects:[]},{heldObjects:[{scope:selection}]}])(
      'holds invalid reporting proof %j',async patch=>{
        Object.assign((await report()).data,patch)
        await expect(verify()).rejects.toThrow('utilts_e73_agreement_required')
      })
    it.each([['354:15:806','354:60:806'],['354:15:806','354:15:803'],['CAV+E17','CAV+E18'],
      ['CAV+E17','CAV+E19'],['CAV+Z04','CAV+Z02'],['CAV+Z04',"CAV+Z04'CCI++Z04'CAV+Z02"],
      ['FR+54321','FR+11111'],['DO+12345','DO+11111'],['Z09:TEST-74','Z09:OTHER'],
      ['LI:REQ74','LI:OTHER'],['Z05:TES','Z05:ALT'],['CAV+A74','CAV+A76']])(
      'holds a conflicting physical Z14 %s to %s',async (from,to)=>{
        const wire=renderWire('V')
        expect(wire).toContain(from)
        bindOriginal(wire.replace(from,to))
        await expect(verify()).rejects.toThrow('utilts_e73_agreement_required')
      })
    it('re-reads source, assignment version and Z14 proof on a sealed E73 retry', async()=>{
      const prepared=await assertE73RequestAgreement({...input,stage:'prepare',expected:{...expected,applicationReference:ref}})
      const source=prepared.dgi!.source
      const metadata={structuralSource:source,measurementMethod:'Z04',resolution:'15',readingFrequency:'D',timeSeriesProduct:product}
      Object.assign(rows.ediel_messages[0],{application_reference:ref,raw_payload:raw,parsed_payload:metadata})
      const { assertSealedE73Agreement }=await import('@/lib/ediel/flows/utiltsSupplierRequest')
      const sending=structuredClone(rows.ediel_messages[0]) as unknown as import('@/lib/ediel/types').EdielMessageRow
      await assertSealedE73Agreement(sending,actorUserId)
      expect(report).toHaveBeenCalledTimes(2)
      metadata.structuralSource={...source,sourceHash:'1'.repeat(64)}
      await expect(assertSealedE73Agreement(sending,actorUserId)).rejects.toThrow()
      metadata.structuralSource=source
      rows.ediel_service_assignments[0].version=3
      ports.assignment.mockResolvedValue({...assessment,assignmentVersion:3})
      await expect(assertSealedE73Agreement(sending,actorUserId)).rejects.toThrow()
    })
    it('rejects source substitution after prepare even when the new grant is valid',async()=>{
      const dgiSource=(await verify()).dgi!.source
      rows.ediel_data_access_grants[0].id=id(95)
      await expect(assertE73RequestAgreement({...input,stage:'draft',raw,dgiSource,
        expected:{...expected,applicationReference:ref}})).rejects.toThrow()
    })
    it.each([['202611010000','202611010001'],['202611020000','202611012359']])(
      'holds when the wire validity bound %s excludes a requested minute',async(from,to)=>{
        const wire=renderWire('V')
        expect(wire).toContain(from)
        bindOriginal(wire.replace(from,to))
        await expect(verify()).rejects.toThrow()
      })
    it('preserves hourly Z02 and a separate daily reporting frequency',async()=>{
      bindOriginal(renderWire('V').replace('CAV+Z04','CAV+Z02').replace('354:15:806','354:60:806'))
      expect((await verify()).dgi).toMatchObject({resolution:'60',fields:{measurementMethod:'Z02',reportingFrequency:'D'}})
    })
    it('requires an explicit local direction for DGI',async()=>{
      rows.customer_sites[0].site_type=null
      await expect(verify()).rejects.toThrow()
    })
    it('holds a physical original changed after the reporting receipt',async()=>{
      rows.ediel_messages[1].raw_payload=renderWire('V').replace('TEST74','TEST75')
      await expect(verify()).rejects.toThrow()
    })
    it('uses the single approved Z14 point without copying local ids across a multi-point permission',async()=>{
      projectedPermission()
      setObjects([{...approved,point:'735999260731000014',permissionId:'OTHER'},approved])
      await verify()
      expect(rpc).toHaveBeenCalledOnce()
      rows.metering_permission_sites[0].metering_point_id=id(99)
      await expect(verify()).rejects.toThrow()
    })
    it.each([{point:'other'},{identityAgency:'89'},{permissionId:'OTHER'},{reason:'S18'},{product:'other'},
      {li:'other'},{status:'A76'},{gridArea:'ANN'},{projectionHeld:true}])('requires the approved physical object %j',async patch=>{
      setObjects([{...approved,...patch}])
      await expect(verify()).rejects.toThrow()
    })
    it.each([null,[],[approved,approved],[{...approved,status:'A76'},approved]].map(objects=>({objects})))(
      'holds missing or ambiguous Z14 objects %#',async ({objects})=>{
        setObjects(objects)
        await expect(verify()).rejects.toThrow()
      })
    it.each([{customer_site_id:id(90)},{permission_id:'OTHER'},{permission_reference:'OTHER'}])(
      'refuses a conflicting permission parent %j',async patch=>{
        Object.assign(rows.metering_permissions[0],patch)
        await expect(verify()).rejects.toThrow()
      })
    it('requires current independent evidence even with a matching E73 agreement', async () => {
      await verify()
      expect(ports.assignment).toHaveBeenCalledWith({ providerCompanyId:companyId, assignmentId:id(14) })
      expect(rpc).toHaveBeenCalledWith('ediel_permission_source_is_current_v1', {
        p_company_id:companyId, p_permission_id:id(73), p_source_z14_message_id:id(74),
      })
      rpc.mockResolvedValue({ data:false, error:null })
      await expect(verify()).rejects.toThrow()
    })
    it.each([
      { status:'held' }, { assignmentId:id(77) }, { assignmentVersion:3 }, { providerCompanyId:id(77) },
      { providerActorId:id(77) }, { dsoActorId:id(77) }, { customerId:id(77) }, { beneficiaryCompanyId:id(77) },
      { environment:'production' }, { mode:'VH' }, { purpose:'other' },
    ])('holds another service assessment %j', async patch => {
      ports.assignment.mockResolvedValue({ ...assessment, ...patch })
      await expect(verify()).rejects.toThrow()
    })
    it.each([
      ['ediel_data_access_grants',{ company_id:id(77) }], ['ediel_data_access_grants',{ revoked_at:scope.now.toISOString() }],
      ['ediel_data_access_grants',{ fields:['quality'] }], ['ediel_data_access_grants',{ object_ids:['other'] }],
      ['ediel_data_access_grants',{ product_ids:['other'] }], ['ediel_data_access_grants',{ valid_to:scope.now.toISOString() }],
      ['ediel_data_access_grants',{ data_end:'2026-11-01T22:59:59.999999Z' }],
      ['ediel_assignment_permission_links',{ assignment_id:id(77) }], ['metering_permissions',{ status:'revoked' }],
      ['metering_permissions',{ site_id:id(77) }], ['metering_permissions',{ grid_owner_id:id(77) }],
      ['metering_permissions',{ metering_point_id:id(77) }], ['metering_permissions',{ customer_id:id(77) }],
      ['metering_permissions',{ source_z14_message_id:id(77) }], ['metering_permission_sites',{ facility_id:'other' }], ['metering_permission_sites',{grid_area_code:'ANN'}],
      ['metering_permission_sites',{ start_at:'2026-10-31T23:00:00.000001Z' }],
      ['metering_permission_sites',{ metadata:{ source:'inbound_prodat_z14', edielMessageId:id(74), mode:'S18', product } }],
      ['tenant_actor_identifiers',{ identifier_value:'77777' }],
    ] as const)('holds altered %s %j', async (table, patch) => {
      Object.assign(rows[table][0],patch)
      await expect(verify()).rejects.toThrow()
    })
    it('holds a Z14 in another environment', async () => {
      rows.ediel_messages[1].environment = 'production'
      await expect(verify()).rejects.toThrow()
    })
    it('ignores historical grants and identifiers outside the current window', async () => {
      for (const table of ['ediel_data_access_grants','tenant_actor_identifiers']) {
        rows[table].push({ ...rows[table][0], id:id(89), valid_to:scope.now.toISOString() })
      }
      await verify()
    })
    it('holds an expired permission for this site', async () => {
      rows.metering_permission_sites[0].permission_end_at = binding.periodStart
      await expect(verify()).rejects.toThrow()
    })
    it.each([{object_ids:['other']},{product_ids:['other']},{fields:['quality']},{data_end:binding.periodStart}])(
      'disregards a grant outside the requested scope %j',async patch=>{
        rows.ediel_data_access_grants.push({...rows.ediel_data_access_grants[0],id:id(78),...patch})
        await verify()
      })
    it('holds two current grants for this assignment', async () => {
      rows.ediel_data_access_grants.push({ ...rows.ediel_data_access_grants[0], id:id(88) })
      await expect(verify()).rejects.toThrow()
    })
  })
  it('refuses production syntax on a test transport', async () => {
    raw = raw.replace("+1'UNH+", "+'UNH+")
    await expect(check()).rejects.toThrow()
  })
})
