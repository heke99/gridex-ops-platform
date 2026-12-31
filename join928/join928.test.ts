import {it,expect} from 'vitest'
import {createFullCanonicalDatabase} from './helpers/fullCanonicalSchemaDatabase'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
it('applies the 25 forward migration files in order with no company or data',async()=>{
 const root='/workspace/gridex-kontroll/las337/join928/'
 const files=readFileSync(root+'sources.tsv','utf8').trim().split('\n')
 expect(files).toHaveLength(25)
 const db=await createFullCanonicalDatabase()
 const counts=async()=> (await db.query('select (select count(*)::int from public.companies) companies,(select count(*)::int from public.ediel_outbox) ediel,(select count(*)::int from public.tenant_email_outbox) customer,(select count(*)::int from public.manual_email_outbox) manual')).rows
 try{
  const empty=[{companies:0,ediel:0,customer:0,manual:0}]
  expect(await counts()).toEqual(empty)
  for(const [i,row] of files.entries()){
   const [rev,prev,name,hash]=row.split('\t')
   expect(name.startsWith('202701206'+(79270+i)+'_')).toBe(true)
   const sql=readFileSync(root+'sql/'+name,'utf8')
   expect(createHash('sha256').update(sql).digest('hex')).toBe(hash)
   try{await db.exec(sql)}catch(e){throw Error(name+': '+e.message+' '+(e.detail??'')+' '+(e.where??'').slice(0,200))}
   console.log('applied',prev,name)
   expect(await counts()).toEqual(empty)
  }
  expect((await db.query('select count(*)::int n from gridex_first_mail.decisions')).rows).toEqual([{n:0}])
  const triggers=(await db.query(`select t.tgrelid::regclass::text rel,t.tgname from pg_trigger t where not t.tgisinternal and t.tgenabled not in ('D','R') and (t.tgname like 'first_mail_%' or t.tgname like 'first_z03_%' or t.tgname='registry_previous_test_recipient') order by 1,2`)).rows
  console.log('installed',JSON.stringify(triggers))
  for(const [p,n] of [['first_mail_',5],['first_z03_',8],['registry_previous_test_recipient',3]] as const)expect(triggers.filter(t=>String(t.tgname).startsWith(p))).toHaveLength(n)

  const writers=await db.query(`select proname,encode(sha256(convert_to(prosrc,'UTF8')),'hex') as digest from pg_proc where pronamespace='public'::regnamespace and proname in ('gridex_finalize_admin_imported_signed_agreement_v1','gridex_finalize_signature_before_new_business_v1') order by proname`)
  expect(writers.rows).toEqual([
   {proname:'gridex_finalize_admin_imported_signed_agreement_v1',digest:'7bcfc2d8f7dd732e5a7c474a69ba199434c50534ef57c46fb7b1a7f573f04539'},
   {proname:'gridex_finalize_signature_before_new_business_v1',digest:'adf9526cd16985e938d59ca54fb9b7e3cc561b2c8504d078dbdaf8cdf40da90d'}
  ])
  console.log('Both signature versions match expected exact postimages')
  for(const name of ['subject','compare','chain','preview','owner-mail-preview','signature-preview']){
    try {await db.exec(readFileSync(root+name+'.sql','utf8'))} catch(e) {throw Error(name+': '+e.message+' '+e.where)}
    expect(await counts()).toEqual(empty)
  }
  const access=await db.query(`select p.proname,has_function_privilege('authenticated',p.oid,'execute') as member,
    has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('service_role',p.oid,'execute') as service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='proof912' or
    (n.nspname='gridex_first_mail' and p.proname in ('signature_preview_v1','owner_mail_preview_v1','check_signature_insert_v1','signature_contact_v1')) or
    (n.nspname='gridex_first_z03' and p.proname in ('review_subject_v1','confirm_reviewed_v1'))`)
  expect(access.rows).toHaveLength(15)
  for(const a of access.rows) expect(a).toMatchObject({member:false,anon:false,service:false})
  console.log('15 private functions x 3 roles denied')
  expect((await db.query("select gridex_first_mail.signature_preview_v1(null,null,null,null,null,null,null,null) as unavailable")).rows).toEqual([{unavailable:null}])
  expect((await db.query('select count(*)::int as n from proof912.chosen')).rows).toEqual([{n:0}])
  for(const name of ['inbox','series']){
    await db.exec(readFileSync(root+name+'.sql','utf8'))
  }
  for(const [name,n] of [['inbox',8],['series',12]] as const) {
    const sql=readFileSync(root+name+'.check.sql','utf8')
    const result=await db.query(sql,Array(n).fill(null))
    expect(result.rows).toEqual([])
    console.log('validated empty schema query',name,n)
  }
  expect(await counts()).toEqual(empty)
  expect((await db.query('select count(*)::int as n from gridex_missing_values.complete_initial_review')).rows).toEqual([{n:0}])
  expect((await db.query("select count(*)::int as n from gridex_first_z03.owner_bindings")).rows).toEqual([{n:0}])
 }finally{await db.close()}
},180000)
