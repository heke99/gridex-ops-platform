// Isolated integration test. Actual in-memory SQL migrations, TS daily worker,
// monthly validation and autopilot. RPC, clock, authority, mail and DTO ports finite.
import { vi } from 'vitest'
import { reviewMetering, type MeteringEvent } from '@/lib/ediel/operations/meteringDeadlines'
import { runDailyMeteringControl } from '@/lib/metering/dailyMeteringControl'
import { runMeteringMarketDataAutopilot } from '@/lib/metering/monthlyAutopilot'
const mock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), task: vi.fn(), request: vi.fn(), prepare: vi.fn(), structure:vi.fn(), openCase:vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => false) }))
vi.mock('@/lib/metering/mailRequest/store', async original => ({ ...await original<object>(), hasOpenMeteringCase: mock.openCase }))
vi.mock('@/lib/metering/requestSettings', () => ({ automaticMeteringRequestsEnabled: async () => true, meteringRequestEnvironment: async () => 'test' }))
vi.mock('@/lib/ediel/utilts/e73LocationReview', async original => ({ ...await original<object>(), staffE73Document: async () => 'document' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mock.rpc, from: mock.from } }))
vi.mock('@/lib/analytics/alerts', () => ({ createDashboardAlert: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createGridOwnerDataRequest: mock.request }))
vi.mock('@/lib/ediel/flows/shared', () => ({ resolveOutboundRuntimeEnvironment: async () => 'test' }))
vi.mock('@/lib/cis/edielAutomation', () => ({ ensureAndPrepareUtiltsFromDataRequest: mock.prepare }))
vi.mock('@/lib/customers/dataTasks', () => ({ createCustomerDataTask: mock.task }))
vi.mock('@/lib/ediel/sources/qualifiedCustomerStructure', () => ({ readQualifiedCustomerStructure: mock.structure }))
vi.mock('@/lib/metering/contractMeteringResolution', async original => ({
  ...await original<object>(),
  loadMeteringResolutionRequirements: async () => new Map([[POINT_A,{contractResolution:'month',requestResolution:'month'}]]),
}))
const scope = { company:'A',principal:'21660',counterpart:'91100',object:'point',series:'own',environment:'test',role:'DDQ' } as const
const review = (event:MeteringEvent) => reviewMetering(scope, { scope, source:'synthetic', applicable:true, event })
// Fixture copied from metering-daily-control-series-watch.test.ts.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
const root = path.resolve(import.meta.dirname, '..')
const read = (file: string) => fs.readFileSync(path.join(root, 'supabase/migrations', file), 'utf8')

const id = (n: number) => `c0a70000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER_A = id(11), CUSTOMER_B = id(12), POINT_A = id(31), POINT_A2 = id(32), POINT_B = id(33)

const fixture = `
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.gridex_can_write_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
CREATE TABLE public.companies (id uuid PRIMARY KEY);
CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid);
CREATE TABLE public.customer_sites (id uuid PRIMARY KEY, company_id uuid, customer_id uuid);
CREATE TABLE public.metering_points (id uuid PRIMARY KEY, product_direction text, measurement_type text NOT NULL DEFAULT 'consumption', company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid, updated_at timestamptz);
CREATE UNIQUE INDEX metering_points_company_id_id_uidx ON public.metering_points (company_id, id);
CREATE TABLE public.powers_of_attorney (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid, metering_point_id uuid, status text, revoked_at timestamptz);
CREATE TABLE public.authorization_scopes (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, status text, revoked_at timestamptz, metadata jsonb, updated_at timestamptz);
CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY, company_id uuid, customer_id uuid, metering_point_id uuid,
  status text, energy_direction text, actual_start_date date, actual_start_at date, confirmed_start_date date, confirmed_start_at date,
  grid_owner_confirmed_start_at date, ediel_confirmed_start_at date, ends_at date);
CREATE TABLE public.customer_supply_periods (contract_id uuid, customer_contract_id uuid, id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL,
  metering_point_id uuid NOT NULL, start_date date NOT NULL, end_date date, actual_start_date date, actual_end_date date,
  market_start_at timestamptz, market_end_at timestamptz, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid,
  metering_point_id uuid NOT NULL, period_start timestamptz NOT NULL, period_end timestamptz NOT NULL, quantity_kwh numeric NOT NULL DEFAULT 1, direction text NOT NULL DEFAULT 'consumption',
  status text NOT NULL DEFAULT 'stored', revision_status text NOT NULL DEFAULT 'current', billing_status text NOT NULL DEFAULT 'pending_match',
  billing_gate_status text NOT NULL DEFAULT 'pending_match', billing_gate_reasons jsonb NOT NULL DEFAULT '[]', supply_period_id uuid,
  source_type text NOT NULL DEFAULT 'import', quality_status text DEFAULT 'measured', source_message_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.ediel_messages (id uuid PRIMARY KEY, company_id uuid, message_received_at timestamptz);
CREATE TABLE public.meter_reading_series (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, metering_point_id uuid, period_start timestamptz, period_end timestamptz);
CREATE TABLE public.metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, metering_point_id uuid,
  permission_id uuid, period_start timestamptz, period_end timestamptz, status text, billing_status text, billing_gate_status text,
  billing_gate_reasons jsonb, supply_period_id uuid, updated_at timestamptz);
INSERT INTO public.companies VALUES ('${A}'), ('${B}');
INSERT INTO public.customers VALUES ('${CUSTOMER_A}', '${A}'), ('${CUSTOMER_B}', '${B}');
INSERT INTO public.metering_points (id, company_id, customer_id) VALUES ('${POINT_A}', '${A}', '${CUSTOMER_A}'), ('${POINT_A2}', '${A}', '${CUSTOMER_A}'), ('${POINT_B}', '${B}', '${CUSTOMER_B}');
INSERT INTO public.customer_supply_periods (company_id, customer_id, metering_point_id, start_date) VALUES
  ('${A}', '${CUSTOMER_A}', '${POINT_A}', '2027-01-01'), ('${A}', '${CUSTOMER_A}', '${POINT_A2}', '2027-01-01'), ('${B}', '${CUSTOMER_B}', '${POINT_B}', '2027-01-01');
`

let db: PGlite
const control = (company: string, day: string, now: string, finalDue: string | null = null) =>
  db.query<{ r: Record<string, number> }>('SELECT public.gridex_metering_daily_control_v1($1, $2, $3, $4) AS r', [company, day, finalDue, now]).then(r => r.rows[0].r)
  beforeAll(async () => {
    db = new PGlite()
    await db.exec(fixture)
    for (const file of ['20261211000100_data_attribution_poa_company_point.sql', '20261211000300_metering_value_supply_period_attribution.sql',
      '20261211000400_metering_daily_control_series_watch.sql', '20261218000200_metering_fixed_day.sql',
      '20261218000300_metering_direction_coverage.sql', '20261218000400_metering_watch_supply_recheck.sql',
      '20261219000200_metering_mixed_contract_direction.sql',
      '20261223200000_metering_watch_reception_and_final_value.sql']) await db.exec(read(file))
  }, 30_000)
  afterAll(async () => { await db.close() })
const day = '2027-01-01'
const scanDay = (time:string) => runDailyMeteringControl({ companyId:A, now:new Date(time) })
const readWatch = async () => (await db.query(`select status, final_due_date::text, received_at
  from metering_series_watch where company_id=$1 and metering_point_id=$2 and measurement_day=$3`,[A,POINT_A,day])).rows[0]
const autopilot = (now:string) => runMeteringMarketDataAutopilot({ communicationRouteByPoint: new Map([[POINT_A, 'test-route']]), companyId:A, billingMonth:'2026-12',actorUserId:id(80),now:new Date(now)})
beforeAll(async () => {
  mock.rpc.mockImplementation(async (name,p) => {
    expect(name).toBe('gridex_metering_daily_control_v1')
    return {data:await control(p.p_company_id,p.p_measurement_day,p.p_now,p.p_final_due_date),error:null}
  })
  mock.request.mockImplementation(async input => ({ id:id(77),
    automation_origin: input.automationOrigin, authorization_document_id: input.authorizationDocumentId, automation_key: input.automationKey, request_payload: input.requestPayload,
  }))
  mock.from.mockImplementation(table => {
    const filters = new Map<string,unknown>()
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k:string,v:string) => {filters.set(k,v);return q},
      neq: (k:string,v:string) => {filters.set('neq_'+k,v);return q},
      in: (k:string,v:string[]) => {filters.set(k,v);return q},
      gt: (k:string,v:string) => {filters.set(k,v);return q},
      lt: (k:string,v:string) => {filters.set(k,v);return q},
      lte: () => q, or: () => q,
      range: async () => {
        if (table === 'customer_supply_periods') return {data:[]}
        expect(table).toBe('metering_points')
        expect(filters.get('company_id')).toBe(A)
        return {data:[{id:POINT_A,customer_id:CUSTOMER_A,site_id:id(76),grid_owner_id:id(79),status:'active'}]}
      },
      then: async (ok:(v:unknown)=>void, fail:(v:unknown)=>void) => {
        try {
          expect(table).toBe('normalized_metering_values_readable_v1')
          const values = await db.query(`select * from normalized_metering_values where company_id=$1
            and metering_point_id=any($2::uuid[]) and revision_status=$3 and period_start<$4 and period_end>$5
            and ($6::uuid is null or id>$6) and ($7::text is null or status<>$7) order by id limit 1000`,
            ['company_id','metering_point_id','revision_status','period_start','period_end','id','neq_status'].map(k=>filters.get(k)??null))
          ok({data:JSON.parse(JSON.stringify(values.rows)),error:null})
        } catch(e) {fail(e)}
      }
    }
    return q
  })
})
const atomic = async (test:()=>Promise<void>) => {
  await db.exec('BEGIN')
  try { await test() } finally { await db.exec('ROLLBACK') }
}
it('M04 95/96 yields pursuit then 96/96 stores the actual reception, not the scan time or network availability',()=>atomic(async()=>{
  const add = (a:number,b:number) => db.query(`insert into normalized_metering_values(company_id,customer_id,metering_point_id,period_start,period_end)
   select $1,$2,$3,'2027-01-01T00:00:00+01'::timestamptz+n*interval '15 min',
   '2027-01-01T00:00:00+01'::timestamptz+(n+1)*interval '15 min' from generate_series($4::int,$5::int) n`,[A,CUSTOMER_A,POINT_A,a,b])
  await add(0,94)
  await scanDay('2027-01-02T08:00:00Z')
  expect(await readWatch()).toMatchObject({status:'efterlys',received_at:null})
  await add(95,95)
  const received='2027-01-04T10:17:42.123Z'
  await db.query("insert into ediel_messages values ($1,$2,$3)",[id(90),A,received])
  await db.query("update normalized_metering_values set created_at='2027-01-01T23:30:00Z' where company_id=$1 and metering_point_id=$2",[A,POINT_A])
  await db.query(`update normalized_metering_values set source_message_id=$3 where company_id=$1 and metering_point_id=$2
    and period_start='2027-01-01T23:45:00+01'`,[A,POINT_A,id(90)])
  await scanDay('2027-01-09T08:00:00Z')
  expect(await readWatch()).toMatchObject({status:'mottagen',received_at:new Date(received)})
  expect(review({rule:'M04',day,availableOn:'2027-01-04',calendar:'K05'}).date).toBe('2027-01-05')
  expect(review({rule:'M04',day,availableOn:'2027-01-09',calendar:'K05'}).date).toBe('2027-01-11')
}))
it('M06 internal queue uses twelve days and does not resolve a visit-specific exception',()=>atomic(async()=>{
  const individual = (fuse:number) => review({rule:'M06',day,dailyQuarter:true,visit:true,fuse})
  expect(individual(63)).toMatchObject({rule:'M06',date:'2027-02-01'})
  expect(individual(64)).toMatchObject({rule:'M05',date:'2027-01-13'})
  await scanDay('2027-01-02T08:00:00Z')
  await scanDay('2027-01-14T08:00:00Z')
  expect(await readWatch()).toMatchObject({status:'forsenad',final_due_date:'2027-01-13'})
}))
it('M07 monthly E73 WAIT then RETRY, distinct from the network next reporting instant',()=>atomic(async()=>{
  expect(review({rule:'M07',day:'2026-12-31',monthly:true,nextAt:'2027-01-04T08:00:00Z'}).at).toBe('2027-01-04T08:00:00Z')
  expect((await autopilot('2027-01-04T08:00:00Z')).decisions[0].decision).toBe('WAIT')
  expect(mock.request).not.toHaveBeenCalled()
  expect((await autopilot('2027-01-11T08:00:00Z')).decisions[0].decision).toBe('RETRY')
  expect(mock.prepare).toHaveBeenCalledWith(expect.objectContaining({utiltsCode:'E73',dataRequestId:id(77)}))
  // Ett öppet mätvärdesärende hos nätägaren ger ingen ny likadan begäran.
  mock.request.mockClear(); mock.prepare.mockClear(); mock.openCase.mockResolvedValueOnce(true)
  expect((await autopilot('2027-01-11T08:00:00Z')).decisions[0].decision).toBe('REVIEW')
  expect(mock.openCase).toHaveBeenLastCalledWith(A,POINT_A,expect.objectContaining({start:'2026-11-30T23:00:00.000Z',end:'2026-12-31T23:00:00.000Z'}))
  expect(mock.request).not.toHaveBeenCalled()
  expect(mock.prepare).not.toHaveBeenCalled()
}))
const putDecember=async(quality:string)=>db.query(`insert into normalized_metering_values
   (company_id,customer_id,metering_point_id,period_start,period_end,quality_status)
   values ($1,$2,$3,'2026-11-30T23:00:00Z','2026-12-31T23:00:00Z',$4)
   returning status,revision_status,billing_status,customer_id`,[A,CUSTOMER_A,POINT_A,quality])
it('M08 estimated values trigger a real review decision, not a 14-day sanction',()=>atomic(async()=>{
  expect(review({rule:'M08',day:'2026-12-31',detectedOn:'2027-01-01'})).toMatchObject({date:'2027-01-15',status:'advisory'})
  await putDecember('estimated')
  expect((await autopilot('2027-01-16T08:00:00Z')).decisions[0]).toMatchObject({decision:'REVIEW',issueCodes:['metering_estimated']})
  expect(mock.task).toHaveBeenCalledWith(expect.objectContaining({companyId:A,customerId:CUSTOMER_A,taskType:'invoice_review_required'}))
}))
import { s02PlanningFixture, s02PlanningPair } from './helpers/utiltsS02PlanningFixture'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { buildUtiltsTransactionPersistencePayload } from '@/lib/ediel/utilts/transactionPersistence'
import { reviewS02Settlement } from '@/lib/ediel/operations/s02SettlementReview'
const context = { companyId: id(1), customerId: id(2), siteId: id(3), meteringPointId: id(4), actorUserId: id(5),
  environment: 'test', role: 'DDQ', legalPartyId: '21660', actor: '91100', identityAgency: '9', caseId: 'source' } as const
const policy = resolveCanonicalEdielPolicy({ family: 'UTILTS', messageCode: 'S02', direction: 'inbound',
  referenceDate: '2026-10-21', applicationReference: '23-DDQ-S02-S', mode: 'parse',
  associationAssignedCode: 'E5SE5A', selectedGuideRevision: '25-A-5' })
function pair(first: boolean) {
  const message = s02PlanningFixture({ company: id(1), transactions: s02PlanningPair('clean', first) })
  const runtime = runUtiltsRuntimeForMessage(message, { canonicalPolicy: policy })
  return buildUtiltsTransactionPersistencePayload({ messageCode: 'S02', transactions: runtime.facts.transactions,
    dispositions: runtime.transactionDispositions, rawPayload: message.raw_payload, matches: [] })
}
const [own, sibling] = pair(true)
const source = { status: 'selected', legalNetwork: '91100', legalSupplier: '21660', identityAgency: '9',
  snapshotId: id(9), readsetHash: 'a'.repeat(64), objectId: own.externalMeteringPointId,
  periodStart: own.periodStart, periodEnd: own.periodEnd, fields: { settlementMethod: 'Z32' } }
const daily = { ...context, objectId: own.externalMeteringPointId!, productId: own.productId!,
  start: own.periodStart!, end: own.periodEnd!, purpose: 'forecast', product: 'S02-daily', agreement: 'AV11',
  reference: 'signed', permission: null, verified: true } as const
const monthly = { ...daily, objectId: sibling.externalMeteringPointId!, product: 'S02-monthly', agreement: 'ordinary' } as const
it('M09/M10 qualified monthly S02 match does not assert twelve months or reporting time',async()=>{
  mock.structure.mockResolvedValue({...source,objectId:monthly.objectId,fields:{settlementMethod:'Z31'}})
  const match=await reviewS02Settlement(context,sibling,[monthly])
  expect(match).toMatchObject({status:'matched',importAllowed:false,settlementMethod:'Z31'})
  expect(Date.parse(monthly.end)-Date.parse(monthly.start)).toBeLessThan(32*86400000)
  expect(await reviewS02Settlement(context,sibling,[{...monthly,start:monthly.end}])).toMatchObject({status:'held'})
  expect(review({rule:'M09',day:'2027-01-04',monthlyWithdrawal:true}).date).toBe('2027-01-01')
  expect(review({rule:'M10',day:'2026-12-30',monthlyWithdrawal:true,calendar:'K05'}).date).toBe('2027-01-08')
})
import { pointCountReceiptReview, utiltsRegisterKontroll } from '@/lib/ediel/utilts/registerKontroll'
import type { PointCountEvidence } from '@/lib/ediel/utilts/pointCounts'

// U25 pp. 52,57,61,88–89,98–99,126–128, conditions D22/D24.
// Independent TSP20260928 column 31 and example 36.pdf pp.7–8.
const products = {
  L915: 'Z04 U82 Z06 Z58 Z01',
  U915: 'Z04 U82 Z04 Z58 Z01',
  L916: 'Z04 Z83 Z05 Z58 Z01',
  L917: 'Z04 U85 Z06 Z58 Z04',
  U917: 'Z04 U85 Z04 Z58 Z04',
  K120Q: 'Z02 U70 X07 Z54 Z04',
  L120Q: 'Z02 U70 Z07 Z54 Z04',
  '5031': 'Z58 Z51 Z88 Z55 Z01',
  M346Q: 'Z04 Z51 Z02 Z54 Z05',
}
const count = (n: string) => ['CCI+++Z01:SVK:260', 'CAV+:::' + n]
const countSource = { companyId: 'company-1', environment: 'test', sourceMessageId: 'msg-1' } as const
const at = '2026-11-07T15:08:00Z'
function example(product: keyof typeof products, a: string[], b: string[], extra: string[] = [], lines: string[] = []) {
  const messageCode = ['5031', 'M346Q'].includes(product)
    ? 'S05'
    : product.endsWith('15') || product === 'L916'
      ? 'S03'
      : 'E31'
  const pia =
    'PIA+1+' +
    products[product]
      .split(' ')
      .map((v, i) => v + ':' + ['PC', 'PT', 'OT', 'LOD', 'BAP'][i] + ':SVK:260')
      .join('+')
  const amount = product === '5031' ? 'PRI+CAL:2' : messageCode === 'S03' ? 'QTY+135:1' : 'QTY+136:2'
  const area = product.endsWith('120Q') ? ['LOC+232+AAA:SVK:260', 'LOC+233+BBB:SVK:260'] : ['LOC+239+TES:SVK:260']
  const group = (ref: string, h: string[], obs: string[]) => [
    'IDE+24+' + ref,
    ...area,
    ...lines,
    pia,
    'DTM+324:202610010000202611010000:719',
    ...h,
    'SEQ++1',
    amount,
    ...obs,
  ]
  const body = [
    'UNH+1+UTILTS:D:02B:UN:E5SE5A',
    'BGM+' + messageCode + (messageCode === 'E31' ? '::260' : ':SVK:260') + '+DOC+9+AB',
    'NAD+MS+91100:SVK:260',
    'NAD+MR+21660:SVK:260',
    ...group('OTHER', count('353'), []),
    ...group('OWN', a, [...b, ...extra]),
  ]
  const rawPayload = [...body, 'UNT+' + (body.length + 1) + '+1', ''].join("'")
  const input = { rawPayload, messageCode, at }
  const evidence: PointCountEvidence = {
    ...countSource,
    rawPayload,
    product,
    transactionIndex: 1,
    transactionId: 'OWN',
    senderIsEsett: false,
    normal: '299',
    observations: product === '5031' ? [] : [{ sequence: '1', actual: '296' }],
  }
  const evaluate = (rows: PointCountEvidence[]) =>
    utiltsRegisterKontroll({ ...input, pointCountReview: { ...countSource, rows } })
  const check = (patch: Partial<PointCountEvidence> = {}) => evaluate([{ ...evidence, ...patch }]).pointCounts![1]
  return { input, evidence, evaluate, check }
}
it.each([['L915','23-DDQ-S03-S','M11','2026-09-24'],['L917','23-DDQ-E31-S','M12','2026-12-31']] as const)(
  '%s only registered point counts reach review, separate from %s reporting dates', (product,applicationReference,rule,date)=>{
  const {input}=example(product,count('299'),count('296'))
  const rawPayload="UNB+UNOC:3+91100+21660+261107:1508+X++"+applicationReference+"'"+input.rawPayload+"UNZ+1+X'"
  const params={...input,rawPayload,applicationReference,selectedGuideRevision:'25-A-5',registered:['OWN']}
  expect(pointCountReceiptReview(params)).toEqual([{transactionIndex:1,defaultPresent:true,overrides:1,wire:'consistent',comparison:'unknown'}])
  expect(pointCountReceiptReview({...params,registered:[]})).toBeUndefined()
  expect(review({rule,month:'2026-10',category:'consumption'}).date).toBe(date)
})
it('M13 equality with the preliminary calculation is too late, but no actual delivery is issued',()=>{
  const event={rule:'M13',month:'2026-10',target:'2027-10',correctedAt:'2027-09-01T10:00:00Z',preliminaryAt:'2027-09-01T10:00:00.000001Z'} as const
  expect(review(event)).toMatchObject({status:'immediate',canSend:false,before:event.preliminaryAt})
  expect(review({...event,preliminaryAt:event.correctedAt}).status).toBe('investigate')
})
