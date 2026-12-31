// r4456: 19.0, 19.0b, 15.4, NY.29, NY.54
import { applyForwardMigration } from './helpers/forwardMigration'
import { randomUUID } from 'node:crypto'
import { historicalRequestOwner } from '@/lib/ediel/utilts/e66SupplyPeriod'
import type { GridOwnerDataRequestRow } from '@/lib/cis/types'
import { productionForm } from './helpers/r443ProductionForm'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const stack = createNativeRestStack()
const chain = agentChain(stack, { start: '2026-11-30', end: '2026-12-01' })
beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  let installed = Date.parse('2026-11-20T08:00:00Z')
  const clock = vi.spyOn(Date,'now').mockImplementation(()=>++installed)
  try { await chain.start() } finally { clock.mockRestore() }
  await applyForwardMigration(stack.db(), '20270120600000_former_customer_billing_period')
  await applyForwardMigration(stack.db(), '20270120600001_e66_supply_observation')
  await applyForwardMigration(stack.db(), '20270120600002_e66_ownership_review')
  await applyForwardMigration(stack.db(), '20270120600003_e66_resolve_period_review')
  for (const file of ['20270120679285_correction_full_credit', '20270120679400_correction_task_on_finalized_underlay', '20270120680000_estimated_consumption_billing']) await applyForwardMigration(stack.db(), file)
  for (const c of productionForm.checks.filter(row => ['public.customer_operation_tasks','public.ediel_unresolved_items'].includes(row.table))) {
    await stack.db().exec(`alter table ${c.table} add constraint "r154_${c.name}" ${c.production} not valid`)
  }
}, 300000)
afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it.each(principals.slice(0,3))('slutfakturerar tidigare kund vid kundbyte på samma punkt i $key', async company => {
  vi.setSystemTime(new Date('2026-12-10T10:00:00+01:00'))
  const account = await chain.switchIn(company)
  const period = await chain.activate(account)
  await chain.moveOut(account, period)
  const db = stack.db()
  const next = randomUUID(), site = randomUUID(), contract = randomUUID(), incoming = randomUUID()
  // Only the incoming customer's registration is a fixture. The outgoing period
  // is closed by Z05 and its readings do not arrive until after the handover.
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    await tx.query("insert into customers(id,company_id,customer_type,full_name) values($1,$2,'private','Ny kund')",[next,company.id])
    await tx.query('insert into customer_sites(id,company_id,customer_id,grid_owner_id) values($1,$2,$3,$4)',[site,company.id,next,company.grid])
    // This local company has already opted in to period attribution.
    await tx.query("insert into metering_period_attribution_settings(company_id,mode) values($1,'aktiv')",[company.id])
    await tx.exec("set local session_replication_role=origin; set local role service_role")
    const result = await tx.query("select gridex_transfer_metering_point_customer_v1($1,$2,$3,$4,'2026-12-01') transfer",
      [company.id,account.pointId,next,site])
    expect(result.rows).toMatchObject([{transfer:{transferred:true,previousCustomerId:account.customer,customerId:next}}])
    await tx.exec("reset role; set local session_replication_role=replica")
    await tx.query(`insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,status,starts_at)
      values($1,$2,$3,$4,$5,'signed','2026-12-01')`,[contract,company.id,next,site,account.pointId])
    await tx.query(`insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,start_date,market_start_at)
      select $1,company_id,$2,metering_point_id,$3,$3,'active','2026-12-01',market_end_at
      from customer_supply_periods where company_id=$4 and id=$5 and market_end_at='2026-12-01 00:00+01'`,[incoming,next,contract,company.id,period])
  })
  expect((await db.query('select customer_id from customer_supply_periods where company_id=$1 and id=$2',[company.id,incoming])).rows)
    .toEqual([{customer_id:next}])
  const mixed = company.n !== 1
  const source = mixed
    ? await chain.readings(company.n===3 ? account : {...account,customer:next,site},'2026-11-30',48,{followingDayKwh:company.n+10})
    : await chain.readings(account,'2026-11-30')
  if(mixed) {
    expect((await db.query("select contract#>>'{billing,capability}' capability from gridex_utilts_binding.contracts where company_id=$1 and source_message_id=$2",[company.id,source])).rows)
      .toEqual([{capability:'skip'}])
    expect((await db.query(`select extracted_identifiers->'supplyPeriodIds' ids from ediel_unresolved_items
      where company_id=$1 and source_message_id=$2 and extracted_identifiers->>'reason'='e73_multiple_customers'`,[company.id,source])).rows)
      .toEqual([{ids:[period,incoming]}])
  }
  const request = (await db.query<GridOwnerDataRequestRow>('select * from grid_owner_data_requests where company_id=$1 and metering_point_id=$2 and request_scope=$3',[company.id,account.pointId,'billing_underlay'])).rows[0]
  const sent = {from:'2026-11-29T23:00:00.000Z',until:mixed?'2026-12-01T23:00:00.000Z':'2026-11-30T23:00:00.000Z'}
  expect(await historicalRequestOwner(company.id,account.pointId,company.grid,request,sent))
    .toMatchObject({customerId:request.customer_id,siteId:request.site_id})
  expect(await historicalRequestOwner(company.id,account.pointId,company.grid,{...request,site_id:randomUUID()},sent)).toBeNull()
  expect(await historicalRequestOwner(principals[3].id,account.pointId,company.grid,request,sent)).toBeNull()
  const history=async()=> (await db.query(`select customer_id,supply_period_id,site_id,count(*)::int hours,
      sum(quantity_kwh)::int kwh,min(period_start) first,max(period_end) last
    from normalized_metering_values where company_id=$1 and metering_point_id=$2 and source_message_id=$3
    group by 1,2,3 order by first`,[company.id,account.pointId,source])).rows
  const boundary=new Date('2026-11-30T23:00:00Z')
  expect(await history()).toEqual([
    {customer_id:account.customer,supply_period_id:period,site_id:account.site,hours:24,kwh:24*company.n,
      first:new Date('2026-11-29T23:00:00Z'),last:boundary},
    ...(mixed?[{customer_id:next,supply_period_id:incoming,site_id:site,hours:24,kwh:24*(company.n+10),
      first:boundary,last:new Date('2026-12-01T23:00:00Z')}]:[]),
  ])
  if(company.n>1) {
    await db.exec(`set role service_role;set request.jwt.claims='{"role":"service_role"}'`)
    try {
      const review = async (annual:number) => {
        await db.query('update metering_points set estimated_annual_consumption_kwh=$3 where company_id=$1 and id=$2',[company.id,account.pointId,annual])
        return (await db.query("select gridex_review_consumption_days_v1($1,$2,'2026-11-30 00:00+01','2026-12-01 00:00+01') result",[company.id,period])).rows
      }
      expect(await review(1)).toMatchObject([{result:{held:true}}])
      expect((await db.query("select customer_id,site_id from customer_operation_tasks where company_id=$1 and task_type='billing_consumption_review'",[company.id])).rows)
        .toEqual([{customer_id:account.customer,site_id:account.site}])
      expect(await review(9000)).toMatchObject([{result:{held:false}}])
    } finally {await db.exec('reset role;reset request.jwt.claims')}
  }
  await chain.invoice(account,'2026-11',period,24)
  expect((await db.query('select customer_id from customer_invoices where company_id=$1',[company.id])).rows)
    .toEqual([{customer_id:account.customer}])
  await expect(db.query('update billing_underlays set supply_period_id=$2 where company_id=$1',[company.id,incoming]))
    .rejects.toMatchObject({code:'55000', message: expect.stringContaining('billing_source_finalized_underlay')})
  // A new owner's request cannot be used to consume an interval twice.
  const sourceData=(await db.query<{contract:object,transaction_id:string}>(`select contract,transaction_id
    from gridex_utilts_binding.contracts where company_id=$1 and source_message_id=$2`,[company.id,source])).rows[0]
  const attempt = async (ordinal=0) => (await db.query(`select (public.gridex_consume_utilts_metering_v1($1,$2,$3,$6,$4,$5)).id`,
    [company.id,source,sourceData.transaction_id,company.actor,JSON.stringify(sourceData.contract),ordinal])).rows
  const issues = async () => (await db.query(`select company_id,issue_type,status from ediel_unresolved_items
    where source_message_id=$1 and extracted_identifiers->>'reason'='metering_ownership_changed'`,[source])).rows
  expect(await issues()).toEqual([])
  const before=await history()
  if(company.n===2) {
    // The new customer's hour is valid while the former customer's site no longer agrees.
    const closed=async()=> (await db.query(`select payload->>'meteringPointId' point from ediel_message_events where
      company_id=$1 and ediel_message_id=$2 and payload->>'reason'='metering_ownership_changed'
      and payload->>'result'='resolved'`,[company.id,source])).rows
    const setSiteOwner=async (owner:string|null)=>{
      await db.exec('reset role;set local session_replication_role=replica')
      expect((await db.query('update customer_sites set grid_owner_id=$3 where company_id=$1 and id=$2 returning id',
        [company.id,account.site,owner])).rows).toEqual([{id:account.site}])
      await db.exec(`set local session_replication_role=origin;set local role service_role;set local request.jwt.claims='{"role":"service_role"}'`)
    }
    await db.exec('begin')
    try {
      await setSiteOwner(null)
      expect(await attempt(0)).toEqual([{id:null}])
      const open=await issues()
      expect(open).toEqual([{company_id:company.id,issue_type:'billing_period_missing',status:'open'}])
      expect(await attempt(24)).toEqual([{id:expect.any(String)}])
      expect(await issues()).toEqual(open)
      expect(await closed()).toEqual([])
      expect(await attempt(0)).toEqual([{id:null}])
      expect(await issues()).toEqual(open)
      await setSiteOwner(company.grid)
      expect(await attempt(0)).toEqual([{id:expect.any(String)}])
      expect(await issues()).toEqual([{company_id:company.id,issue_type:'billing_period_missing',status:'resolved'}])
      expect(await closed()).toEqual([{point:account.pointId}])
      expect(await history()).toEqual(before)
    } finally {await db.exec('rollback')}
  }
  if(company.n!==2) {
    await db.transaction(async tx=>{
      await tx.exec('set local session_replication_role=replica')
      if(company.n===1) {
        await tx.query("update customer_supply_periods set status='cancelled' where company_id=$1 and id=$2",[company.id,period])
      } else {
        await tx.query("update customer_supply_periods set market_start_at='2026-11-29 00:00+01' where company_id=$1 and id=$2",[company.id,incoming])
      }
    })
  }
  await db.exec("set role service_role;set request.jwt.claims='{\"role\":\"service_role\"}'")
  try {
    if(company.n===2) await db.query('update metering_points set customer_id=$3,site_id=$4,customer_site_id=$4 where company_id=$1 and id=$2',[company.id,account.pointId,account.customer,account.site])
    expect(await attempt()).toEqual([{id:null}])
    expect(await attempt()).toEqual([{id:null}])
  } finally {await db.exec('reset role;reset request.jwt.claims')}
  expect(await issues()).toEqual([{company_id:company.id,issue_type:'billing_period_missing',status:'open'}])
  expect(await history()).toEqual(before)
},180000)

it.each(principals.slice(0,3))('kan slutföra mottagningen efter rättad period i $key',async c=>{
  vi.setSystemTime(new Date('2026-12-10T12:00:00+01:00'))
  // A separate point in the same company, and a distinct immutable E66.
  const a=await chain.switchIn(c,'unplanned')
  const id=await chain.activate(a)
  const db=stack.db()
  const seed=async (statement:string,args:unknown[])=>db.transaction(async tx=>{
    await tx.exec('set local session_replication_role=replica')
    await tx.query(statement,args)
  })
  for(const [scenario,day] of [['planned','2026-11-30'],['overlap','2026-12-01'],['logg','2026-12-02']]) {
    const other=randomUUID()
    const log=scenario==='logg', ambiguous=scenario==='overlap'
    await seed("insert into metering_period_attribution_settings(company_id,mode) values ($1,$2) on conflict (company_id) do update set mode=excluded.mode",[c.id,log?'logg':'aktiv'])
    if(!ambiguous) await seed("update customer_supply_periods set status='planned' where company_id=$1 and id=$2",[c.id,id])
    if(ambiguous || log) await seed(`insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,start_date,market_start_at,market_end_at)
      select $1,company_id,gen_random_uuid(),metering_point_id,contract_id,contract_id,$2,'2026-11-29','2026-11-29 00:00+01',$3::timestamptz
        from customer_supply_periods where company_id=$4 and id=$5`,[other,log?'ended':'active',log?'2026-11-30 00:00+01':null,c.id,id])
    // Creation belongs to the source fixture. Replay below always uses the public writer.
    const source=await chain.readings(a,day)
    const contracts=await db.query<{source:string;contract:object;transaction_id:string;series_id:string}>(`select source_message_id source,contract,transaction_id,series_id
        from gridex_utilts_binding.contracts where company_id=$1 and contract#>>'{metering,meteringPointId}'=$2 and source_message_id=$3`,[c.id,a.pointId,source])
    expect(contracts.rows).toHaveLength(1)
    const k=contracts.rows[0]
    const replay=async(first=0,last=23)=>db.transaction(async tx=>{
      await tx.exec(`set local role service_role;set local request.jwt.claims='{"role":"service_role"}'`)
      return (await tx.query<{n:number}>(`select count((public.gridex_consume_utilts_metering_v1($1,$2,$3,i,$4,$5)).id)::int n from generate_series($6::int,$7::int)i`,
        [c.id,k.source,k.transaction_id,c.actor,JSON.stringify(k.contract),first,last])).rows[0].n
    })
    const counts=()=>db.query(`select customer_id,supply_period_id,count(*)::int hours from normalized_metering_values
      where company_id=$1 and source_message_id=$2 group by 1,2`,[c.id,k.source]).then(r=>r.rows)
    const reviews=async()=> (await db.query<{id:string;status:string;resolved:boolean}>(`select id,status,resolved_at is not null resolved
      from ediel_unresolved_items where company_id=$1 and source_message_id=$2 and issue_type='billing_period_missing'
      and extracted_identifiers->>'reason'='metering_ownership_changed' order by created_at,id`,[c.id,source])).rows
    const history=async()=> (await db.query(`select payload->>'reviewId' review, payload->>'meteringPointId' point,
      created_by actor from ediel_message_events where company_id=$1 and ediel_message_id=$2 and event_status='success'
      and payload->>'reason'='metering_ownership_changed' and payload->>'result'='resolved'`,[c.id,source])).rows
    const initial=await reviews()
    expect(initial).toEqual([{id:expect.any(String),status:'open',resolved:false}])
    const unrelated=async()=> (await db.query(`select id,company_id,status,resolved_at,updated_at from ediel_unresolved_items
      where id<>$1 and issue_type='billing_period_missing' order by id`,[initial[0].id])).rows
    const before=await unrelated()
    if(!log) {
      expect(await replay()).toBe(24)
      expect(await counts()).toEqual([{customer_id:null,supply_period_id:null,hours:24}])
      expect((await db.query("select count(*)::int n from normalized_metering_values where company_id=$1 and source_message_id=$2 and status='quarantined' and billing_gate_status='blocked'",[c.id,k.source])).rows).toEqual([{n:24}])
      if(!ambiguous) {
        // Bara 23 av de 24 timmarna har täckning. Den sista saknar alltjämt en ägare.
        await seed("update customer_supply_periods set status='active',market_end_at='2026-11-30 23:00+01' where company_id=$1 and id=$2",[c.id,id])
        await db.query("select gridex_release_metering_quarantine_v1($1,$2)",[c.id,a.pointId])
        expect(await replay(0,22)).toBe(23)
        expect((await db.query(`select count(*)::int n from normalized_metering_values where company_id=$1
          and metering_point_id=$2 and source_message_id=$3 and status='quarantined'`,[c.id,a.pointId,source])).rows).toEqual([{n:1}])
        expect(await reviews()).toEqual(initial)
        expect(await history()).toEqual([])
        await seed('update customer_supply_periods set market_end_at=null where company_id=$1 and id=$2',[c.id,id])
      } else await seed("update customer_supply_periods set status='cancelled' where company_id=$1 and id=$2",[c.id,other])
      await db.query("select gridex_release_metering_quarantine_v1($1,$2)",[c.id,a.pointId])
      // Frisläppning och en lyckad omläsning av en tidigare timme räcker inte.
      expect(await replay(0,0)).toBe(1)
      expect(await reviews()).toEqual(initial)
      expect(await history()).toEqual([])
    }
    expect(await replay()).toBe(24)
    expect(await replay()).toBe(24)
    expect(await counts()).toEqual([{customer_id:a.customer,supply_period_id:log?null:id,hours:24}])
    expect(await unrelated()).toEqual(before)
    if(log) {
      expect(await reviews()).toEqual(initial)
      expect(await history()).toEqual([])
    }
    if(!log) {
      expect(await reviews()).toEqual([{id:initial[0].id,status:'resolved',resolved:true}])
      expect(await history()).toEqual([{review:initial[0].id,point:a.pointId,actor:c.actor}])
      expect((await db.query(`select count(*)::int n from gridex_utilts_binding.e66_period_owners where series_id=$1 and company_id=$2 and assignment->>'periodId'=$3`,[k.series_id,c.id,id])).rows).toEqual([{n:24}])
      const replacement=randomUUID()
      await seed('update customer_supply_periods set id=$3 where company_id=$1 and id=$2',[c.id,id,replacement])
      expect(await replay()).toBe(0)
      const again=(await reviews()).filter(row=>row.status==='open')
      expect(again).toEqual([{id:expect.any(String),status:'open',resolved:false}])
      await seed('update customer_supply_periods set id=$3 where company_id=$1 and id=$2',[c.id,replacement,id])
      const evidence=async()=> (await db.query<{
        receipt:{source_link_id:string;normalized_id:string;value_id:string};source_line_reference:string|null;quantity_kwh:string;value_kwh:string
      }>(`select to_jsonb(r) receipt,l.source_line_reference,n.quantity_kwh,m.value_kwh
        from gridex_utilts_binding.metering_application_receipts r
        join metering_value_sources l on (l.company_id,l.id)=(r.company_id,r.source_link_id)
        join normalized_metering_values n on (n.company_id,n.id)=(r.company_id,r.normalized_id)
        join metering_values m on (m.company_id,m.id)=(r.company_id,r.value_id)
        where r.company_id=$1 and r.source_message_id=$2 order by r.observation_ordinal`,[c.id,source])).rows
      const original=await evidence()
      expect(original).toHaveLength(24)
      if(!ambiguous) {
        // A single valid hour must not close a review when the last hour no longer replays.
        const link=c.n===1
        const change=link
          ? 'update metering_value_sources set source_line_reference=$1 where id=$2 and company_id=$3'
          : 'update normalized_metering_values set quantity_kwh=$1 where id=$2 and company_id=$3'
        const last=original[23]
        const target=link?last.receipt.source_link_id:last.receipt.normalized_id
        await seed(change,[link?'changed':Number(last.quantity_kwh)+1,target,c.id])
        expect(await replay(0,0)).toBe(1)
        await expect(replay(23,23)).rejects.toMatchObject({message:link?'utilts_consumption_application_receipt_conflict':'utilts_consumption_existing_normalized_conflict'})
        expect((await reviews()).filter(row=>row.status==='open')).toEqual(again)
        expect(await history()).toEqual([{review:initial[0].id,point:a.pointId,actor:c.actor}])
        await seed(change,[link?last.source_line_reference:last.quantity_kwh,target,c.id])
      } else {
        const last=original[23]
        const change='update metering_values set value_kwh=$1 where id=$2 and company_id=$3'
        await seed(change,[Number(last.value_kwh)+1,last.receipt.value_id,c.id])
        expect(await replay(0,0)).toBe(1)
        expect((await reviews()).filter(row=>row.status==='open')).toEqual(again)
        expect(await history()).toEqual([{review:initial[0].id,point:a.pointId,actor:c.actor}])
        await seed(change,[last.value_kwh,last.receipt.value_id,c.id])
      }
      expect(await replay()).toBe(24)
      expect(await evidence()).toEqual(original)
      expect((await reviews()).filter(row=>row.status==='open')).toEqual([])
      expect(await history()).toHaveLength(2)
      expect(await history()).toContainEqual({review:again[0].id,point:a.pointId,actor:c.actor})
    }
  }
},240000)
