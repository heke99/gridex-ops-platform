import { expect, it, vi } from 'vitest'
import { createEdielPortalTestCustomerGraph, buildPortalTestData, type CreateEdielPortalTestCustomerInput } from '@/lib/ediel/portalTestCustomer'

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

type Row = Record<string, unknown>
function portalGraph() {
  const tables: Record<string, Row[]> = {
    companies: [{ id:'company', is_active:true, ediel_production_enabled_at:null, operating_environment:'test', default_environment:'test', ediel_production_enabled:false,
      live_ediel_enabled:false, ediel_production_shadow_mode:false }],
  }
  const writes: string[] = []
  const client = {
    from(table: string) {
      const rows = tables[table] ??= []
      const filters: Array<(r:Row)=>boolean> = []
      let patch: Row | null = null, insert: Row | null = null
      function execute() {
        let data = rows.filter(row => filters.every(filter => filter(row)))
        if (insert) {
          data = [{id:rows.length ? table + rows.length : table, ...insert}]
          rows.push(...data)
          writes.push(table)
        }
        if (patch) for (const row of data) {
          Object.assign(row, patch)
          writes.push(table)
        }
        return {data,error:null}
      }
      const q = {
        eq(key:string, value:unknown) { filters.push(r=>r[key]===value);return q },
        is(key:string, value:unknown) { filters.push(r=>(r[key]??null)===value);return q },
        in(key:string, values:unknown[]) { filters.push(r=>values.includes(r[key]));return q },
        neq(key:string, value:unknown) { filters.push(r=>r[key]!==value);return q },
        select:()=>q,order:()=>q,limit:()=>q,
        insert(row:Row){insert=row;return q},update(row:Row){patch=row;return q},
        maybeSingle() {const {data}=execute();return Promise.resolve({data:data[0]??null,error:data.length>1?new Error('ambiguous'):null})},
        single(){const {data}=execute();return Promise.resolve({data:data[0],error:data.length!==1?new Error('missing'):null})},
        then(resolve:(value:unknown)=>unknown){return Promise.resolve(execute()).then(resolve)},
      }
      return q
    },
  }
  return { tables,writes,run:(overrides:Partial<CreateEdielPortalTestCustomerInput>={})=>createEdielPortalTestCustomerGraph(
    client as unknown as Parameters<typeof createEdielPortalTestCustomerGraph>[0], {...input,powerOfAttorneyStatus:'signed',...overrides}) }
}

it.each([{operating_environment:'production'}, {default_environment:'production'}, {live_ediel_enabled:true},
  {ediel_production_enabled:true}, {ediel_production_shadow_mode:true}, {operating_environment:null}])('prevents portal writes in %j', async patch=>{
  const graph=portalGraph()
  Object.assign(graph.tables.companies[0],patch)
  await expect(graph.run()).rejects.toThrow()
  expect(graph.writes).toEqual([])
})

it('rejects a matching ordinary customer before creating a test route',async()=>{
  const graph=portalGraph()
  graph.tables.customers=[{id:'real',company_id:'company',personal_number:buildPortalTestData(input).customerId,source:'ordinary'}]
  await expect(graph.run()).rejects.toThrow()
  expect(graph.writes).toEqual([])
})

it('keeps the signed evidence and switch ID on a repeated test',async()=>{
  const graph=portalGraph()
  const original=await graph.run()
  const signed=structuredClone(graph.tables.powers_of_attorney)
  const replay=await graph.run()
  expect(replay.switchRequestId).toBe(original.switchRequestId)
  expect(replay.reusedExistingSwitch).toBe(true)
  expect(graph.tables.powers_of_attorney).toEqual(signed)
})

it.each(['revoked','expired','draft','sent'])('never turns a %s grant into a signed one on replay',async status=>{
  const graph=portalGraph()
  await graph.run()
  const grant=graph.tables.powers_of_attorney[0]
  grant.status=status
  const original=structuredClone(grant)
  await expect(graph.run()).rejects.toThrow()
  expect(grant).toEqual(original)
})

it.each(['customer_id','site_id','metering_point_id','power_of_attorney_id','grid_owner_id','automation_origin'])('rejects changed switch %s',async field=>{
  const graph=portalGraph()
  await graph.run()
  const row=graph.tables.supplier_switch_requests[0]
  row[field]='other'
  const original=structuredClone(row)
  await expect(graph.run()).rejects.toThrow()
  expect(row).toEqual(original)
})

it.each([null, 'unrecognized'])('does not infer a signature for %s',async value=>{
  const graph=portalGraph()
  await expect(graph.run({powerOfAttorneyStatus:value as 'signed' | null})).rejects.toThrow()
  expect(graph.writes).toEqual([])
})

it.each([['ediel_route_profiles','environment','production'],['communication_routes','target_system','other'],
  ['grid_owners','ediel_id','11111'],['metering_points','customer_id','other'],['customer_sites','status','active'],
  ['supplier_switch_requests','status','submitted'],['powers_of_attorney','customer_site_id','other']])(
  'never repurposes an existing %s record with a conflicting %s',async(table,key,value)=>{
    const graph=portalGraph()
    await graph.run()
    const row=graph.tables[table][0]
    row[key]=value
    const before=structuredClone(row)
    await expect(graph.run()).rejects.toThrow()
    expect(row).toEqual(before)
  })
it('attributes switch events to the test company',async()=>{
  const graph=portalGraph()
  await graph.run()
  expect(graph.tables.supplier_switch_events[0]).toMatchObject({company_id:'company',switch_request_id:'supplier_switch_requests'})
})

it.each(['valid_until','valid_to','expires_at','revoked_at','metering_point_id','contract_id','customer_contract_id','document_id'])(
  'refuses a changed grant with %s on replay', async field=>{
    const graph=portalGraph()
    await graph.run()
    graph.tables.powers_of_attorney[0][field]='2020-01-01'
    graph.writes.length=0
    await expect(graph.run()).rejects.toThrow()
    expect(graph.writes).not.toContain('supplier_switch_requests')
  })

it.each(['cancelled','cancelled_before_start','failed','rejected'])('requires the old case to be closed (%s) before recording a new grant',async status=>{
  const graph=portalGraph()
  await graph.run()
  graph.tables.powers_of_attorney[0].status='revoked'
  await expect(graph.run({powerOfAttorneyReference:'next'})).rejects.toThrow()
  expect(graph.tables.powers_of_attorney).toHaveLength(1)
  graph.tables.supplier_switch_requests[0].status=status
  await expect(graph.run({powerOfAttorneyReference:'next'})).resolves.toMatchObject({reusedExistingSwitch:false})
  expect(graph.tables.powers_of_attorney).toHaveLength(2)
})

it.each(['sender_sub_address','receiver_sub_address','default_test_flag','default_message_version','application_reference'])(
  'requires the expected TGT profile field %s',async field=>{
    const graph=portalGraph()
    await graph.run()
    graph.tables.ediel_route_profiles[0][field]='other'
    await expect(graph.run()).rejects.toThrow()
  })

it('does not create another grant for a completed switch on the same day',async()=>{
  const graph=portalGraph()
  await graph.run()
  graph.tables.supplier_switch_requests[0].status='completed'
  await expect(graph.run({powerOfAttorneyReference:'next'})).rejects.toThrow()
  expect(graph.tables.powers_of_attorney).toHaveLength(1)
})

it.each(['supplier','esco'] as const)('preserves the %s TGT route on a conflicting role',async roleCode=>{
  const graph=portalGraph()
  await graph.run({roleCode})
  const original=structuredClone(graph.tables.ediel_route_profiles)
  graph.writes.length=0
  await expect(graph.run({roleCode:roleCode==='supplier'?'esco':'supplier'})).rejects.toThrow(/kommunikationsprofil/)
  expect(graph.tables.ediel_route_profiles).toEqual(original)
  expect(graph.writes).toEqual([])
})

it.each([{is_active:false},{smtp_host:'unexpected.invalid'},{smtp_port:2525}])('holds a disabled or redirected TGT profile %j',async patch=>{
  const graph=portalGraph()
  await graph.run()
  Object.assign(graph.tables.ediel_route_profiles[0],patch)
  await expect(graph.run()).rejects.toThrow(/kommunikationsprofil/)
})
