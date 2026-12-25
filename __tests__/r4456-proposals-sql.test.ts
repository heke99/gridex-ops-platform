// r4456: PM.02, PM.08, NY.63
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
const id=(n:number)=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0')
it('locks the review to one current production point, operator, case and company',async()=>{
  const db=await createFullCanonicalDatabase()
  try {
    await applyForwardMigration(db,'20270120431301_production_notice_reviews.sql')
    await db.exec(`CREATE SCHEMA IF NOT EXISTS gridex_production_settings;
      CREATE OR REPLACE FUNCTION gridex_production_settings.read_registered_brp_v1(c uuid,env text,dso text,grid text,dir text,at timestamptz)
        returns jsonb language sql as $$select '{"status":"authorized","brpEdielId":"12345"}'::jsonb$$;
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='e035_process_after_write' on conflict do nothing;
      create or replace function public.gridex_can_read_company(p_company_id uuid) returns boolean language sql as $$ select auth.jwt()->>'company'=p_company_id::text $$;`)
    for(const n of [1,2,3]){
      const [company,customer,site,point,caseId,actor]=[0,10,20,30,40,50].map(i=>id(i+n))
      await db.exec(`set session_replication_role=replica;
      insert into public.customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
      insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,measurement_type,product_direction,ediel_metering_point_id)
      values ('${point}','${company}','${customer}','${site}','735999100000000016','production','production','735999100000000016');
      insert into public.customer_cases(id,company_id,customer_id,site_id,metering_point_id,title) values ('${caseId}','${company}','${customer}','${site}','${point}','Prov');
      set session_replication_role=origin;
      set request.jwt.claims='{"sub":"${actor}","role":"authenticated","company":"${company}"}';set role authenticated;`)
      const read=async(c=company,k:string|null=caseId,hash:string|null=null,writer:string|null=null)=>(await db.query<{r:{fingerprint:string;previous:unknown}}>(
        "select public.gridex_production_proposal_v1($1,$2,$3,$4,jsonb_build_object('kind','move','date','2027-10-01'),$5,$6,$7) r",[c,customer,point,k,hash,hash?'b'.repeat(64):null,writer])).rows[0].r
      await expect(read()).rejects.toThrow(/forbidden/)
      await db.exec(`reset role; create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid,p_company_id uuid,p_permission text) returns boolean language sql as 'select $1=''${actor}''::uuid and $2=''${company}''::uuid'; set role authenticated;`)
      const first=await read()
      expect(first.previous).toBeNull()
      expect(first).not.toHaveProperty('basis')
      expect(first).not.toHaveProperty('snapshot')
      await expect(read(id(n===1?2:1))).rejects.toThrow()
      await expect(read(company,id(41+(n%3)))).rejects.toThrow()
      await expect(db.exec('select * from gridex_received_sources.production_notice_reviews')).rejects.toThrow()
      await expect(read(company,caseId,first.fingerprint,actor)).rejects.toThrow(/writer_required/)
      const save=async()=>{
        await db.exec(`reset role; set request.jwt.claims='{"role":"service_role"}';set role service_role`)
        try {return await read(company,caseId,first.fingerprint,actor)}
        finally {await db.exec(`reset role; set request.jwt.claims='{"role":"authenticated","company":"${company}","sub":"${actor}"}';set role authenticated`)}
      }
      await save()
      expect((await read(company,null)).previous).toMatchObject({fingerprint:first.fingerprint})
      await db.exec(`reset role;set session_replication_role=replica;update public.metering_points set grid_area_code='TES' where id='${point}';set session_replication_role=origin;set role authenticated`)
      expect((await read()).fingerprint).not.toEqual(first.fingerprint)
      await expect(save()).rejects.toThrow(/stale/)
      await db.exec('reset role')
    }
  } finally {await db.close()}
},120000)
