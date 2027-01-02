// 109. Ett leveransår från bekräftat byte till avslut och slutfaktura i två bolag.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import oracle from '../quality/vaga-20270114/facit.json'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { smtpEnvironment } from './helpers/supplyReceptionStack'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const finance = randomUUID()
const clock = (day: string) => vi.setSystemTime(new Date(day + 'T09:00:00Z'))
const period = (month: number) => '2028-' + String(month).padStart(2,'0')
const stack = createNativeRestStack()
const chain = agentChain(stack,{start:'2028-01-01',end:'2029-01-01',guide27:true})
// Hjälparen använder startdagen även som meddelandedatum i Z05.
const ending = agentChain(stack,{start:'2028-12-31',end:'2029-01-01',guide27:true})
const accounts = new Map<string,Awaited<ReturnType<typeof chain.switchIn>>>()
type Customer = { i: number; c: string; u: string; actor: string; sp: string; ct: string }
let db: ReturnType<typeof stack.db>
const rows = async <T = Record<string,unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
async function seed(sql: string, params: unknown[]) {
  await db.exec('set session_replication_role=replica')
  try { await db.query(sql,params) } finally { await db.exec('set session_replication_role=origin') }
}
async function service<T>(sql: string, params: unknown[]): Promise<T> {
  return db.transaction(async tx => {
    await tx.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',true); set local role service_role`)
    return (await tx.query<{r:T}>(sql,params)).rows[0].r
  })
}

beforeAll(async () => {
  for (const [k,v] of Object.entries(smtpEnvironment)) vi.stubEnv(k,v)
  let installed = Date.parse('2027-11-20T08:00:00Z')
  const timer = vi.spyOn(Date,'now').mockImplementation(() => ++installed)
  try { await chain.start({journey:true}) } finally { timer.mockRestore() }
  db = stack.db()
  // Registerraderna för 27.A saknas i schemaexporten. 26.A har kedjan redan lagt in.
  const registry = readMigration('20270120510000_prodat_27a_registry.sql')
  await db.exec(registry.match(/DO \$register\$[\s\S]*?END \$register\$;/)![0])
  await db.exec(readMigration('20270120574201_prodat_profile_coverage.sql'))
  await installJourneyMigrations(db)
  vi.useFakeTimers({toFake:['Date']})
  clock('2027-12-01')
  // Den privata funktionen saknas i schemaexporten. Använd samma version som vid avtalskontrollen.
  const snapshot = readMigration('20260819070622_pr164_review_remediation_v2.sql')
  await db.exec(snapshot.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await db.exec(`create temp table cohort(i int,c uuid,u uuid,actor uuid,pt uuid,site uuid,ct uuid,sp uuid,pr uuid,point text,price int);
    alter table public.normalized_metering_values enable always trigger billing_source_correction_journal;
    alter table gridex_billing_source.correction_journal enable always trigger open_correction_task;`)
  for (const [index,company] of principals.slice(1,3).entries()) {
    const a = await chain.switchIn(company)
    accounts.set(company.id,a)
    await db.query('insert into cohort values ($1,$2,$3,$4,$5,$6,$7,null,$8,$9,$10)',
      [index+1,company.id,a.customer,company.actor,a.pointId,a.site,a.contract,a.price,a.point,100+20*company.n])
  }
  await db.exec(`set session_replication_role=replica;
    insert into auth.users(id,email,email_confirmed_at) values('${finance}','economy@example.invalid',now());
    insert into user_profiles(id,user_status) values('${finance}','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      select c,'${finance}','member','active',true,now() from cohort;
    insert into permissions(key,name) values('billing_underlay.export','Underlag'), ('billing_adjustment.full_credit_decide','Kredit'),
      ('pricing.write','Pris'), ('documents.write','Dokument') on conflict do nothing;
    insert into user_permissions(company_id,user_id,permission_id,permission_key)
      select c,case key when 'billing_adjustment.full_credit_decide' then '${finance}'::uuid else actor end,p.id,p.key
      from cohort cross join permissions p where key in ('billing_underlay.export','billing_adjustment.full_credit_decide','pricing.write','documents.write');
    update companies a set billing_automation_enabled=true,invoice_export_enabled=true,invoice_export_target_system='nordfin',
      billing_provider_environment='test',org_number='559999999'||i,billing_settings=
        jsonb_build_object('payment_terms',jsonb_build_object('due_days',30),'invoice_profile',
          jsonb_build_object('id','a','status','active','distribution_method','customer_choice','ocr_policy','invoice_number','payment_reference_policy','ocr',
            'consolidation',jsonb_build_object('issuer_company_id',c,'environment','test','issuer_series_key','nordfin_issuer_test','issue_authority','internal_issuer')))
      from cohort where a.id=c;
    insert into company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata)
      select c,'nordfin_issuer_test','OWN',100009,9,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',c,'environment','test')) from cohort;
    insert into company_fiscal_year_ends(company_id,fiscal_year_end,decided_by) select c,'2027-12-31',actor from cohort;
    update billing_provider_connections set provider='nordfin', settings='{"client_id":"48"}'
      where company_id in (select c from cohort) and provider='file_export' and environment='test';
    update contract_price_snapshots a set snapshot_quality='canonical',snapshot_hash=encode(sha256(convert_to(snapshot_json::text,'UTF8')),'hex'),
      price_components_snapshot='[]'::jsonb from cohort where a.id=pr;
    update customer_contracts a set signature_snapshot=jsonb_build_object(
      'schema','gridex_online_contract_signature_v1','signature_request_id',gen_random_uuid(),
      'company_id',a.company_id,'customer_id',a.customer_id,'contract_id',a.id,'contract_price_snapshot_id',s.id,
      'price_plan_version_id',s.price_plan_version_id,'pricing_snapshot_sha256',s.snapshot_hash)
      from contract_price_snapshots s where a.contract_price_snapshot_id=s.id and a.id in (select ct from cohort);
    update customer_contracts set signature_snapshot_sha256=encode(sha256(convert_to(signature_snapshot::text,'UTF8')),'hex')
      where id in (select ct from cohort);
    insert into customer_contract_signature_requests(id,company_id,customer_id,customer_contract_id,token_hash,recipient_email,created_at,expires_at,used_at,metadata)
      select (signature_snapshot->>'signature_request_id')::uuid,company_id,customer_id,id,signature_snapshot_sha256,invoice_email,
        '2027-11-30','2027-12-03',signed_at,signature_snapshot from customer_contracts where id in(select ct from cohort);
    insert into customer_contract_evidence(company_id,customer_contract_id,evidence_type,evidence_snapshot,evidence_sha256,captured_at)
      select company_id,id,'online_acceptance',signature_snapshot,signature_snapshot_sha256,signed_at from customer_contracts where id in(select ct from cohort);
    set session_replication_role=origin;`)
  clock('2028-01-01')
  for (const a of accounts.values()) {
    const supply = await chain.activate(a)
    await db.query('update cohort set sp=$1 where c=$2',[supply,a.c.id])
  }
  expect(await rows(`select i,s.status,z.message_code from cohort t
    join customer_supply_periods s on (s.company_id,s.id,s.contract_id)=(t.c,t.sp,t.ct)
    join ediel_messages z on (z.company_id,z.id)=(t.c,s.source_message_id)
    where s.market_start_at='2028-01-01 00:00+01' order by i`))
    .toEqual([1,2].map(i=>({i,status:'active',message_code:'Z04'})))
  // Samma gräns som i billingUnderlayFixture för godkända timvärden. Leveransens källa och
  // avslut kontrolleras av ordinarie funktioner från Z04 respektive Z05.
  await db.exec(`create temp table rates as select c,u,sp,pr,0 n,price ore from cohort;
    insert into rates select c,u,sp,null,1,price+16 from cohort;
    create or replace function gridex_utilts_binding.stored_contract_v1(p_company uuid, p_source uuid, p_transaction text) returns jsonb language sql as
      $f$ select contract from gridex_utilts_binding.contracts where (company_id, source_message_id, transaction_id) = (p_company, p_source, p_transaction) $f$;
    create or replace function gridex_billing_source.bases_v1(p_company uuid, p_values uuid[], p_precision boolean, p_capture boolean) returns jsonb language sql as
      $f$ select coalesce(jsonb_agg(jsonb_build_object('b', jsonb_build_object('qualified', true, 'quality', null, 'qualityEstablished', true, 'productCode', n.product_code, 'registerCode', n.register_code,
        'version', 1, 'reason', null, 'normalizedValueId', n.id, 'sourceMessageId', n.source_message_id, 'quantityType', '136',
        'quantityKwh', gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))) order by v.i), '[]') from unnest(p_values) with ordinality v(id, i) join public.normalized_metering_values n on n.id = v.id $f$;`)
}, 300_000)

afterAll(async () => {
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(delivery).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

async function measure(month: number) {
  // Månadsgränser följer svensk normaltid enligt Ediel. Kontroll av lokala dygn görs i verifyYear.
  await db.exec(`create temp table readings as select *,gen_random_uuid() msg,
      gridex_received_sources.billing_supply_basis_v1(c,sp,
        make_date(2028,${month},1)::timestamp at time zone interval '+01:00',
        (make_date(2028,${month},1)+interval '1 month') at time zone interval '+01:00') supply_basis from cohort;
    set session_replication_role=replica;
    insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload,message_received_at)
      select msg,c,'inbound','UTILTS','E66','test','UNH+1+UTILTS:D:02B:UN:E5SE5A''BGM+E66+1+9+AB''IDE+24+TX1''LOC+172+'||point||'::9''CCI+++E02::260''CAV+E01::260''CCI+++E12::260''CAV+E17::260''SEQ++1''UNT+9+1''',now() from readings;
    create temp table vals as select *,gen_random_uuid() mid,gen_random_uuid() nid,
      t a,t+interval '1 hour' b,i*1.25 kwh
      from readings cross join generate_series(make_date(2028,${month},1)::timestamp at time zone interval '+01:00',
        (make_date(2028,${month},1)+interval '1 month') at time zone interval '+01:00' - interval '1 hour', interval '1 hour') t;
    insert into metering_values(id,company_id,customer_id,metering_point_id,value_kwh,period_start,period_end,read_at,canonical_dedupe_key,source_message_id,source_transaction_id)
      select mid,c,u,pt,kwh,a,b,b,mid::text,msg,msg::text from vals;
    insert into normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction,billing_gate_snapshot)
      select nid,c,u,site,pt,sp,a,b,kwh,'ediel_utilts',msg,mid,'billable','eligible','8716867000030',msg::text||'|','consumption',
      jsonb_build_object('status','eligible','source_message_id',msg,'contract_id',ct,
        'normalized_metering_value_id',nid,'supply_source_basis',supply_basis) from vals;
    insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
      select c,mid,nid,msg,'TX1' from vals;
    drop table vals,readings;
    set session_replication_role=origin;
    -- PGlite saknar automatisk bakgrundsanalys när provet fyller ett helt år.
    analyze normalized_metering_values;
    analyze metering_values;
    analyze metering_value_sources;
    analyze billing_underlay_items;`)
}

const costs = '(total_kwh*1000)::int wh,(amount_ex_vat*100)::int net,(vat_amount*100)::int vat,(amount_inc_vat*100)::int gross'
async function otherInvoices(own:Customer) {
  return rows(`select i.id, i.status, i.invoice_number, i.total_kwh, i.amount_inc_vat, i.billing_underlay_id, n.id credit
    from customer_invoices i left join gridex_invoice_groups.single_credit_notes n
      on n.company_id=i.company_id and n.original_invoice_id=i.id
    where i.company_id<>$1 order by i.id,n.id`,[own.c])
}

async function issue(who: Customer, month: number, replacement=false) {
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  const { readInvoiceApprovalSelection } = await import('@/lib/billing/invoiceApprovalSelection')
  const { approveAndSendReadyInvoicesForMonth } = await import('@/lib/billing/invoiceApprovedDispatch')
  const other = await otherInvoices(who)
  const input = {companyId:who.c, billingMonth:period(month), actorUserId:who.actor}
  const run = await runMonthlyBillingAutomationForCompany(replacement ? input : {companyId:who.c, actorUserId:who.actor})
  expect(run,JSON.stringify(run).slice(0,2200)).toMatchObject({billingMonth:period(month),prepared:1,failed:0,blocked:0})
  const expectedPath = {provider:'nordfin',environment:'test'} as const
  const selection = await readInvoiceApprovalSelection({...input,...expectedPath})
  expect(selection.entries).toHaveLength(1)
  const approved = await approveAndSendReadyInvoicesForMonth({...input,reviewedSelectionSha256:selection.sha256,expectedPath})
  expect(approved,JSON.stringify(approved)).toMatchObject({approved:1,failed:0,sent:0,approveOnly:true})
  const entry = selection.entries[0]
  const number = () => service<{issued:{invoiceNumber:string}[];existing:unknown[]}>(
    "select gridex_issue_nordfin_invoice_numbers_v1($1,'test',$2,$3) r",[who.c,[entry.invoiceExportItemId],who.actor])
  const first = await number()
  expect(first.issued).toHaveLength(1)
  expect(await number()).toEqual({issued:[],existing:first.issued})
  const expected = oracle[who.i-1]
  const {hours,price,...amount} = expected.months[month-1]
  const saved = await rows(`select ${costs} from customer_invoices where company_id=$1 and customer_id=$2 and id=$3 and invoice_number=$4`,
    [who.c,who.u,entry.customerInvoiceId,first.issued[0].invoiceNumber])
  expect(saved).toEqual([replacement ? expected.corrected : amount])
  expect(await rows(`select count(distinct x.period_start)::int hours,count(distinct v.id)::int sources,r.ore as price
    from customer_invoices i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
    join rates r on (r.c,r.u,r.sp,r.pr)=(u.company_id,u.customer_id,u.supply_period_id,u.contract_price_snapshot_id)
    join billing_underlay_items x on (x.company_id,x.billing_underlay_id)=(u.company_id,u.id)
    join normalized_metering_values v on (v.company_id,v.id)=(u.company_id,x.source_normalized_metering_value_id)
    where i.id=$1 and u.underlay_year=2028 and u.underlay_month=$2 group by r.ore`,[entry.customerInvoiceId,month]))
    .toEqual([{hours,sources:hours,price}])
  // Yttre kvittens på den numrerade fakturan. Inga belopp, rader eller nummer skapas av provet.
  await seed("update customer_invoices set status='sent',issued_at=$3 where company_id=$1 and id=$2 and status='draft'",
    [who.c,entry.customerInvoiceId,new Date().toISOString()])
  await seed("update invoice_export_items set status='sent',sent_at=$3 where company_id=$1 and id=$2 and status='pending'",
    [who.c,entry.invoiceExportItemId,new Date().toISOString()])
  expect((await readInvoiceApprovalSelection({...input,...expectedPath})).entries).toEqual([])
  expect(await otherInvoices(who)).toEqual(other)
  return entry.customerInvoiceId
}

async function priceChange(owners: Customer[]) {
  const { registerTermsChangeNotice } = await import('@/lib/customer-legal/termsChange')
  clock('2028-01-01')
  for (const own of owners) {
    const input = {
      companyId: own.c, contractId: own.ct, actorUserId: own.actor, channel: 'post' as const,
      noticeSentOn: '2028-01-01', effectiveOn: '2028-03-01', reason: 'Inköpspriset ökar. Nytt pris från mars.',
      terminationRightStated: true, noticeReference: 'VARSEL-' + own.i,
    }
    await expect(registerTermsChangeNotice({...input,effectiveOn:'2028-02-29'})).rejects.toThrow('for_kort_framforhallning')
    await expect(registerTermsChangeNotice({...input,companyId:owners.find(x=>x!==own)!.c})).rejects.toThrow('terms_change_contract_not_found')
    const notice = await registerTermsChangeNotice(input)
    expect(await rows(`select id from customer_legal_records where company_id=$1 and customer_id=$2 and contract_id=$3
      and kind='terms_change_notice' and occurred_on='2028-01-01' and due_by='2028-03-01' and details->>'terminationRightStated'='true'`,
      [own.c,own.u,own.ct])).toEqual([{id:notice}])
    const scope = [own.c, own.actor, own.u, own.ct]
    const doc = await service<{documentId:string; documentSha256:string}>(
      'select gridex_archive_test_contract_price_addendum_v1($1,$2,$3,$4,$5,$6) r',
      [...scope,randomUUID(),Buffer.from('%PDF-1.7 synthetic test price ' + own.i).toString('base64')])
    const review = await service<{reviewSha256:string}>(
      'select gridex_review_test_contract_price_addendum_v1($1,$2,$3,$4,$5,$6,$7) r',
      [...scope,doc.documentId,doc.documentSha256,JSON.stringify({
        kind:'staff_manually_verified_signed_addendum_v1',signedOn:'2028-01-01',effectiveOn:'2028-03-01',
        supplierSignerEvidence:'supplier',customerSignerEvidence:'customer',priceOrePerKwh:own.i===1?'156':'176',
      })])
    const activate = () => service<{priceSnapshotId:string; effectiveAt:string}>(
      'select gridex_activate_test_contract_price_addendum_v1($1,$2,$3,$4,$5,$6) r',
      [...scope,doc.documentId,review.reviewSha256])
    const applied = await activate()
    expect(applied).toMatchObject({kind:'applied',existing:false})
    expect(new Date(applied.effectiveAt).toISOString()).toBe('2028-02-29T23:00:00.000Z')
    expect(await activate()).toEqual({...applied,existing:true})
    // Bara provets uppslagstabell ändras. Den nya prisversionen är skapad av ordinarie provflöde.
    await db.query('update rates set pr=$1 where c=$2 and n=1',[applied.priceSnapshotId,own.c])
  }
}
async function move(own:Customer) {
  const end = '2028-12-31'
  clock(end)
  await service("select gridex_close_customer_lifecycle_v1($1,$2,$3,'move_out',$4,'Utflytt','Anmäld flytt',true) r",[own.c,own.u,own.actor,end])
  expect(await rows(`select u.status customer, a.status contract, s.end_date::text last, p.status point
    from customers u join customer_contracts a on a.company_id=u.company_id and a.customer_id=u.id
    join customer_supply_periods s on s.contract_id=a.id and s.company_id=a.company_id
    join metering_points p on p.id=s.metering_point_id and p.company_id=s.company_id
    where u.company_id=$1 and u.id=$2`,[own.c,own.u]))
    .toEqual([{customer:'moved',contract:'terminated',last:end,point:'closed'}])
  expect(await rows(`select status from customer_operation_tasks where company_id=$1 and customer_id=$2 and task_type='move_out_confirmation_pending'`,
    [own.c,own.u])).toEqual([{status:'open'}])
}
async function correct(own:Customer, original:string) {
  // Bara ett av 696 timvärden byts. Journalen och uppgiften är ordinarie databastriggrar.
  const other = await otherInvoices(own)
  const source = randomUUID(), value = randomUUID(), normalized = randomUUID()
  const [prior] = await rows<{id:string; meter:string; msg:string}>(`select id,source_metering_value_id meter,source_message_id msg
    from normalized_metering_values where company_id=$1 and customer_id=$2 and period_start='2028-02-29 12:00+01' and revision_status='current'`,
    [own.c,own.u])
  const kwh = own.i===1 ? 3.5 : 1
  await seed(`insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload,message_received_at)
    select $1,company_id,direction,message_family,message_code,environment,replace(raw_payload,'TX1','TX2'),now()
    from ediel_messages where company_id=$2 and id=$3`,[source,own.c,prior.msg])
  await seed("update metering_values set is_current=false,revision_status='replaced' where company_id=$1 and id=$2",[own.c,prior.meter])
  await seed("update normalized_metering_values set revision_status='replaced' where company_id=$1 and id=$2",[own.c,prior.id])
  await seed(`insert into metering_values(id,company_id,customer_id,metering_point_id,value_kwh,period_start,period_end,read_at,canonical_dedupe_key,source_message_id,source_transaction_id)
    select $1,company_id,customer_id,metering_point_id,$2,period_start,period_end,read_at,canonical_dedupe_key,$3::uuid,$3::uuid::text
    from metering_values where company_id=$4 and id=$5`,[value,kwh,source,own.c,prior.meter])
  await seed(`insert into normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,previous_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction,billing_gate_snapshot)
    select $1,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,$2,source_type,$3::uuid,$4,source_metering_value_id,
      'billable','eligible',product_code,$3::uuid::text||'|',direction,'{"status":"eligible"}' from normalized_metering_values where company_id=$5 and id=$6`,
    [normalized,kwh,source,value,own.c,prior.id])
  await seed(`insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
    values ($1,$2,$3,$4,'TX2')`,[own.c,value,normalized,source])
  const tasks = await rows<{id:string}>(`select t.id from customer_operation_tasks t join customer_invoices i on i.company_id=t.company_id
    and i.customer_id=t.customer_id and t.metadata->>'billingUnderlayId'=i.billing_underlay_id::text
    where t.company_id=$1 and t.customer_id=$2 and i.id=$3 and t.task_type='billing_underlay_correction_review' and t.status='open'`,[own.c,own.u,original])
  expect(tasks).toHaveLength(1)
  const credit = () => service<{creditNumber:string; existing:boolean}>(`select gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Rättelse av skottdagen',null) r`,
    [own.c,original,finance,'february:'+tasks[0].id])
  const receipt = await credit()
  expect(receipt).toMatchObject({existing:false,originalStatus:'credited'})
  expect(await credit()).toEqual({...receipt,existing:true})
  const decide = () => service("select gridex_decide_billing_underlay_correction_v1($1,$2,$3,'credited','Ersätt med rättat timvärde',$4) r",
    [own.c,tasks[0].id,own.actor,receipt.creditNumber])
  expect(await decide()).toMatchObject({replayed:false})
  expect(await decide()).toMatchObject({replayed:true})
  expect(await rows("select status from customer_operation_tasks where company_id=$1 and id=$2",[own.c,tasks[0].id])).toEqual([{status:'done'}])
  expect(await issue(own,2,true)).not.toBe(original)
  expect(await otherInvoices(own)).toEqual(other)
}
async function verifyYear(own:Customer) {
  // Den manuella kontrollen av slutunderlaget hör till handläggaren även efter mottagen Z05.
  expect(await rows(`select task_type,status from customer_operation_tasks where company_id=$1 and customer_id=$2
      and task_type in ('move_out_confirmation_pending','final_invoice_pending') order by task_type`,[own.c,own.u]))
    .toEqual([{task_type:'final_invoice_pending',status:'open'},{task_type:'move_out_confirmation_pending',status:'open'}])
  expect(await rows(`select (u.payload->>'billing_period_start_instant')::timestamptz='2028-12-01 00:00+01'::timestamptz starts,
      (u.payload->>'billing_period_end_instant')::timestamptz='2029-01-01 00:00+01'::timestamptz ends,
      i.issued_at::date::text issued
    from customer_invoices i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
    where i.company_id=$1 and i.customer_id=$2 and u.underlay_month=12`,[own.c,own.u]))
    .toEqual([{starts:true,ends:true,issued:'2029-01-03'}])
  const { runMonthlyBillingAutomationForCompany } = await import('@/lib/billing/monthlyAutomation')
  expect(await runMonthlyBillingAutomationForCompany({companyId:own.c,actorUserId:own.actor}))
    .toMatchObject({billingMonth:'2029-01',prepared:0,failed:0})
  expect(await rows(`select count(*)::int issued,count(distinct i.invoice_number)::int numbers,
    count(distinct u.underlay_month)::int months,count(*) filter(where i.status='credited')::int credited,
    count(*) filter(where i.status='sent')::int active
    from customer_invoices i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
    where i.company_id=$1 and i.customer_id=$2 and u.underlay_year=2028`,[own.c,own.u]))
    .toEqual([{issued:13,numbers:13,months:12,credited:1,active:12}])
  expect(await rows(`with documents as (
      select total_kwh as kwh, amount_ex_vat net, vat_amount vat, amount_inc_vat gross
      from customer_invoices where company_id=$1 and customer_id=$2
      union all select -i.total_kwh,n.amount_ex_vat,n.vat_amount,n.amount_inc_vat
        from gridex_invoice_groups.single_credit_notes n join customer_invoices i on i.company_id=n.company_id and i.id=n.original_invoice_id
        where i.company_id=$1 and i.customer_id=$2 and n.mode='full')
    select (sum(kwh)*1000)::int wh,(sum(net)*100)::int net,(sum(vat)*100)::int vat,(sum(gross)*100)::int gross from documents`,
    [own.c,own.u])).toEqual([oracle[own.i-1].total])
  expect(await rows(`select (period_start at time zone 'Europe/Stockholm')::date::text as "day",count(*)::int hours
    from normalized_metering_values where company_id=$1 and customer_id=$2 and revision_status='current'
      and (period_start at time zone 'Europe/Stockholm')::date in ('2028-02-29','2028-03-26','2028-10-29')
    group by 1 order by 1`,[own.c,own.u])).toEqual([
    {day:'2028-02-29',hours:24},{day:'2028-03-26',hours:23},{day:'2028-10-29',hours:25},
  ])
  // Den bortfallna respektive upprepade klocktimmen ska också synas på fakturornas underlag.
  expect(await rows(`select count(*) filter(where h='2028-03-26 02:00')::int spring,
      count(distinct period_start) filter(where h='2028-10-29 02:00')::int autumn
    from (select x.period_start,x.period_start at time zone 'Europe/Stockholm' h
      from customer_invoices i join billing_underlay_items x on x.company_id=i.company_id and x.billing_underlay_id=i.billing_underlay_id
      where i.company_id=$1 and i.customer_id=$2 and i.status='sent') billed`,[own.c,own.u]))
    .toEqual([{spring:0,autumn:2}])
  expect(await rows(`select count(*)::int n,count(distinct x.period_start)::int hours,count(distinct v.id)::int sources
    from customer_invoices i join billing_underlay_items x on x.company_id=i.company_id and x.billing_underlay_id=i.billing_underlay_id
      join normalized_metering_values v on v.company_id=i.company_id and v.id=x.source_normalized_metering_value_id
    where i.company_id=$1 and i.customer_id=$2 and i.status='sent' and v.customer_id=i.customer_id and v.revision_status='current'`,
    [own.c,own.u])).toEqual([{n:8784,hours:8784,sources:8784}])
}

it('skottåret 2028 i två bolag med flytt, prisvarsel och varsin bakåträttelse', async () => {
  const customers = await rows<Customer>('select * from cohort order by i')
  expect(customers).toHaveLength(2)
  const february = new Map<string,string>()
  for (let month=1;month<=12;month++) {
    if (month===1) await priceChange(customers)
    if (month===12) for (const own of customers) await move(own)
    clock(month===12?'2029-01-03':period(month+1)+'-03')
    if (month===12) for (const own of customers) {
      await ending.moveOut(accounts.get(own.c)!,own.sp)
      expect(await rows(`select s.status,z.message_code
        from customer_supply_periods s join ediel_messages z on z.company_id=s.company_id and z.id=s.source_end_message_id
        where s.company_id=$1 and s.contract_id=$2 and s.id=$3 and s.market_end_at='2029-01-01 00:00+01'`, [own.c,own.ct,own.sp]))
        .toEqual([{status:'ended',message_code:'Z05'}])
    }
    if (process.env.GRIDEX_YEAR_TRACE) console.info('Fakturerar', period(month), Math.round(performance.now()/1000), 's')
    await measure(month)
    for (const own of customers) {
      const invoice = await issue(own,month)
      if (month===2) february.set(own.c,invoice)
    }
    if (month===7) for (const own of customers) await correct(own,february.get(own.c)!)
  }
  clock('2029-02-03')
  for(const own of customers) await verifyYear(own)
}, 600_000)
