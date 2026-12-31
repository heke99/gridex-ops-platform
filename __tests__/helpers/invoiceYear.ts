// r4456: 18.6. Accepted source and verified supply boundary as in billingUnderlayFixture.
import { ACTOR, bootUnderlayDatabase, db } from './billingUnderlayFixture'
import { applyForwardMigration } from './forwardMigration'
import { applyProductionOffset } from './productionOffsetMigrations'
import { readMigration } from './canonicalPgliteSchema'
import { createNativeRestStack } from './nativeRestStack'
import * as canonical from './fullCanonicalSchemaDatabase'
import { vi } from 'vitest'

export const stack = createNativeRestStack()
export async function setupYear() {
  await bootUnderlayDatabase()
  // Use one database for both the SQL fixture and the in-process REST adapter.
  const instance = vi.spyOn(canonical, 'createFullCanonicalDatabase').mockResolvedValueOnce(db)
  try { await stack.start() } finally { instance.mockRestore() }
  for (const migration of [
    '20261231400000_billing_underlay_items_expand_once',
    '20270120000001_billing_month_preparation_guard',
    '20270120000003_monthly_billing_lease',
    '20270120170000_metering_permission_locks',
    '20270120170001_metering_locked_reads',
    '20270120578001_consumption_day_review',
    '20270120679400_correction_task_on_finalized_underlay',
    '20270120680500_billing_month_same_clock_after_end', '20270120680501_portal_month_same_clock_after_end',
    '20270120680510_estimated_consumption_billing',
  ]) await applyForwardMigration(db,migration)
  await applyProductionOffset(db)
  for (const file of ['20261001012305_ediel_customer_record_class_retention.sql','20261001071000_ediel_invoice_file_copy_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_catalog[\s\S]*?;$/m)![0])
  }
  const retention = readMigration('20261227700000_metering_value_retention_period.sql')
  await db.exec(retention.match(/^INSERT INTO public\.customer_data_purge_policies[\s\S]*?;/m)![0])
  await db.exec(`
    set session_replication_role=replica;
    insert into user_profiles(id,email,user_status) values('${ACTOR}','staff@example.test','active');
    update auth.users set email_confirmed_at=now() where id='${ACTOR}';
    create temp table cohort as select i,gen_random_uuid() c,gen_random_uuid() u,gen_random_uuid() site,
      gen_random_uuid() pt,gen_random_uuid() sp,gen_random_uuid() ct,gen_random_uuid() plan,price,fiscal
      from (values (1,81,date '2026-12-31'),(2,95,date '2027-06-30'),(3,119,date '2027-03-31')) t(i,price,fiscal);
    create temp table rates as select *,gen_random_uuid() pr,gen_random_uuid() v,price+16*n ore
      from cohort cross join generate_series(0,1) n;
    insert into companies(id,name,status,is_active,billing_automation_enabled,invoice_export_enabled,invoice_export_target_system,billing_provider_environment,org_number,billing_settings)
      select c,c::text,'active',true,true,true,'nordfin','test','559999999'||i,
        jsonb_build_object('payment_terms',jsonb_build_object('due_days',30),'invoice_profile',
          jsonb_build_object('id','a','status','active','distribution_method','customer_choice','ocr_policy','invoice_number','payment_reference_policy','ocr',
            'consolidation',jsonb_build_object('issuer_company_id',c,'environment','test','issuer_series_key','nordfin_issuer_test','issue_authority','internal_issuer')))
      from cohort;
    insert into company_number_sequences(company_id,sequence_key,prefix,next_number,padding,metadata)
      select c,'nordfin_issuer_test','OWN',100009,9,jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',c,'environment','test')) from cohort;
    insert into company_fiscal_year_ends(company_id,fiscal_year_end,decided_by) select c,fiscal,'${ACTOR}' from cohort;
    insert into permissions(key,name) values('billing_underlay.export','Test') on conflict do nothing;
    insert into user_permissions(user_id,company_id,permission_id,permission_key)
      select '${ACTOR}',c,p.id,p.key from cohort cross join permissions p where p.key='billing_underlay.export';
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at)
      select c,'${ACTOR}','owner','active',true,now() from cohort on conflict (company_id, user_id) do update set membership_role = excluded.membership_role;
    insert into billing_provider_connections(company_id,provider,environment,status,settings) select c,'nordfin','test','active','{"client_id":"48"}' from cohort;
    insert into customers(id,company_id,customer_number,status,full_name,invoice_email)
      select u,c,(1000+i)::text,'active','Prov Kund',u::text||'@example.test' from cohort;
    insert into customer_sites(id,company_id,customer_id) select site,c,u from cohort;
    insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id,measurement_type)
      select pt,c,u,site,site,(735999000000000000+i)::text,'consumption' from cohort;
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,contract_id,status,start_date)
      select sp,c,u,pt,ct,'active','2026-01-01' from cohort;
    insert into customer_contracts(id,company_id,customer_id,metering_point_id,status,starts_at,contract_price_snapshot_id,price_area_used,price_plan_version_id,invoice_recipient,invoice_email,vat_rate)
      select ct,c,u,pt,'active','2026-01-01',pr,'SE3',v,'Prov Kund',u::text||'@example.test',25 from rates where n=1;
    insert into price_plan_versions(id,company_id,price_plan_id,version_number,version_label,status,locked_at,content_sha256)
      select v,c,plan,n+1,'v'||(n+1),'active',now(),repeat('a',64) from rates;
    insert into contract_price_snapshots(id,company_id,customer_id,contract_id,price_plan_version_id,snapshot_json,snapshot_hash,valid_from,valid_to,source,pricing_model,snapshot_schema_version,base_price_components_snapshot)
      select pr,c,u,ct,v,jsonb_build_object('snapshot_schema','gridex_contract_pricing_v7_signed_receipt','pricing_model','fixed','price_area','SE3',
        'energy_direction','consumption','fixed_price_ore_per_kwh',ore,'vat_rate',25),
        repeat((n+1)::text,64),case n when 0 then date '2026-01-01' else date '2027-01-01' end,
        case n when 0 then date '2026-12-31' end,'signature_prepare','fixed','gridex_contract_pricing_v7_signed_receipt',
        jsonb_build_array(jsonb_build_object('source_type','fixed','weight_percent',100,'price_area','SE3','fixed_price_sek_per_kwh',ore*0.01)) from rates;
    set session_replication_role=origin;
  `)
}

export async function readings(stage: 'dec'|'late'|'jan') {
  const [start, count, received] = {
    dec:['2026-11-30 23:00Z',743,'2026-12-31 22:30Z'],
    late:['2026-12-31 22:00Z',1,'2027-01-04 10:00Z'],
    jan:['2026-12-31 23:00Z',744,'2027-02-01 10:00Z'],
  }[stage]
  await db.exec(`
    set session_replication_role=replica;
    create temp table receipts as select *,gen_random_uuid() msg from cohort;
    insert into ediel_messages(id,company_id,direction,message_family,message_code,environment,raw_payload,message_received_at)
      select msg,c,'inbound','UTILTS','E66','test','UNH+1+UTILTS:D:02B:UN:E5SE5A''BGM+E66+1+9+AB''IDE+24+TX1''LOC+172+'||(735999000000000000+i)::text||'::9''CCI+++E02::260''CAV+E01::260''CCI+++E12::260''CAV+E17::260''SEQ++1''UNT+9+1''','${received}' from receipts;
    create temp table vals as select *,gen_random_uuid() mid,gen_random_uuid() nid,
      timestamptz '${start}' + interval '1 hour'*j a,timestamptz '${start}' + interval '1 hour'*(j+1) b,
      case '${stage}' when 'late' then 3.25 when 'jan' then case j when 0 then 4.75 else 2 end else 1 end kwh
      from receipts cross join generate_series(0,${count}-1) j;
    insert into metering_values(id,company_id,customer_id,metering_point_id,value_kwh,period_start,period_end,read_at,canonical_dedupe_key,source_message_id,source_transaction_id)
      select mid,c,u,pt,kwh,a,b,b,mid::text,msg,msg::text from vals;
    insert into normalized_metering_values(id,company_id,customer_id,site_id,metering_point_id,supply_period_id,period_start,period_end,quantity_kwh,source_type,source_message_id,source_metering_value_id,billing_status,billing_gate_status,product_code,source_transaction_reference,direction,billing_gate_snapshot)
      select nid,c,u,site,pt,sp,a,b,kwh,'ediel_utilts',msg,mid,'billable','eligible','8716867000030',msg::text||'|','consumption','{"status":"eligible"}' from vals;
    insert into metering_value_sources(company_id,metering_value_id,normalized_metering_value_id,source_ediel_message_id,source_transaction_reference)
      select c,mid,nid,msg,'TX1' from vals;
    drop table vals,receipts;
    set session_replication_role=origin;
  `)
}
