// r4456: 22.6, NY.12, NY.54, NY.63, PM.10
import { installJourneyMigrations } from './helpers/collection13Journey'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { initialIntakeActionState, type IntakeActionState } from '@/app/admin/customers/actionState'
import { createCustomerAction } from '@/app/admin/customers/actions'
import { supabaseService } from '@/lib/supabase/service'
import { gridex, id, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain897'
import { minimalPdf } from './helpers/minimalPdf'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({
  requireAdminCustomerIntakeContext: async () => ({
    companyId: company.id,
    actor: { roles: [], userId: company.actor, companyId: company.id, permissions: ['customers.write', 'contracts.write'] },
  }),
}))

const month = '2026-11'
const sentAt = '2026-10-05T09:00:00Z'
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-01', end: '2026-12-02' }, 'internal_drafts')
type Account = Awaited<ReturnType<typeof chain.switchIn>>
let company = principals[0]

async function rows<T = Record<string, unknown>>(sql: string, values: unknown[] = []) {
  return (await stack.db().query<T>(sql, values)).rows
}

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let now = Date.parse('2026-10-20T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  try {
    await chain.start()
  } finally {
    clock.mockRestore()
  }
  await installJourneyMigrations(stack.db())
  // Match the native schema privileges and pricing helper used by newPrincipalPlatform.
  await stack.db().exec('grant usage on schema extensions to service_role')
  const migration = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await stack.db().exec(migration.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
}, 300_000)

afterAll(async () => {
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

async function checkIntake(v: IntakeActionState, point: string, price: number) {
  const lookup = async (sql: string) =>
    (await stack.db().query<Record<string, unknown>>(sql, [company.id, v.createdCustomerId])).rows
  expect(await lookup(`select id, requested_start_mode, requested_start_date::text as start,
    calculated_earliest_start_date::text as earliest, fixed_price_ore_per_kwh::int price, site_id, metering_point_id
    from customer_contracts where company_id=$1 and customer_id=$2`)).toEqual([{
    id: v.createdContractId, requested_start_mode: 'specific_date',
    start: '2026-11-01', earliest: null,
    price, site_id: v.createdSiteId, metering_point_id: v.createdMeteringPointId,
  }])
  const poa = await lookup('select id,status,reference from powers_of_attorney where company_id=$1 and customer_id=$2')
  expect(poa).toEqual([{ id: v.createdPowerOfAttorneyId, status: 'signed', reference: expect.any(String) }])
  return {
    customer: v.createdCustomerId!, site: v.createdSiteId!, pointId: v.createdMeteringPointId!, contract: v.createdContractId!,
    point, identity: 'REDACTED_NUMBER', reference: String(poa[0].reference),
  }
}

async function intake() {
  const point = ['735999888000000017', '735999888000000024', '735999888000000031', '735999888000000048'][company.n - 1]
  const price = company.n === 1 ? 100 : 100 + company.n * 20
  const form = new FormData()
  for (const [k, v] of Object.entries({
    companyId: company.id, intakeFlowType: 'switch', customerType: 'private', firstName: 'Syntetisk', lastName: 'Kund',
    personalNumber: 'REDACTED_NUMBER', email: point + '@example.invalid', street: 'Street', postalCode: '12345', city: 'Town',
    country: 'SE', facilityId: point, meterPointId: point, gridAreaCode: 'TES', gridOwnerId: company.grid,
    priceAreaCode: 'SE3', contractTypeOverride: 'fixed', fixedPriceOrePerKwh: String(price), overrideReason: 'Provavtal',
    requestedStartMode: 'specific_date', contractStartDate: '2026-11-01', contractSigningMethod: 'draft',
    authorizationStatus: 'signed', authorizationValidFrom: '2026-10-01', authorizationValidTo: '2027-01-31',
  })) form.set(k, v)
  form.set('signedPowerOfAttorneyFile', new File([new Uint8Array(minimalPdf())], 'fullmakt.pdf', { type: 'application/pdf' }))
  vi.setSystemTime(new Date('2026-10-04T11:00:00Z'))
  const res = await createCustomerAction(initialIntakeActionState, form)
  expect(res.status, res.message || res.status).toBe('success')
  const customer = await checkIntake(res, point, price)
  // Signing and the accepted Z03 transport are external receipts in this fixture.
  vi.setSystemTime(new Date(sentAt))
  const account = await chain.switchIn(company, 'regular', customer)
  await rows(`update outbound_requests set message_code='Z03', message_family='PRODAT', sent_at=$3
    where company_id=$1 and id=$2`, [company.id, account.request, sentAt])
  return account
}

async function gridRefusal(a: Account) {
  const { parseEdifactPayload } = await import('@/lib/inbound-mail/edielEmailParser')
  const { matchOutboundRequestForInbound } = await import('@/lib/inbound-mail/inboundMatcher')
  const { applyCanonicalInboundAckStatusUpdate } = await import('@/lib/inbound-mail/canonicalInboundAckStatusUpdater')
  const companyId = company.id
  const [m] = await rows<{ raw_payload: string }>(
    'select raw_payload from ediel_messages where id=$1 and company_id=$2', [a.z03, companyId])
  const original = parseEdifactPayload(m.raw_payload)
  expect(original.bgmReference).toBeTruthy()
  expect(original.senderEdielId).toBe(gridex.ediel)
  expect(original.receiverEdielId).toBe(NETWORK)
  const mail = crypto.randomUUID()
  const raw = `UNA:+.? 'UNB+UNOC:3+${NETWORK}:14+${gridex.ediel}:14+261005:1120+I++23-DDQ-PRODAT++++1'` +
    `UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++27'RFF+ACW:${original.bgmReference}'ERC+42::260'` +
    "FTX+AAO++314::260+Felaktigt Sekvensnummer 4'UNT+6+1'UNZ+1+I'"
  await rows(`insert into inbound_email_messages(id,company_id,mailbox_id,environment,internet_message_id,received_at,
    from_address,to_address,raw_email,raw_edifact_payload,processing_status,match_status)
    values ($1,$2,$3,'test','refusal@example.invalid','2026-10-05T09:20:00Z','sender@example.invalid',
      'configured@example.invalid',$4,$4,'received','matched')`, [mail, companyId, id(50), raw])
  const input = { companyId, environment: 'test', parsed: parseEdifactPayload(raw), inboundEmailMessageId: mail } as const
  expect(input.parsed.references.ACW).toEqual([original.bgmReference])
  const outboundMatch = await matchOutboundRequestForInbound(input)
  expect(outboundMatch).toMatchObject({
    status: 'matched', entityType: 'outbound_request', entityId: a.request, correlatedOutboundMessageId: a.z03,
  })
  const result = await applyCanonicalInboundAckStatusUpdate({
    ...input, outboundMatch,
    meteringPointMatch: { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] },
  })
  expect(result).toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak' })
  expect(await rows(`select priority,status from customer_operation_tasks where company_id=$1 and customer_id=$2
      and task_type='ediel_negative_aperak'`, [companyId, a.customer])).toEqual([{ priority: 'urgent', status: 'open' }])
  expect(await rows('select status from supplier_switch_requests where id=$1 and company_id=$2',
    [a.switchId, companyId])).toEqual([{ status: 'rejected' }])
}

async function unanswered(a: Account) {
  // The earlier recipient acceptance is synthetic. The response deadline is computed by the rule engine.
  await rows(`update outbound_requests set status='application_accepted',acknowledged_at=sent_at
     where company_id=$1 and id=$2`, [company.id, a.request])
  const { evaluateRule } = await import('@/lib/ediel/rules/registry')
  const { createInboundOverdueTasks } = await import('@/lib/inbound-mail/inboundOverdueMonitor')
  const deadline = evaluateRule('Z04L-FRIST', {
    utlosandeVariant: 'Z03L', z03lStatus: 'aktiv', z04lMottagenAt: null, kontrolleradAt: null,
  }, sentAt).utfall.detalj?.fristTill
  expect(deadline).toBe('2026-10-08T21:59:59.999Z')
  for (const [offset, created] of [[-1, 0], [1, 1], [65000, 0]]) {
    const checkedAt = new Date(Date.parse(deadline!) + offset).toISOString()
    expect(await createInboundOverdueTasks({ checkedAt })).toMatchObject({
      z04Overdue: created, failedWrites: 0, unavailable: [], deferred: [], z04Failed: 0,
    })
  }
  const alerts = await rows<{ due_at: Date }>(
    `select status, due_at, metadata->>'sourceId' as source, metadata->>'ruleId' rule
     from customer_operation_tasks where company_id=$1 and customer_id=$2 and task_type='ediel_z04_overdue'`,
    [company.id, a.customer])
  expect(alerts).toMatchObject([{ source: a.request, status: 'open', rule: 'Z04L-FRIST' }])
  expect(new Date(alerts[0].due_at).toISOString()).toBe(deadline)
}

let readyAccount:Account, readBasis:(n:number)=>Promise<void>
async function supply(a: Account, metered: boolean) {
  const period = await chain.activate(a)
  const basis = async (count: number) => {
    expect(await rows(`
      select p.source, p.market_start_at is not null as market_started,
             p.source_message_id is not null as inbound_message,
             (select count(*)::int from gridex_received_sources.normal_switch_confirmations
                    where company_id=p.company_id and period_id=p.id) as switches,
             (select count(*)::int from gridex_received_sources.supply_source_transitions
                    where company_id=p.company_id) as transitions,
             gridex_received_sources.billing_supply_basis_v1(p.company_id,p.id,'2026-11-01T00:00+01:00','2026-12-01T00:00+01:00') is not null as supply_verified,
             (select count(*)::int from normalized_metering_values where company_id=p.company_id) as norm
      from public.customer_supply_periods p where p.company_id=$1 and p.customer_id=$2 and p.id=$3
    `, [company.id, a.customer, period])).toEqual([{
      source: 'ediel_qualified_source', supply_verified: true, market_started: true,
      inbound_message: true, switches: 1, transitions: 1, norm: count,
    }])
  }
  await basis(0)
  if (metered) {
    console.log('POINT', await rows(`select status,measurement_type,product_direction,reading_frequency,
      grid_owner_id is not null as owner,site_id is not null as site,customer_site_id is not null as site2
      from metering_points where company_id=$1 and customer_id=$2 and id=$3`,[a.c.id,a.customer,a.pointId]))
    readyAccount=a
    readBasis=basis
  }
}

type Path = 'ready' | 'reject' | 'late' | 'missing'

async function monthly(a: Account, path: Path) {
  const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
  const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
  const { readMonthlyDraftSettings, saveMonthlyDraftSettings } = await import('@/lib/billing/monthlyDraftSettings')
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  const companyId = company.id, actorUserId = company.actor
  const run = () => runMonthlyBillingAutomationForCompany({ companyId, billingMonth: month, actorUserId })
  const basis = await generateBillingUnderlaysForMonth({
    companyId, customerId: a.customer, meteringPointId: a.pointId, billingMonth: month, createdBy: actorUserId,
  })
  expect(basis.readyForPricing).toBe(path === 'ready' ? 1 : 0)
  if (path === 'missing') {
    expect(basis.results).toHaveLength(1)
    expect(basis.results[0].status).toBe('needs_review')
    expect(basis.results[0].warnings.some(w => w.startsWith('missing_meter_values:'))).toBe(true)
  } else if (path !== 'ready') {
    expect(basis.results).toHaveLength(0)
  }

  await rows(`insert into admin_users(user_id,role,is_active) values($1,'super_admin',true)
    on conflict(user_id) where user_id is not null do update set role=excluded.role,is_active=true`, [actorUserId])
  const settings = () => readMonthlyDraftSettings(companyId, actorUserId)
  const initial = await settings()
  expect(initial).toMatchObject({ internal: true, enabled: false, active: true })
  expect(await saveMonthlyDraftSettings(companyId, actorUserId, initial!.version, true)).toBe(true)
  try {
    const result = await run()
    if (path !== 'ready') {
      expect(result).toMatchObject({
        status: path === 'missing' ? 'completed_with_blockers' : 'completed',
        failed: 0, blocked: path === 'missing' ? 1 : 0, prepared: 0, internalDrafts: [],
      })
      expect(await rows(`select 1 from billing_underlays where company_id=$1 and customer_id=$2
        and readiness_status='ready_for_pricing'`, [companyId, a.customer])).toEqual([])
      expect(await rows(`select total_exported, export_requested, export_confirmed, metadata->'internal_drafts' as drafts,
        metadata->>'source' as origin from billing_automation_runs where company_id=$1 and period_month=$2`,
      [companyId, month])).toEqual([{
        total_exported: 0, export_requested: false, export_confirmed: false,
        drafts: [], origin: 'monthly_internal_drafts_v1',
      }])
      return
    }

    const billingUnderlayId = basis.results.find(row => row.status === 'ready_for_pricing')?.underlayId
    expect(billingUnderlayId).toBeTruthy()
    expect(result).toMatchObject({ status: 'completed', blocked: 0, failed: 0 })
    expect(result.internalDrafts).toHaveLength(1)
    const [draft] = result.internalDrafts!
    expect(draft).toMatchObject({
      status: 'draft', billingMonth: month, companyId, provider: null, sentAt: null, pricingRunId: null,
      billingUnderlayId, invoiceFee: 0, totalKwh: 1000, amountExVat: 1000, vatAmount: 250, amountIncVat: 1250,
      lines: [{ unit: 'kWh', quantity: 1000, unitPriceExVat: 1, amountExVat: 1000, vatAmount: 250, amountIncVat: 1250 }],
    })
    expect(100 * draft.vatAmount / draft.amountExVat).toBe(25)
    const read = () => readInternalMonthlyDrafts(companyId, month, [billingUnderlayId!])
    expect(await read()).toEqual([draft])
    expect(await rows(`select count(*)::int as n from billing_automation_runs where company_id=$1 and period_month=$2
      and status='completed' and not export_requested and not export_confirmed`, [companyId, month])).toEqual([{ n: 1 }])

    // Re-read after the next run. Its receipt must be newer than the first.
    vi.setSystemTime(new Date('2026-12-10T10:01:00+01:00'))
    expect(await run()).toMatchObject({ status: 'completed', failed: 0, blocked: 0, internalDrafts: [draft] })
    expect(await read()).toEqual([draft])
    expect(await rows(`select count(*)::int n,count(distinct created_at)::int instants from billing_automation_runs
      where company_id=$1 and period_month=$2 and status='completed' and not export_requested
        and not export_confirmed and total_exported=0`, [companyId, month])).toEqual([{ n: 2, instants: 2 }])
  } finally {
    const active = await settings()
    expect(await saveMonthlyDraftSettings(companyId, actorUserId, active!.version, false)).toBe(true)
    expect(await settings()).toMatchObject({ enabled: false })
  }
}

// Fan-out records are local receipts. No destination, transfer or send is allowed.
async function assertIsolated(values: number, replyDrafts: boolean, customerId?: string) {
  const ids = [company.id]
  // These are local customer receipts with no delivery jobs, even when supply starts.
  const receipts = customerId ? ['customer.onboarding_committed', ...(replyDrafts ? ['supply.started'] : [])] : []
  expect(await rows(`select d.event_type, d.subject_customer_id
    from domain_events d left join event_outbox o on d.id=o.domain_event_id
    where d.company_id=$1 and o.domain_event_id is null order by d.event_type`, ids))
    .toEqual(receipts.map(event_type => ({ event_type, subject_customer_id: customerId })))
  expect(await rows(`select count(*)::int as jobs, count(*) filter(where d.company_id=$1 and o.company_id=$1
    and d.event_type='metering_values.updated' and o.destination_type='webhook' and o.destination_key='webhook_fanout_v1'
    and o.status='sent' and o.attempts=1 and o.last_error is null
    and o.payload='{"delivery_count":0,"deliveries_created":0,"deliveries_reused":0}'::jsonb)::int as delivered_to_zero
    from event_outbox o left join domain_events d on d.id=o.domain_event_id
    where o.company_id=$1 or d.company_id=$1`, ids)).toEqual([{ jobs: values, delivered_to_zero: values }])
  const queue = await rows(`select m.message_code as exact, s.message_code as source, m.environment, m.direction,
    m.status as stage, b.status, b.attempts, b.send_attempt_count, b.sent_at
    from ediel_outbox b left join ediel_messages m on m.id=b.ediel_message_id and m.company_id=b.company_id
    left join ediel_messages s on s.id=b.source_message_id and s.company_id=b.company_id
    where b.company_id=$1 order by exact`, ids)
  expect(queue).toEqual((replyDrafts ? ['APERAK', 'CONTRL'] : []).map(exact => ({
    exact, source: 'Z04', environment: 'test', direction: 'outbound', stage: 'draft', status: 'queued',
    attempts: 0, send_attempt_count: 0, sent_at: null,
  })))
  expect(await rows(`select 1 from ediel_messages where environment is distinct from 'test'
    or (message_sent_at is not null and message_code <> 'Z03')`)).toEqual([])
  expect(await rows(`select 1 from ediel_outbox where attempts>0 or send_attempt_count>0
    or sent_at is not null or environment is distinct from 'test'`)).toEqual([])
  for (const table of [
    'billing_provider_connections', 'customer_invoices', 'invoice_export_items', 'invoice_export_runs',
    'partner_exports', 'webhook_deliveries', 'pricing_runs', 'contract_charge_ledger', 'webhook_subscriptions',
    'tenant_email_outbox', 'manual_email_outbox',
  ]) expect(await rows('select 1 from ' + table), table).toEqual([])
  expect(await rows(`select 1 from companies where id=$1 and (invoice_export_enabled
    or invoice_export_target_system is not null or billing_provider_environment is not null)`, ids)).toEqual([])
  expect(delivery).not.toHaveBeenCalled()
}

async function runCase(path: Path,index: number){
  company = principals[index]
  stack.signIn(company.actor, company.id)
  const files = new Map<string, Blob>()
  const storage = vi.spyOn(supabaseService.storage, 'from').mockImplementation(() => ({
    upload: async (name: string, file: Blob) => {
      files.set(name, file)
      return { data: { path: name }, error: null }
    },
    download: async (name: string) => ({ data: files.get(name), error: null }),
  }) as unknown as ReturnType<typeof supabaseService.storage.from>)
  try {
    await assertIsolated(0, false)
    const a = await intake()
    expect(files.size).toBeGreaterThan(0)
    if (path === 'reject') await gridRefusal(a)
    if (path === 'late') await unanswered(a)
    vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
    const activated = path === 'ready' || path === 'missing'
    if (activated) await supply(a, path === 'ready')
    else expect(await rows('select 1 from customer_supply_periods where company_id=$1 and customer_id=$2',
      [company.id, a.customer])).toEqual([])
    if(path==='ready')return
    await assertIsolated(0, activated, a.customer)
    await monthly(a, path)
    await assertIsolated(0, activated, a.customer)
  } finally {
    storage.mockRestore()
    vi.useRealTimers()
  }
}

it.each([
  { path: 'ready', index: 0, note: '1000 kWh ger samma momsberäknade utkast vid omkörning' },
 ] as const)('Intern månadsfakturering $path, aktivera en leveransperiod', async ({path,index})=>runCase(path,index),120_000)
it.each([1,11])('Mätvärden, tio dygn från dag %i',async start=>{
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  try{
    const a=readyAccount
    expect(company.id).toBe(principals[0].id)
    stack.signIn(company.actor, company.id)
    await readBasis((start-1)*24)
    for (let d=start;d<start+10;d++) await chain.readings(a,'2026-11-'+String(d).padStart(2,'0'))
    const n=(start+9)*24
    await readBasis(n)
    const total=n+Math.min(n,280)
    expect(await rows("select sum(quantity_kwh)=$3::numeric as exact, count(distinct period_start)::int as hours from normalized_metering_values where company_id=$1 and customer_id=$2", [company.id, a.customer,total])).toEqual([{exact:true,hours:n}])
    await assertIsolated(n,true,a.customer)
  }finally{vi.useRealTimers()}
},120_000)
let held: { id: string; receipt: string }
async function assertMonthTrace(expectComplete: boolean) {
  const values = [company.id, month]
  const records = await rows<{id:string; status:string; frozen:string; isolated:boolean; drafts:number}>(
    `select id,status,to_jsonb(r)::text as frozen, not export_requested and not export_confirmed and total_exported=0
       and metadata->>'source'='monthly_internal_drafts_v1' as isolated,
       jsonb_array_length(metadata->'internal_drafts') as drafts
     from billing_automation_runs r where company_id=$1 and period_month=$2 order by created_at,id`,values)
  expect(records.map(r=>[r.status,r.isolated,r.drafts])).toEqual(expectComplete
    ? [['completed_with_blockers',true,0],['completed',true,1],['completed',true,1]]
    : [['completed_with_blockers',true,0]])
  expect(records[0].id).toBe(held.id)
  expect(records[0].frozen).toBe(held.receipt)
}

it('480 av 720 timmar ger ett ärende och inget utkast, utan partner eller utskick',async()=>{
  vi.setSystemTime(new Date('2026-12-10T09:00:00+01:00'))
  try {
    const a=readyAccount
    const companyId=company.id, actorUserId=company.actor
    expect(companyId).toBe(principals[0].id)
    stack.signIn(actorUserId,companyId)
    await readBasis(480)
    await assertIsolated(480,true,a.customer)
    expect(await rows(`select sum(quantity_kwh)=760 as exact,count(*)::int as n,
      count(distinct period_start)::int as hours,
      min(period_start)='2026-10-31T23:00Z' and max(period_end)='2026-11-20T23:00Z' as first_twenty
      from normalized_metering_values where company_id=$1 and customer_id=$2 and metering_point_id=$3`,
      [companyId,a.customer,a.pointId])).toEqual([{exact:true,n:480,hours:480,first_twenty:true}])
    const { readMonthlyDraftSettings, saveMonthlyDraftSettings } = await import('@/lib/billing/monthlyDraftSettings')
    const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
    const { readInternalMonthlyDrafts } = await import('@/lib/billing/internalMonthlyDrafts')
    await rows(`insert into admin_users(user_id,role,is_active) values($1,'super_admin',true)
      on conflict(user_id) where user_id is not null do update set role=excluded.role,is_active=true`, [actorUserId])
    const settings=()=>readMonthlyDraftSettings(companyId,actorUserId)
    const initial=await settings()
    expect(initial).toMatchObject({ internal:true, enabled:false, active:true })
    expect(await saveMonthlyDraftSettings(companyId,actorUserId,initial!.version,true)).toBe(true)
    try {
      const result=await runMonthlyBillingAutomationForCompany({ companyId, billingMonth:month, actorUserId })
      expect(result).toMatchObject({status:'completed_with_blockers',failed:0,prepared:0,internalDrafts:[]})
      expect(result.blocked).toBeGreaterThan(0)
      expect(result.automationRunId).toBeTruthy()
      const receipts=await rows<{id:string;receipt:string}>(`select id,to_jsonb(r)::text as receipt
        from billing_automation_runs r where id=$1 and company_id=$2 and period_month=$3`,
        [result.automationRunId,companyId,month])
      expect(receipts).toHaveLength(1)
      held=receipts[0]
      await assertMonthTrace(false)
      console.log('HOLDS',await rows(`select b.status,b.readiness_status,b.source_system,b.energy_direction,b.missing_values_count,b.underlay_month,b.underlay_year,b.site_id=m.site_id as site,
        b.customer_site_id=m.customer_site_id as site2,b.contract_id=b.customer_contract_id as contracts,b.supply_period_id is not null as supply
        from billing_underlays b join metering_points m on m.company_id=b.company_id and m.id=b.metering_point_id
        where b.company_id=$1 and b.customer_id=$2 and b.metering_point_id=$3`,[companyId,a.customer,a.pointId]))
      console.log('TASKS',await rows(`select status,task_type,description,customer_id=$2 as owner,metering_point_id=$3 as point from (
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_data_tasks
        union all
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_operation_tasks
      ) t where company_id=$1 and task_type in ('invoice_review_required','missing_grid_owner','missing_metering_point','missing_meter_values','missing_metering_values')`,
      [companyId,a.customer,a.pointId]))
      console.log('ALL TYPES',await rows(`select task_type,status,customer_id=$2 as owner,metering_point_id=$3 as point from (
      select company_id,customer_id,metering_point_id,task_type,status from customer_data_tasks union all
      select company_id,customer_id,metering_point_id,task_type,status from customer_operation_tasks
      ) t where company_id=$1`,[companyId,a.customer,a.pointId]))
      expect(await rows(`select status, task_type from (
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_data_tasks
        union all
        select company_id,customer_id,metering_point_id,task_type,status,description from customer_operation_tasks
      ) t where company_id=$1 and customer_id=$2 and metering_point_id=$3
        and task_type='invoice_review_required' and description like $4`,
        [companyId,a.customer,a.pointId,'Mätvärden saknas för leveransperioden för 2026-11.%']))
        .toEqual([{status:'open',task_type:'invoice_review_required'}])
      const check=await rows<{id:string}>(`select id from billing_underlays where company_id=$1 and customer_id=$2 and metering_point_id=$3
        and underlay_month=11 and underlay_year=2026 and missing_values_count>0`,[companyId,a.customer,a.pointId])
      expect(check).toHaveLength(1)
      const { reviewDraftPointGaps }=await import('@/lib/billing/monthlyMeteringWindows')
      await reviewDraftPointGaps(companyId,month,actorUserId,[check[0].id,check[0].id])
      const remaining=await rows(`select task_type,status from (
        select company_id,customer_id,metering_point_id,task_type,status from customer_data_tasks union all
        select company_id,customer_id,metering_point_id,task_type,status from customer_operation_tasks
      ) t where company_id=$1 and customer_id=$2 and metering_point_id=$3 order by task_type`,[companyId,a.customer,a.pointId])
      expect(remaining).toEqual([{task_type:'contact_grid_owner',status:'open'},{task_type:'invoice_review_required',status:'open'}])
      const bases=await rows<{id:string}>(`select id from billing_underlays where company_id=$1 and customer_id=$2
        and metering_point_id=$3 and underlay_year=2026 and underlay_month=11`,[companyId,a.customer,a.pointId])
      // A company may have no persisted basis yet. A nonempty filter still forces the latest-run check.
      expect(await readInternalMonthlyDrafts(companyId,month,[...bases.map(b=>b.id),a.pointId])).toEqual([])
      await assertIsolated(480,true,a.customer)
    } finally {
      const current=await settings()
      expect(await saveMonthlyDraftSettings(companyId,actorUserId,current!.version,false)).toBe(true)
      expect(await settings()).toMatchObject({enabled:false})
    }
  } finally { vi.useRealTimers() }
},120_000)
it.each([21])('Mätvärden, tio dygn från dag %i',async start=>{
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  try{
    const a=readyAccount
    expect(company.id).toBe(principals[0].id)
    stack.signIn(company.actor, company.id)
    await readBasis((start-1)*24)
    for (let d=start;d<start+10;d++) await chain.readings(a,'2026-11-'+String(d).padStart(2,'0'))
    const n=(start+9)*24
    await readBasis(n)
    const total=n+Math.min(n,280)
    expect(await rows("select sum(quantity_kwh)=$3::numeric as exact, count(distinct period_start)::int as hours from normalized_metering_values where company_id=$1 and customer_id=$2", [company.id, a.customer,total])).toEqual([{exact:true,hours:n}])
    await assertIsolated(n,true,a.customer)
  }finally{vi.useRealTimers()}
},120_000)
it('1 000 kWh, alla 720 timmar och samma utkast vid omkörning',async()=>{
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  try{
    const a=readyAccount
    expect(company.id).toBe(principals[0].id)
    stack.signIn(company.actor,company.id)
    await readBasis(720)
    expect(await rows("select sum(quantity_kwh)=1000 as exact, count(distinct period_start)::int as hours, min(period_start)='2026-10-31T23:00Z' and max(period_end)='2026-11-30T23:00Z' as whole from normalized_metering_values where company_id=$1 and customer_id=$2",[company.id,a.customer])).toEqual([{exact:true,hours:720,whole:true}])
    await assertIsolated(720,true,a.customer)
    await monthly(a,'ready')
    await assertMonthTrace(true)
    await assertIsolated(720,true,a.customer)
  }finally{vi.useRealTimers()}
},120_000)
it.each([
  { path: 'reject', index: 1, note: 'negativ APERAK ger ett öppet ärende och ingen leverans' },
  { path: 'late', index: 2, note: 'utebliven Z04 ger ett ärende efter fristen' },
  { path: 'missing', index: 3, note: 'bekräftad leverans utan mätvärden får inget utkast' },
] as const)('Intern månadsfakturering $path, $note',async ({path,index})=>runCase(path,index),120_000)
