// 115. Kontrollera fakturautkastet och uppgifterna för rätt kund i samma månadskörning.
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { gridex, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { meterDay } from './helpers/agentMeterDay'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('Ingen extern leverans i provet') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const stack = createNativeRestStack()
const day = '2026-11-30'
const chain = agentChain(stack, { start: day, end: '2026-12-01' })
type Account = Awaited<ReturnType<typeof chain.switchIn>>
const rows = async (sql:string, params:unknown[] = []) => (await stack.db().query(sql,params)).rows

beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date,'now').mockImplementation(() => ++installed)
  try {
    await chain.start({ journey:true })
  } finally { clock.mockRestore() }
  await installJourneyMigrations(stack.db())
  await stack.db().exec(`set session_replication_role=replica;
    insert into permissions(key,name,is_active) values ('billing_underlay.export','Underlag',true) on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select m.user_id,m.company_id,p.id,p.key,'allow','active',true from company_memberships m cross join permissions p
      where p.key='billing_underlay.export';
    update companies set billing_automation_enabled=true,invoice_export_enabled=true,invoice_export_target_system='file_export',billing_provider_environment='test';
    set session_replication_role=origin;`)
}, 300_000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

async function measure(a: Account, kwh: number) {
  const { c } = a
  const saved = await meterDay(stack.db(), {
    companyId:c.id, actorUserId:c.actor, pointId:a.pointId, external:a.point, customerId:a.customer,
    siteId:a.site, gridId:c.grid, sender:c.ediel, agent:gridex.ediel, receiver:NETWORK,
  },day,kwh)
  expect(saved.count).toBe(24)
}

async function month(a:Account) {
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  return runMonthlyBillingAutomationForCompany({ companyId:a.c.id, billingMonth:'2026-11', actorUserId:a.c.actor })
}
const drafts = (a:Account) => rows(`select i.id, i.customer_id, e.customer_contract_id, e.total_kwh::int kwh,
    (e.amount_inc_vat*100)::int gross,i.status,e.sent_at
    from customer_invoices i join invoice_export_items e on (e.company_id,e.id)=(i.company_id,i.invoice_export_item_id)
    where i.company_id=$1 order by i.customer_id`,[a.c.id])
const tasks = (a:Account) => rows(`select id,customer_id,metering_point_id,task_type,null as reason,description from customer_data_tasks where company_id=$1 and status='open'
  union all select id,customer_id,metering_point_id,task_type,metadata->>'reason' reason,description from customer_operation_tasks where company_id=$1 and status='open' order by id`, [a.c.id])

it('tillskriver inte ett decimalfel eller ett okänt fel felaktig enhet', async () => {
  const { underlayReviewReason } = await import('@/lib/billing/monthlyReview')
  const decimal = new Error('billing_exact_kwh_source_required')
  const original = 'Kontrollera leveransperiod'
  expect(underlayReviewReason('2026-11','P1',[{unit:'kWh'}],decimal)).toContain(original)
  expect(underlayReviewReason('2026-11','P1',[{unit:'MWh'}],new Error('unknown'))).toContain(original)
})

it.each(principals.slice(1,3))('behåller normala kundens faktura en gång trots två avvikelser i $key', async company => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  const good = await chain.switchIn(company)
  const bad = await chain.switchIn(company,'extra')
  const other = await chain.switchIn(company,'unplanned')
  for (const account of [good,bad,other]) await chain.activate(account)

  let repeat!: () => Promise<number>
  await chain.readings(good,day,24,{capture: fn => { repeat=fn }})
  const source = () => rows(`select id,source_message_id,period_start,period_end,quantity_kwh::text,unit from normalized_metering_values
    where company_id=$1 and customer_id=$2 and revision_status='current' order by period_start`,[company.id,good.customer])
  const original = await source()
  const before = await tasks(good)
  await repeat()
  expect(await source()).toEqual(original)
  expect(await tasks(good)).toEqual(before)
  expect(await rows(`select count(*)::int hours, sum(quantity_kwh)::int kwh from normalized_metering_values
    where company_id=$1 and customer_id=$2 and revision_status='current'`,[company.id,good.customer]))
    .toEqual([{hours:24,kwh:24*company.n}])
  if (company.n === 2) {
    // Inga värden alls hos den ena kunden. Hos den andra överstiger varje timme hela årsprognosen.
    await stack.db().transaction(async tx => {
      await tx.exec('set local session_replication_role=replica')
      await tx.query('update metering_points set estimated_annual_consumption_kwh=2000 where company_id=$1 and id=$2',[company.id,other.pointId])
    })
    await measure(other,3000)
  } else {
    await measure(bad,-1)
    await chain.readings(other,day)
    // Enhetsfel i lagringen efter ett riktigt E66. Underlaget måste fortfarande avvisa raden.
    await stack.db().transaction(async tx => {
      await tx.exec('set local session_replication_role=replica')
      await tx.query("update normalized_metering_values set unit='MWh' where company_id=$1 and customer_id=$2",[company.id,other.customer])
    })
  }
  const result = await month(good)
  expect(result).toMatchObject({prepared:1,failed:0})
  const review = await tasks(good)
  const consumption = (a:Account,reason:string) => expect.objectContaining({customer_id:a.customer,
    metering_point_id:a.pointId,task_type:'billing_consumption_review',reason})
  const contact = (text:string) => expect.objectContaining({customer_id:bad.customer,metering_point_id:bad.pointId,
    task_type:'contact_grid_owner',description:expect.stringContaining(text)})
  const expected = company.n === 2 ? [
    contact('Begär mätvärden för 2026-11'),contact('Mätvärdeshistorik saknas'),consumption(other,'annual_limit'),
  ] : [
    consumption(bad,'negative_day'),expect.objectContaining({customer_id:other.customer,metering_point_id:other.pointId,
      task_type:'invoice_review_required',description:expect.stringContaining('kräver mätvärden i kWh. Kontrollera enheten')}),
  ]
  expect(review).toHaveLength(expected.length)
  expect(review).toEqual(expect.arrayContaining(expected))
  const firstDraft = await drafts(good)
  expect(firstDraft).toMatchObject([{customer_id:good.customer,customer_contract_id:good.contract,kwh:24*company.n,
    gross:24*company.n*(100+20*company.n)*1.25,status:'draft',sent_at:null}])
  await repeat()
  expect(await tasks(good)).toEqual(review)
  expect(await drafts(good)).toEqual(firstDraft)
  // Ge varje körning en egen starttid så att månadsvakten kan ordna dem.
  vi.setSystemTime(new Date('2026-12-10T10:05:00+01:00'))
  expect(await month(good)).toMatchObject({prepared:0,failed:0})
  expect(await tasks(good)).toEqual(review)
  expect(await drafts(good)).toEqual(firstDraft)
  vi.setSystemTime(new Date('2026-12-11T10:00:00+01:00'))
  const rerun = await month(good)
  expect(rerun,JSON.stringify(rerun).slice(0,250)).toMatchObject({prepared:0,failed:0})
  const next = await tasks(good)
  if (company.n === 2) {
    // Den elfte öppnar uppskattningsregeln ett eget påminnelsesteg för den saknade leveransen.
    expect(next).toHaveLength(review.length + 1)
    expect(next).toEqual(expect.arrayContaining([...review,expect.objectContaining({customer_id:bad.customer,
      metering_point_id:bad.pointId,task_type:'metering_reminder_required',description:expect.stringContaining('2026-11')})]))
  } else expect(next).toEqual(review)
  expect(await drafts(good)).toEqual(firstDraft)
  vi.setSystemTime(new Date('2026-12-12T10:00:00+01:00'))
  expect(await month(good)).toMatchObject({prepared:0,failed:0})
  expect(await tasks(good)).toEqual(next)
  expect(await source()).toEqual(original)
  expect(await drafts(good)).toEqual(firstDraft)
}, 300_000)

it('rättelse efter fakturautkast ger ett enda ärende och hindrar inte nästa kund', async () => {
  const company = principals[3]
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  stack.signIn(company.actor,company.id)
  const corrected = await chain.switchIn(company)
  const period = await chain.activate(corrected)
  await chain.readings(corrected,day)
  await chain.invoice(corrected,'2026-11',period,24)
  const [original] = await drafts(corrected)
  expect(original).toMatchObject({customer_id:corrected.customer,customer_contract_id:corrected.contract,
    kwh:96,gross:21600,status:'draft',sent_at:null})
  vi.setSystemTime(new Date('2026-12-12T10:00:00+01:00'))
  let repeat!: () => Promise<number>
  await chain.readings({...corrected,c:{...company,n:company.n-1}},day,24,{capture:fn=>{ repeat=fn }})
  const pending = () => rows(`select t.customer_id, t.metering_point_id, u.supply_period_id from customer_operation_tasks t
    join billing_underlays u on u.company_id=t.company_id and u.id::text=t.metadata->>'billingUnderlayId'
    where t.company_id=$1 and t.task_type='billing_underlay_correction_review' and t.status='open'`, [company.id])
  const expected = [{customer_id:corrected.customer,metering_point_id:corrected.pointId,supply_period_id:period}]
  expect(await pending()).toEqual(expected)
  const task = await tasks(corrected)
  await repeat()
  expect(await pending()).toEqual(expected)
  expect(await tasks(corrected)).toEqual(task)
  expect(await rows(`select count(*)::int hours, sum(quantity_kwh)::int kwh from normalized_metering_values
    where company_id=$1 and customer_id=$2 and revision_status='current'`,[company.id,corrected.customer]))
    .toEqual([{hours:24,kwh:24*(company.n-1)}])
  const good = await chain.switchIn(company,'extra')
  await chain.activate(good)
  await chain.readings(good,day)
  const result = await month(good)
  expect(result).toMatchObject({prepared:1,failed:0})
  expect(await tasks(good)).toEqual(task)
  expect(task).toMatchObject([{customer_id:corrected.customer,metering_point_id:corrected.pointId,
    task_type:'billing_underlay_correction_review',reason:'invoiced'}])
  expect(await pending()).toEqual(expected)
  expect(await drafts(good)).toHaveLength(2)
  expect(await drafts(good)).toEqual(expect.arrayContaining([original,{id:expect.any(String),customer_id:good.customer,customer_contract_id:good.contract,
    kwh:24*company.n,gross:24*company.n*(100+20*company.n)*1.25,status:'draft',sent_at:null}]))
}, 300_000)
