import { expect, it } from 'vitest'
import { db, id, setupSelfBillingDocuments, value } from './helpers/selfBillingDocuments'
import { invoiceDraft, invoiceId, itemId, lockToken, openInvoiceGates } from './helpers/productionInvoice'

setupSelfBillingDocuments(['20270120680662_capway_review_retry'], ['billing_underlay.export'])

it('återöppnar bara bolagets eget oskickade utkast en gång och behåller den ursprungliga nyckeln', async () => {
  await openInvoiceGates()
  await invoiceDraft()
  const item = itemId(1), invoice = invoiceId(1), company = id(1), task = id(7500)
  await db.exec(`set session_replication_role=replica;
    update companies set status='active',is_active=true,invoice_export_enabled=true where id='${company}';
    update invoice_export_items set status='needs_review',error_code='capway_codes_review',
      metadata='{"approval":{"status":"approved"}}' where id='${item}';
    update customer_invoices set partner_invoice_reference='pending:${item}',metadata='{"approval":{"status":"approved"}}' where id='${invoice}';
    insert into customer_operation_tasks(id,company_id,customer_id,task_type,title,status,metadata)
      values ('${task}','${company}','${id(21)}','capway_codes_review','Kontrollera koder','action_required',
      '{"invoiceId":"${invoice}","invoiceExportItemId":"${item}"}');
    insert into automation_locks(company_id,lock_key,lock_token,expires_at)
      values ('${company}','approved-invoice:${company}:${item}','${lockToken}',now()+interval '1 hour');
    set session_replication_role=origin;`)
  const stamp = await value<string>('select updated_at::text from invoice_export_items where id=$1',[item])
  const retry = (actor=id(11), lock=lockToken, selected=company) => db.query(
    'select public.gridex_resume_capway_review_v1($1,$2,$3,$4,$5,$6,$7)', [selected,actor,item,invoice,task,stamp,lock])
  const refuse = async (execute: () => Promise<unknown>) => {
    await db.exec('savepoint refusal')
    await expect(execute()).rejects.toThrow()
    await db.exec('rollback to savepoint refusal')
  }
  await db.exec("set local role authenticated;set local request.jwt.claims='{\"role\":\"authenticated\"}'")
  await refuse(() => retry())
  await db.exec("set local role service_role;set local request.jwt.claims='{\"role\":\"service_role\"}'")
  await refuse(() => retry(id(12)))
  await refuse(() => retry(id(12),lockToken,id(2)))
  await refuse(() => retry(id(11),id(99)))
  await db.exec('reset role')
  for (const change of ["provider_invoice_guid='redan-skickad'", "provider_delivery_uncertain=true", "attempt_count=1",
    "status='rejected'", "error_code='annan_orsak'", "metadata='{}'"]) {
    await db.exec('savepoint changed')
    await db.query('update invoice_export_items set '+change+' where id=$1',[item])
    await db.exec('set local role service_role')
    await refuse(() => retry())
    await db.exec('rollback to savepoint changed')
  }
  await db.exec('set local role service_role')
  await retry()
  await refuse(() => retry())
  await db.exec('reset role')
  expect((await db.query('select status,error_code,idempotency_key,attempt_count from invoice_export_items where id=$1',[item])).rows)
    .toEqual([{status:'pending',error_code:null,idempotency_key:item,attempt_count:0}])
}, 120_000)

it('sparar bara de sex koderna på rätt anslutning och avvisar en gammal version', async () => {
  const company=id(1), connection=id(7700)
  await db.exec(`set session_replication_role=replica;
    update companies set status='active',is_active=true,invoice_export_target_system='capway_aptic',billing_provider_environment='test' where id='${company}';
    insert into billing_provider_connections(id,company_id,provider,environment,settings)
      values ('${connection}','${company}','capway_aptic','test','{"other":"keep"}');
    set session_replication_role=origin;`)
  const stamp=await value<string>('select updated_at::text from billing_provider_connections where id=$1',[connection])
  const codes={default_service:'F',default_preferred_channel:'Email',default_payment_product_code:'I',
    default_payment_code:null,default_print_code:'P',default_form_code:null}
  const save=(actor=id(11),environment='test',patch:Record<string,unknown>={})=>db.query(
    'select public.gridex_save_capway_codes_v1($1,$2,$3,$4,$5,$6) as saved',[company,actor,connection,environment,stamp,JSON.stringify({...codes,...patch})])
  await db.exec("set local role service_role;set local request.jwt.claims='{\"role\":\"service_role\"}'")
  const deny=async(run:()=>Promise<unknown>)=>{
    await db.exec('savepoint refuse')
    await expect(run()).rejects.toThrow()
    await db.exec('rollback to savepoint refuse')
  }
  await deny(()=>save(id(12)))
  await deny(()=>save(id(11),'production'))
  await deny(()=>save(id(11),'test',{default_service:null}))
  await deny(()=>save(id(11),'test',{default_form_code:'  '}))
  await deny(()=>save(id(11),'test',{other:'replace'}))
  expect((await save()).rows).toEqual([{saved:true}])
  await deny(()=>save())
  await db.exec('reset role')
  expect(await value('select settings from billing_provider_connections where id=$1',[connection])).toEqual({...codes,other:'keep'})
},120_000)
