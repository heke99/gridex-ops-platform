// r4456: F1b
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { addProductionConstraints } from './helpers/r443ProductionForm'
import { companies, id } from './helpers/supplyReceptionStack'

it('claims one month independently for each company against the full schema with production constraints', async()=>{
  const db = await createFullCanonicalDatabase()
  try {
    await prepareServiceRole(db)
    await applyForwardMigration(db,'20270120000003_monthly_billing_lease')
    await db.exec(addProductionConstraints(false))
    await db.exec('set session_replication_role=replica')
    for (const c of companies) {
      await db.query("insert into companies(id,name,status,is_active) values($1,$2,'active',true)",[c.id,c.key])
      await db.query("insert into auth.users(id,email) values($1,$2)",[c.actor,c.actor+'@example.invalid'])
      await db.query("insert into user_profiles(id,email,user_status) values($1,$2,'active')",[c.actor,c.actor+'@example.invalid'])
      await db.query("insert into company_memberships(company_id,user_id,status,is_active) values($1,$2,'active',true)",[c.id,c.actor])
    }
    await db.exec('set session_replication_role=origin; set role service_role')
    for(const [index,c] of companies.entries()){
      const token=id(900+index)
      const run=(await db.query<{id:string}>("select gridex_begin_monthly_billing_run_v1($1,'2026-11',$2,$3) id",[c.id,c.actor,token])).rows[0].id
      expect(run).toBeTruthy()
      expect((await db.query("select gridex_renew_monthly_billing_run_v1($1,'2026-11',$2,$3) ok",[c.id,token,run])).rows).toEqual([{ok:true}])
      await db.query("select gridex_finish_monthly_billing_run_v1($1,'2026-11',$2,$3,$4,'completed',0,0,0,null,'{}')",[c.id,run,c.actor,token])
      expect((await db.query('select gridex_release_automation_lock($1,$2) ok',['billing-monthly-prepare:'+c.id+':2026-11',token])).rows).toEqual([{ok:true}])
      expect((await db.query('select status,export_requested,export_confirmed from billing_automation_runs where company_id=$1',[c.id])).rows)
        .toEqual([{status:'completed',export_requested:false,export_confirmed:false}])
    }
  } finally { await db.close() }
},180_000)
