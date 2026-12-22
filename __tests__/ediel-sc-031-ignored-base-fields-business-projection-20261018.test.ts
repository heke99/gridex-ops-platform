// masterplan: SC-031
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { approveEdielInboundCase, createOrUpdateInboundProdatCase, parseInboundProdatBusinessData, type EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import type { EdielMessageRow } from '@/lib/ediel/types'
import type { CanonicalOnboardingCommand } from '@/lib/customers/canonicalOnboarding'
import { alphabets, characteristic, type Parts } from '@/__tests__/fixtures/prodat-register'
import { head, own, source } from '@/__tests__/fixtures/prodat-identity'
import { structuralOwnerSource } from '@/__tests__/helpers/structuralOwnerFixtures'
import { canonicalProdat26AFieldRules } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { resolveProdatSourceSubtypeRequirement } from '@/lib/ediel/prodat/prodatSubtypeRequirement'
import { msg as permissionMessage, object as permissionObject } from '@/__tests__/fixtures/prodat-prior-flow'

// These tests call the full production parser, staging and approval consumers.
// Only SDK persistence, event and canonical graph IO
// are declared finite ports. No native DB, actual customer mutation or ACK send
// is claimed. Successful declared graph receipts let the real callers continue.
type Row = Record<string, unknown>
type Query = { table: string; operation: 'select' | 'insert' | 'update'; filters: [string, unknown][]; payload?: Row }
const COMPANY = '00000000-0000-4000-8000-000000000002'
const ACTOR = '00000000-0000-4000-8000-000000000003'
const CASE = '00000000-0000-4000-8000-000000000004'
const FOREIGN = '00000000-0000-4000-8000-000000000005'
const CUSTOMER = '00000000-0000-4000-8000-000000000006'
const PORT_RESULT = { ok: true, code: 'customer_onboarding_committed' as const, operation_id: 'declared-op', correlation_id: 'declared-correlation', customer_id: CUSTOMER, site_id: 'declared-site', metering_point_id: 'declared-point', application_id: 'declared-application' }
const ports = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), read: vi.fn(), event: vi.fn(), link: vi.fn(), graph: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: ports.from, rpc: ports.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: ports.read, createEdielMessageEvent: ports.event, linkEdielMessage: ports.link }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(), onboardCustomerGraph: ports.graph }))

const SELECTED: Record<string, Row> = {
  customer_sites: { id: '00000000-0000-4000-8000-000000000008', company_id: COMPANY, customer_id: CUSTOMER, site_type: 'consumption' },
  metering_points: { id: '00000000-0000-4000-8000-000000000009', company_id: COMPANY, customer_id: CUSTOMER, site_id: '00000000-0000-4000-8000-000000000008', measurement_type: 'consumption' },
}
let message: EdielMessageRow
let stored: EdielInboundCaseRow | null
let queries: Query[]
let commands: CanonicalOnboardingCommand[]
let events: Row[]
let clock: number

function execute(q: Query) {
  const matches = (row: Row) => q.filters.every(([key, value]) => key === 'or' || (key.startsWith('is:') ? row[key.slice(3)] === value : value !== null && row[key] === value))
  if (q.table === 'ediel_inbound_cases') {
    if (q.operation === 'insert') {
      stored = { id: CASE, review_decision: null, reviewed_by: null, reviewed_at: null, applied_at: null, failure_reason: null, created_at: '0', updated_at: String(++clock), ...q.payload } as EdielInboundCaseRow
    } else if (stored && matches(stored as unknown as Row) && q.operation === 'update') {
      stored = { ...stored, ...structuredClone(q.payload), updated_at: String(++clock) } as EdielInboundCaseRow
    }
    return { data: stored && matches(stored as unknown as Row) ? structuredClone(stored) : null, error: null }
  }
  if (q.table === 'ediel_messages') return { data: matches(message as unknown as Row) ? structuredClone(message) : null, error: null }
  if (q.table === 'customers') {
    // A same-ID customer in another tenant is a trap for missing company scope.
    const rows = [{ id: CUSTOMER, company_id: COMPANY, org_number: '0000000000', personal_number: '000000000000' }, { id: FOREIGN, company_id: FOREIGN, org_number: '0000000000', personal_number: '000000000000' }]
    return { data: rows.find(matches) ?? null, error: null }
  }
  // NY.61/PM.14: these messages carry no applicable field 242, so the handler selects a registered point.
  const selected = SELECTED[q.table]
  if (selected && q.filters.some(([key, value]) => key === 'id' && value === selected.id)) return { data: matches(selected) ? selected : null, error: null }
  if (['metering_points', 'customer_sites', 'grid_owners', 'platform_grid_areas', 'audit_logs'].includes(q.table)) return { data: null, error: null }
  throw Error(`UNEXPECTED_DECLARED_TABLE:${q.table}`)
}
function install(row: EdielMessageRow) {
  message = structuredClone(row); stored = null; queries = []; commands = []; events = []; clock = 0
}
beforeEach(() => {
  vi.clearAllMocks()
  install(z01())
  ports.from.mockImplementation((table: string) => {
    const q: Query = { table, operation: 'select', filters: [] }; queries.push(q)
    const chain = {
      select: () => chain, eq: (k: string, v: unknown) => { q.filters.push([k, v]); return chain },
      is: (k: string, v: unknown) => { q.filters.push([`is:${k}`, v]); return chain },
      or: (v: string) => { q.filters.push(['or', v]); return chain }, limit: () => chain,
      insert: (payload: Row) => { q.operation = 'insert'; q.payload = structuredClone(payload); return chain },
      update: (payload: Row) => { q.operation = 'update'; q.payload = structuredClone(payload); return chain },
      maybeSingle: async () => execute(q), single: async () => execute(q),
      then: (resolve: (r: ReturnType<typeof execute>) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(execute(q)).then(resolve, reject),
    }
    return chain
  })
  ports.read.mockImplementation(async (id: string) => id === message.id ? structuredClone(message) : null)
  ports.event.mockImplementation(async (event: Row) => { events.push(structuredClone(event)); return {} })
  ports.link.mockResolvedValue(undefined)
  ports.graph.mockImplementation(async (command: CanonicalOnboardingCommand, context: { companyId: string }) => {
    if (command.company_id !== COMPANY || command.actor_user_id !== ACTOR || context.companyId !== COMPANY) throw Error('DECLARED_GRAPH_TENANT_ACTOR_MISMATCH')
    commands.push(structuredClone(command)); return { ...PORT_RESULT, operation_id: `declared-op-${commands.length}` }
  })
  ports.rpc.mockImplementation(async (name: string,args: Row) => {
    if(name==='ediel_inbound_graph_snapshot_basis_v1'){
      if(args.p_company_id!==COMPANY)throw Error('DECLARED_BASIS_TENANT_MISMATCH')
      const row=args.p_customer_id===CUSTOMER?{id:CUSTOMER,company_id:COMPANY,org_number:'0000000000',personal_number:'000000000000'}:null
      return {data:{customer:row?JSON.stringify(row):null,site:null,metering_point:null},error:null}
    }
    throw Error(`UNEXPECTED_DECLARED_RPC:${name}`)
  })
})
const stage = () => createOrUpdateInboundProdatCase({ actorUserId: ACTOR, message })
const approveSingle = () => approveEdielInboundCase({ actorUserId: ACTOR, companyId: COMPANY, caseId: CASE, mode: 'create_new_customer' })
const approveSelected = () => approveEdielInboundCase({ actorUserId: ACTOR, companyId: COMPANY, caseId: CASE, mode: 'update_existing_customer', selectedCustomerId: CUSTOMER, selectedSiteId: String(SELECTED.customer_sites.id), selectedMeteringPointId: String(SELECTED.metering_points.id) })


import { guideOrderedFixtureBody, guideOrderedFixtureRaw } from '@/__tests__/helpers/prodatGuideOrderedFixture'
const baseFields: [string, Parts[]][] = [
 ['213', [['QTY', ['31', '777', 'KWH']]]],
 ['224', [['RFF', ['MG', 'IGNORED']]]],
 ['214', characteristic('Z02', '7', 3)],
 ['218', characteristic('Z05', '7', 3)],
 ['217', characteristic('Z04', 'Z02')],
 ['222', characteristic('Z12', 'D', 3)],
 ['242', characteristic('Z14', 'L641Q', 3)],
 ['254', characteristic('Z15', 'A')],
 ['216', [['DTM', ['157', '202610010000', '203']]]],
 ['508', [['DTM', ['354', '15', '806']]]],
 ['259', characteristic('Z16', '4', 3)],
 ['262', [['NAD', 'Z02', ['54321','160','SVK'], '', '', '', '', '', '', 'SE']]],
]
function z01(extra: Parts[] = [], alphabet: readonly string[] = alphabets[0]): EdielMessageRow {
 return { ...source(guideOrderedFixtureRaw([...head(), ...own('1', '735123456789012345', 'CASE-A'), ...extra], 'Z01', alphabet), 'Z01'), company_id: COMPANY }
}
function businessProjection(row: EdielMessageRow) {
 const p = parseInboundProdatBusinessData(row)
 const meter = { ...p.meteringPoint }; delete meter.registers
 return { customer:p.customer, site:p.site, meteringPoint:meter, contract:p.contract, production:p.production, caseType:p.caseType }
}
describe('SC031 actual canonical base-X fields stay out of incoming business data', () => {
 for (const [field, extra] of baseFields) it(`Z01 field${field} is accepted and ignored by the real decision and by the business consumer`, () => {
  const row = z01(extra), before = structuredClone(row)
  const rule = canonicalProdat26AFieldRules('Z01').find(r => r.fieldNumber === field)
  expect(rule?.requirement).toBe('forbidden')
  const decision = resolveCanonicalRuntimeDecision(row)
  expect([decision.syntaxDecision, decision.applicationDecision], JSON.stringify(decision.issues)).toEqual(['accepted','accepted'])
  expect(decision.prodatIgnoredFields).toContainEqual(expect.objectContaining({fieldNumber:field,sourceRule:'PRODAT26A:P119'}))
  expect(decision.responsePlan.some(p => p.family === 'APERAK' && p.outcome === 'negative')).toBe(false)
  expect(businessProjection(row)).toEqual(businessProjection(z01()))
  expect(row).toEqual(before)
 })
 for (const alphabet of alphabets) it(`real staging and approval do not put ignored annual213 or reading222 in business commands (${alphabet.join('')})`, async () => {
  install(z01([], alphabet)); await stage(); await approveSelected()
  const baseline = { site:commands[0].site?.annual_consumption_kwh, frequency:commands[0].metering_point?.reading_frequency }
  const extras = [...baseFields[0][1], ...baseFields[5][1]]
  install(z01(extras, alphabet)); const wire = message.raw_payload; await stage(); await approveSelected()
  expect(stored?.parsed_site.annualEnergyKwh).toBeNull()
  expect(stored?.parsed_metering_point.readingFrequency).toBeNull()
  expect({ site:commands[0].site?.annual_consumption_kwh, frequency:commands[0].metering_point?.reading_frequency }).toEqual(baseline)
  expect(message.raw_payload).toBe(wire)
  expect(JSON.stringify(stored?.proposed_action.objects)).toContain('777')
 })
 it('holds an explicit predecessor pending cache instead of applying ignored annual213 and reading222', async () => {
  install(z01([...baseFields[0][1], ...baseFields[5][1]])); await stage()
  const raw = message.raw_payload
  // Explicitly model a pending row written by the predecessor projector.
  // Its unchanged own source is current; these cached business values are old.
  stored!.parsed_site.annualEnergyKwh = 777
  stored!.parsed_metering_point.readingFrequency = 'D'
  const pending = structuredClone(stored)
  await expect(approveSingle()).rejects.toThrow('PRODAT_INBOUND_CASE_PROJECTION_OBSOLETE')
  expect(commands).toEqual([])
  expect(stored).toEqual(pending)
  expect(message.raw_payload).toBe(raw)
 })
 it('refuses a source in another company before using it to qualify the pending projection', async () => {
  install(z01([...baseFields[0][1], ...baseFields[5][1]])); await stage()
  message = {...message, company_id:FOREIGN}
  const pending = structuredClone(stored)
  await expect(approveSingle()).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  expect(commands).toEqual([])
  expect(stored).toEqual(pending)
 })
 it('refuses a different physical source id before qualifying the cached projection', async () => {
  install(z01()); await stage(); const pending = structuredClone(stored)
  ports.read.mockResolvedValueOnce({...message,id:FOREIGN})
  await expect(approveSingle()).rejects.toThrow('TENANT_CONTEXT_MISMATCH')
  expect(commands).toEqual([]); expect(stored).toEqual(pending)
 })
 it('keeps an optional annual manual choice in an incoming Z03 pending row', async () => {
  const base = structuralOwnerSource('Z04')
  const wire = base.raw_payload!.replace('BGM+Z04','BGM+Z03').replace('NAD+UD', "RFF+ANJ:AGREEMENT'NAD+UD").replace(/UNT\+(\d+)\+/, (_all,count:string)=>`UNT+${Number(count)+1}+`)
  install({...base,company_id:COMPANY,message_code:'Z03',raw_payload:wire})
  expect(canonicalProdat26AFieldRules('Z03').find(r=>r.fieldNumber==='213')?.requirement).toBe('optional')
  const decision = resolveCanonicalRuntimeDecision(message)
  expect([decision.syntaxDecision,decision.applicationDecision],JSON.stringify(decision.issues)).toEqual(['accepted','accepted'])
  await stage(); stored!.parsed_site.annualEnergyKwh = 654
  await approveSelected()
  expect(commands[0].site?.annual_consumption_kwh).toBe(654)
 })
 it('retains an explicitly no-wire legacy pending projection during approval', async () => {
  install({...source('', 'Z01'),company_id:COMPANY,raw_payload:null,
    parsed_payload:{meterPointId:'735123456789012345',annualEnergy:'456',readingFrequency:'D',customerName:'Legacy customer'}})
  await stage(); await approveSelected()
  expect(commands[0]).toMatchObject({site:{annual_consumption_kwh:456},metering_point:{reading_frequency:'daily'}})
 })
 it('keeps applicable manual values and explicit selections, mode and review note during single approval', async () => {
  install({...structuralOwnerSource('Z04'), company_id:COMPANY}); await stage()
  // Both fields are R for this actual Z04. These manual review choices must
  // survive even though they differ from the unchanged original values.
  stored!.parsed_site.annualEnergyKwh = 321
  stored!.parsed_metering_point.readingFrequency = 'M'
  stored!.parsed_customer.fullName = 'Reviewed customer'
  stored!.parsed_metering_point.meterConstant = 99
  expect(canonicalProdat26AFieldRules('Z04').find(r=>r.fieldNumber==='214')?.requirement).toBe('dependent')
  await approveEdielInboundCase({actorUserId:ACTOR, companyId:COMPANY, caseId:CASE,
    mode:'update_existing_customer', selectedCustomerId:CUSTOMER, selectedSiteId:'selected-site', selectedMeteringPointId:'selected-point', note:'Reviewed note'})
  expect(commands).toHaveLength(1)
  expect(commands[0]).toMatchObject({existing_customer_id:CUSTOMER, existing_site_id:'selected-site', existing_metering_point_id:'selected-point', update_existing:true,
    site:{annual_consumption_kwh:321}, metering_point:{reading_frequency:'monthly'}, customer:{full_name:'Reviewed customer'}})
  expect(stored!.review_decision).toMatchObject({mode:'update_existing_customer',note:'Reviewed note'})
  expect(stored!.parsed_metering_point.meterConstant).toBe(99)
 })
 it('supplier-received Z04L keeps a canonical unused216 out of its actual staging projection', async () => {
  // This is the same consumer invoked after the Z04/Z05 supply source owner
  // in inboundProcessing; finite IO supplies no native/legal/market authority.
  const baseline = {...structuralOwnerSource('Z04'), company_id:COMPANY}
  const extra = {...baseline, raw_payload:baseline.raw_payload!.replace(/(LIN[^']*')/, '$1DTM+157:202610010000:203\u0027').replace(/UNT\+(\d+)\+/, (_all, count:string)=>`UNT+${Number(count)+1}+`)}
  expect(canonicalProdat26AFieldRules('Z04').find(r=>r.fieldNumber==='216')?.requirement).toBe('forbidden')
  for(const row of [baseline, extra]) {
   const decision = resolveCanonicalRuntimeDecision(row)
   expect([decision.syntaxDecision,decision.applicationDecision],JSON.stringify(decision.issues)).toEqual(['accepted','accepted'])
  }
  expect(resolveCanonicalRuntimeDecision(extra).prodatIgnoredFields).toContainEqual(expect.objectContaining({fieldNumber:'216'}))
  install(baseline); await stage(); await approveSingle()
  // Field216 has no direct graph-command mapping; this assertion proves
  // staging isolation, while unchanged command data is only a control.
  const before = {site:structuredClone(stored!.parsed_site),command:structuredClone(commands[0].site)}
  install(extra); await stage(); await approveSingle()
  expect(stored!.parsed_site).toEqual(before.site)
  expect(commands[0].site).toEqual(before.command)
  expect(message.raw_payload).toBe(extra.raw_payload)
 })
 it('retains optional and dependent values instead of treating them as base X', () => {
  const row = z01([...baseFields[0][1], ...baseFields[2][1]])
  const optional = {...row, raw_payload:row.raw_payload!.replace('BGM+Z01', 'BGM+Z03'), message_code:'Z03'}
  expect(canonicalProdat26AFieldRules('Z03').find(r=>r.fieldNumber==='213')?.requirement).toBe('optional')
  expect(parseInboundProdatBusinessData(optional).site.annualEnergyKwh).toBe(777)
  const dependent = {...row, raw_payload:row.raw_payload!.replace('BGM+Z01', 'BGM+Z04'), message_code:'Z04'}
  expect(canonicalProdat26AFieldRules('Z04').find(r=>r.fieldNumber==='214')?.requirement).toBe('dependent')
  expect(parseInboundProdatBusinessData(dependent).meteringPoint.meterConstant).toBe(7)
 })
 it('retains outbound and no-wire legacy values while cached metadata cannot override the physical incoming type', () => {
  const row = z01(baseFields[0][1])
  expect(parseInboundProdatBusinessData({...row,direction:'outbound'}).site.annualEnergyKwh).toBe(777)
  expect(parseInboundProdatBusinessData({...row,raw_payload:null,parsed_payload:{annualEnergy:'456'}}).site.annualEnergyKwh).toBe(456)
  expect(parseInboundProdatBusinessData({...row,message_code:'Z04',parsed_payload:{annualEnergy:'123'}}).site.annualEnergyKwh).toBeNull()
 })
 it('outbound canonical rejection remains independent from incoming tolerance', () => {
  const d = resolveCanonicalRuntimeDecision({ ...z01(baseFields[0][1]), direction:'outbound' })
  expect(d.syntaxDecision).toBe('accepted'); expect(d.applicationDecision).toBe('rejected')
 })
})

const subtypeFields: [string, Parts[]][] = [
 ['217', characteristic('Z04', 'Z02')],
 ['222', characteristic('Z12', 'D', 3)],
 ['508', [['DTM', ['354', '15', '806']]]],
 ['260', [['RFF', ['Z05', 'TES']]]],
]
function z14n(extra: Parts[] = [], alphabet: readonly string[] = alphabets[0]): EdielMessageRow {
 return {...permissionMessage('Z14', 'Z96', 'SC031-N', guideOrderedFixtureBody([...permissionObject('Z14', 'Z96', 'SC031-N'), ...extra]), alphabet), company_id:COMPANY}
}
function stagedBusinessProjection() {
 const meter = {...stored!.parsed_metering_point}; delete meter.registers
 return {customer:stored!.parsed_customer,site:stored!.parsed_site,meteringPoint:meter,contract:stored!.parsed_contract,production:stored!.parsed_production}
}
function z09Object(seq:string,id:string,reason:string):Parts[] {
 return [['LIN',seq,'',[id,'','','9']],['DTM',['157','202610010000','203']],
  ...characteristic('Z13',reason),...characteristic('Z04','Z02'),['RFF',['LI',`SC031-${seq}`]]]
}
describe('SC031 source-qualified false D stays out of incoming business data', () => {
 for (const alphabet of alphabets) for (const [field, extra] of subtypeFields) it(`Z14N ignored${field} preserves business projection (${alphabet.join('')})`, () => {
  const baseline = z14n([],alphabet), row = z14n(extra,alphabet), original = structuredClone(row)
  expect(canonicalProdat26AFieldRules('Z14').find(rule=>rule.fieldNumber===field)?.requirement).toBe('dependent')
  expect(resolveProdatSourceSubtypeRequirement({messageCode:'Z14',subtype:'N',fieldNumber:field})).toBe('forbidden')
  for (const candidate of [baseline,row]) {
   const decision = resolveCanonicalRuntimeDecision(candidate)
   expect([decision.syntaxDecision,decision.applicationDecision],JSON.stringify(decision.issues)).toEqual(['accepted','accepted'])
   expect(decision.policy?.subtype).toBe('N')
   expect(decision.responsePlan.some(plan=>plan.family==='APERAK'&&plan.outcome==='negative')).toBe(false)
  }
  expect(resolveCanonicalRuntimeDecision(row).prodatIgnoredFields).toContainEqual(expect.objectContaining({fieldNumber:field,sourceRule:'PRODAT26A:P119'}))
  expect(businessProjection(row)).toEqual(businessProjection(baseline))
  expect(row).toEqual(original)
 })
 for (const alphabet of alphabets) it(`persists all five N projections without subtype-excluded business values (${alphabet.join('')})`, async () => {
  install(z14n([],alphabet)); await stage(); const baseline = stagedBusinessProjection()
  install(z14n(subtypeFields.flatMap(([,extra])=>extra),alphabet)); const original = structuredClone(message)
  await stage()
  expect(stagedBusinessProjection()).toEqual(baseline)
  expect(stored!.parsed_metering_point).toMatchObject({meteringMethod:null,readingFrequency:null,observationLength:null,observationLengthFormat:null})
  expect(stored!.parsed_site.gridAreaCode).toBeNull(); expect(stored!.parsed_contract.gridAreaCode).toBeNull()
  expect(commands).toEqual([]); expect(message).toEqual(original)
  // Direct staging is a component boundary, not public N graph authorization.
 })
 const staleSlots = [
  ['217','parsed_metering_point','meteringMethod','Z02'],
  ['222','parsed_metering_point','readingFrequency','D'],
  ['508','parsed_metering_point','observationLength','15'],
  ['508','parsed_metering_point','observationLengthFormat','806'],
  ['260','parsed_site','gridAreaCode','TES'],
  ['260','parsed_contract','gridAreaCode','TES'],
 ] as const
 for (const [field, section, key, value] of staleSlots) it(`holds the explicit predecessor N ${section}.${key} cache before graph IO and on replay`, async () => {
  install(z14n(subtypeFields.find(([number])=>number===field)![1])); await stage()
  stored![section][key] = value
  const pending = structuredClone(stored), original = structuredClone(message)
  for (let attempt=0;attempt<2;attempt++) {
   await expect(approveSingle()).rejects.toThrow(`PRODAT_INBOUND_CASE_PROJECTION_OBSOLETE:${field}`)
   expect(stored).toEqual(pending); expect(message).toEqual(original); expect(commands).toEqual([])
  }
 })
 for (const [subtype,reason,field,section,key,value] of [
  ['D','Z70','216','parsed_site','validityStartDate','202610010000'],
  ['B','Z27','217','parsed_metering_point','meteringMethod','Z02'],
  ['D','Z70','217','parsed_metering_point','meteringMethod','Z02'],
  ['E','E34','217','parsed_metering_point','meteringMethod','Z02'],
 ] as const) it(`holds an obsolete Z09${subtype} field${field} pending slot without graph IO`, async () => {
  install({...source(guideOrderedFixtureRaw([...head(),...z09Object('1','735123456789012345',reason)],'Z09'),'Z09'),company_id:COMPANY})
  await stage(); stored![section][key] = value
  const pending = structuredClone(stored), original = structuredClone(message)
  await expect(approveSingle()).rejects.toThrow(`PRODAT_INBOUND_CASE_PROJECTION_OBSOLETE:${field}`)
  expect(stored).toEqual(pending); expect(message).toEqual(original); expect(commands).toEqual([])
 })
 it('derives subtype from the physical own source despite forged cached code, reason and field values', () => {
  const row = {...z14n(subtypeFields.flatMap(([,extra])=>extra)),message_code:'Z04',parsed_payload:{reasonForTransaction:'S17',subtype:'VH',meteringMethod:'Z04',readingFrequency:'M',observationLength:'60',gridAreaCode:'FORGED'}}
  expect(businessProjection(row)).toEqual(businessProjection(z14n()))
 })
 it('keeps outgoing and no-wire legacy projections and the strict outgoing N decision', () => {
  const row = z14n(subtypeFields.flatMap(([,extra])=>extra)), outgoing = {...row,direction:'outbound' as const}
  expect(parseInboundProdatBusinessData(outgoing)).toMatchObject({site:{gridAreaCode:'TES'},contract:{gridAreaCode:'TES'},meteringPoint:{meteringMethod:'Z02',readingFrequency:'D',observationLength:'15',observationLengthFormat:'806'}})
  expect(resolveCanonicalRuntimeDecision(outgoing).applicationDecision).toBe('rejected')
  expect(parseInboundProdatBusinessData({...row,raw_payload:null,parsed_payload:{meteringMethod:'Z02',readingFrequency:'D',observationLength:'15',observationLengthFormat:'806',gridAreaCode:'LEGACY'}})).toMatchObject({site:{gridAreaCode:'LEGACY'},contract:{gridAreaCode:'LEGACY'},meteringPoint:{meteringMethod:'Z02',readingFrequency:'D',observationLength:'15',observationLengthFormat:'806'}})
 })
 it.each(['S17','S18'])('retains actual required Z14 positive-subtype values (%s)', reason => {
  const row = {...permissionMessage('Z14',reason,'SC031-POSITIVE',guideOrderedFixtureBody(permissionObject('Z14',reason,'SC031-POSITIVE'))),company_id:COMPANY}
  expect(parseInboundProdatBusinessData(row)).toMatchObject({site:{gridAreaCode:'NET'},contract:{gridAreaCode:'NET'},meteringPoint:{meteringMethod:'Z04',readingFrequency:'D',observationLength:'15',observationLengthFormat:'806'}})
 })
 it('does not infer a forbidden D from an unknown physical subtype', () => {
  const row = z14n(subtypeFields.flatMap(([,extra])=>extra))
  row.raw_payload = row.raw_payload!.replace('Z96','INVALID')
  expect(parseInboundProdatBusinessData(row)).toMatchObject({site:{gridAreaCode:'TES'},contract:{gridAreaCode:'TES'},meteringPoint:{meteringMethod:'Z02',readingFrequency:'D',observationLength:'15',observationLengthFormat:'806'}})
 })
 it('uses the selected object for Z09D216 and Z09B/D/E217 without borrowing a sibling subtype', () => {
  // Bounded parser controls for the other consumed source-resolved false-D
  // cells; no whole-message canonical or public Z09 application is claimed.
  for (const [subtype,reason,expectedDate,expectedMethod] of [['D','Z70',null,null],['B','Z27','202610010000',null],['E','E34','202610010000',null],['F','E64','202610010000','Z02'],['G','E32','202610010000','Z02']] as const) {
   const row = {...source(guideOrderedFixtureRaw([...head(),...z09Object('1','735123456789012345','E64'),...z09Object('2','735123456789012352',reason)],'Z09'),'Z09'),company_id:COMPANY}
   const selected = parseInboundProdatBusinessData(row,{meteringPointId:'735123456789012352',identityAgency:'9'})
   expect(selected.site.validityStartDate,subtype).toBe(expectedDate)
   expect(selected.meteringPoint.meteringMethod,subtype).toBe(expectedMethod)
   expect(parseInboundProdatBusinessData(row,{meteringPointId:'735123456789012345',identityAgency:'9'})).toMatchObject({site:{validityStartDate:'202610010000'},meteringPoint:{meteringMethod:'Z02'}})
  }
 })
})
