import { seedCaptureCatalogs } from './helpers/captureCatalogs'
import { it, expect } from 'vitest'
import { createNewBusinessDatabase, OUTSIDER, REGISTRAR, seed, uid } from './helpers/newBusinessGateDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

it('stänger bara ett tomt testbolag med rätt markering, även när kunder och affärer redan har avslutats', async () => {
  const db = await createNewBusinessDatabase()
  const a=uid(5501), b=uid(5502), c=uid(5503)
  try {
    await applyForwardMigration(db,'20270120680657_marked_test_company_only.sql')
    await seedCaptureCatalogs(db)
    await seed(db,`insert into companies(id,name,status,lifecycle_status,is_active) values
      ('${a}','Tomt','onboarding','onboarding',true),('${b}','Kundhistorik','onboarding','onboarding',true),
      ('${c}','Affärshistorik','onboarding','onboarding',true)`)
    const service = () => db.exec("set role service_role;set request.jwt.claims='{\"role\":\"service_role\"}'")
    const mark = async (id:string) => (await db.query<{mark:string}>("select ediel_mark_test_company_v1($1,$2,'Syntetiskt prov') as mark",[REGISTRAR,id])).rows[0].mark
    const close = (company:string,markId:string,actor=REGISTRAR,version=0) =>
      db.query("select gridex_close_marked_test_company_v1($1,$2,$3,$4,'Felregistrering') as ok",[company,actor,markId,version])
    await expect(db.query("update companies set status='deleted_test_only' where id=$1",[a])).rejects.toThrow('company_test_mark_required')
    await service()
    await expect(close(a,uid(5540))).rejects.toThrow('company_test_mark_required')
    const old = await mark(a)
    await db.query('select ediel_unmark_test_company_v1($1,$2,$3)',[REGISTRAR,a,old])
    const markA=await mark(a), markB=await mark(b), markC=await mark(c)
    await expect(close(a,old)).rejects.toThrow('company_test_mark_required')
    await expect(close(a,markB)).rejects.toThrow('company_test_mark_required')
    await expect(close(a,markA,OUTSIDER)).rejects.toMatchObject({code:'42501'})
    await expect(close(a,markA,REGISTRAR,2)).rejects.toThrow('test_company_state_changed')
    await db.exec('reset role')
    await seed(db,`insert into customers(id,company_id,status,full_name,customer_type) values ('${uid(5511)}','${b}','archived','Påhittad','private');
      insert into customer_invoices(company_id,customer_id,invoice_reference,partner_invoice_reference,status)
        values('${c}','${uid(5512)}','PROV-55','PROV-55','credited')`)
    await service()
    await expect(close(b,markB)).rejects.toThrow('company_history_blocks_test_deletion')
    await expect(close(c,markC)).rejects.toThrow('company_history_blocks_test_deletion')
    expect((await close(a,markA)).rows).toEqual([{ok:true}])
    await db.exec('reset role')
    expect((await db.query('select status from companies where id=any($1) order by id',[[a,b,c]])).rows)
      .toEqual([{status:'deleted_test_only'},{status:'onboarding'},{status:'onboarding'}])
    expect((await db.query('select status from customer_invoices where company_id=$1',[c])).rows).toEqual([{status:'credited'}])
  } catch (error) { throw new Error(String(error)+' '+(error as {where?:string}).where) } finally { await db.close() }
},300_000)
