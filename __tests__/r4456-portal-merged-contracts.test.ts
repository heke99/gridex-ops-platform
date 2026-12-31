// r4456: R19, F12, G2-ANGERFUNKTION
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, expect, it, vi } from 'vitest'
import { A, B, createRegisteredSupplyDatabase } from './helpers/registeredSupplyBasisFixture'
import { GRIDEX, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { getCustomerPortalContext, listPortalContracts } from '@/lib/customer-portal/db'
import { mergedReadIds } from '@/lib/customers/mergedReadIds'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'

const io=vi.hoisted(()=>({db:null as unknown as PGlite,user:''}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({auth:{getUser:async()=>({data:{user:{id:io.user}}})}})}))
vi.mock('@/lib/supabase/service',async()=>({supabaseService:(await import('./helpers/pgliteServiceClient')).pgliteServiceClient(()=>io.db)}))
afterAll(async()=>{await io.db?.close()})

it('bevarar läsning och ägarens ånger genom två genomförda sammanslagningar',async()=>{
 const db=io.db=await createRegisteredSupplyDatabase()
 await db.exec('set check_function_bodies=on')
 await applyForwardMigration(db,'20270110110000_merge_signed.sql')
 await applyForwardMigration(db,'20270110165000_merged_read_ids.sql')
 await applyForwardMigration(db,'20270110167000_merge_pending_contracts.sql')
 await applyForwardMigration(db,'20270120680511_contract_notice_days')
 const next=uid(850), primary=uid(851), own=uid(852)
 io.user=A.reviewer
 await seed(db,`
   insert into companies(id,name,status,is_active) values ('${GRIDEX}','Egen handel','active',true);
   insert into customers(id,company_id,customer_type,full_name,customer_number,status) values
    ('${next}','${A.company}','private','Testkund','PROV-850','active'),
    ('${primary}','${A.company}','private','Testkund','PROV-851','active'),
    ('${own}','${GRIDEX}','private','Egen kund','PROV-852','active');
   update customer_contracts set withdrawal_deadline_at='2027-07-14' where id='${A.contract}';
   insert into customer_portal_accounts(company_id,user_id,customer_id,match_method) values
    ('${A.company}','${io.user}','${A.customer}','manual'),
    ('${B.company}','${B.reviewer}','${B.customer}','manual'),
    ('${GRIDEX}','${B.registrar}','${own}','manual')`)
 // 20270110167000 prevents a new merge with an active contract or open withdrawal period.
 await expect(db.query("select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett')",
   [A.company,next,[A.customer],A.registrar])).rejects.toThrow('customer_merge_contract_pending')
 await seed(db,`update customer_contracts set status='terminated',signed_at='2025-07-01',
   ends_at='2025-08-01',withdrawal_deadline_at='2025-07-14' where id='${A.contract}'`)
 for(const [from,to] of [[A.customer,next],[next,primary]]) {
   await db.query("select public.gridex_merge_customers_v1($1,$2,$3::uuid[],$4,'Dubblett')",[A.company,to,[from],A.registrar])
 }
 const ctx=await getCustomerPortalContext()
 expect(ctx.customerIds.sort()).toEqual([A.customer,next,primary].sort())
 expect(ctx.requestResponseCustomerIds).toEqual([primary])
 expect((await listPortalContracts(ctx)).map(x=>x.id)).toContain(A.contract)
 // Check a request received within the original withdrawal period against the merged chain.
 const receipt=await submitPortalWithdrawal({actorUserId:io.user,companyId:A.company,customerIds:ctx.withdrawalCustomerIds??[],
   contractId:A.contract,now:new Date('2025-07-10T12:00Z')})
 expect(receipt.withinDeadline).toBe(true)
 for(const user of [B.reviewer,B.registrar]){
   io.user=user
   const other=await getCustomerPortalContext()
   expect(other.customerIds).not.toContain(A.customer)
   await expect(submitPortalWithdrawal({actorUserId:user,companyId:other.companyId,customerIds:other.withdrawalCustomerIds??[],
     contractId:A.contract})).rejects.toThrow('portal_withdrawal_contract_not_found')
 }
 io.user=A.reviewer
 await seed(db,`update customer_portal_accounts set role='viewer' where user_id='${io.user}'`)
 const viewer=await getCustomerPortalContext()
 expect((await listPortalContracts(viewer)).map(x=>x.id)).toContain(A.contract)
 expect(viewer.withdrawalCustomerIds).toEqual([])
 await expect(submitPortalWithdrawal({actorUserId:io.user,companyId:A.company,customerIds:viewer.withdrawalCustomerIds??[],
   contractId:A.contract})).rejects.toThrow('portal_withdrawal_contract_not_found')
 expect(await mergedReadIds(B.company,[primary])).toEqual([])
 await seed(db,`update customers set merge_status='merged',merged_at=now(),merged_into_customer_id='${A.customer}' where id='${primary}';
   insert into customer_merge_events(company_id,primary_customer_id,merged_customer_id) values ('${A.company}','${A.customer}','${primary}')`)
 expect((await mergedReadIds(A.company,[primary])).sort()).toEqual([A.customer,next,primary].sort())
 await seed(db,`update customers set merge_status=null where id='${next}'`)
 expect((await getCustomerPortalContext()).customerIds).toEqual([primary])
},300000)
