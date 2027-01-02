import { it, expect } from 'vitest'
import { CLIENT_A, CLIENT_B, createNewBusinessDatabase, OUTSIDER, seed, uid } from './helpers/newBusinessGateDatabase'
import { prepareSigning, seedSignable, tokenHash, type Signable } from './helpers/signableContractFixture'
import { applyForwardMigration } from './helpers/forwardMigration'
import { ROLE_PERMISSION_PROFILES, getRoleProfilePermissions } from '@/lib/admin/accessModel'

it('begränsar signering till sparat avtal och mottagare i rätt bolag, utan rätt att skapa avtal', async () => {
  const db = await createNewBusinessDatabase()
  try {
    await prepareSigning(db)
    const allowed = ['owner','company_admin','customer_service_agent','customer_service_manager']
    const roles = ['owner', ...Object.keys(ROLE_PERMISSION_PROFILES)]
    for (const role of roles) {
      await db.query('insert into public.roles(key,name,scope,is_active) values ($1,$1,$2,true) on conflict do nothing',
        [role,role === 'super_admin' ? 'platform':'company'])
    }
    await applyForwardMigration(db, '20270120680651_request_saved_contract_signature.sql')
    await applyForwardMigration(db, '20270120680661_saved_signature_membership_dates.sql')
    await applyForwardMigration(db, '20270120680760_company_admin_contract_authoring.sql')
    await applyForwardMigration(db, '20270120680761_contract_permission_per_company.sql')
    await applyForwardMigration(db, '20270120680762_customer_service_registers_customers.sql')
    const a = await seedSignable(db, 4400, CLIENT_A)
    const b = await seedSignable(db, 4500, CLIENT_B)
    const mailbox = 'kund@prov.test'
    const right = 'contracts.request_signature'
    expect((await db.query<{role_key:string}>('select role_key from role_permissions where permission_key=$1 and effect=\'allow\'',
      [right])).rows.map(r=>r.role_key).sort()).toEqual([...allowed,'super_admin'].sort())
    for (const role of roles) {
      const expected = getRoleProfilePermissions(role==='owner'?'company_admin':role)
      const actual = await db.query<{profile:string[]}>('select gridex_staff_role_profile_v1(gridex_staff_normalize_role_v1($1)) as profile',[role])
      expect(actual.rows[0].profile.sort(),role).toEqual(expected.sort())
    }
    await seed(db, `
      update customers set email='${mailbox}' where id in ('${a.customer}','${b.customer}');
      update auth.users set email_confirmed_at=now() where id='${OUTSIDER}';
      insert into company_memberships(user_id,company_id,status,is_active,accepted_at)
        select '${OUTSIDER}',id,'active',true,now() from companies where id in ('${CLIENT_A}','${CLIENT_B}');`)
    const service = () => db.exec(`set role service_role; set request.jwt.claims='{"role":"service_role"}'`)
    const queue = (t: Signable, email = mailbox, channel = 'internal') => db.query(
      'select gridex_queue_customer_contract_signature_command_v1($1,$2,$3,$4,$5,$6,24,$7,$8,null) as receipt',
      [t.company,t.customer,t.contract,OUTSIDER,email,channel,uid(4600),t.request])
    const prepare = (t: Signable, email = mailbox) => db.query(
      "select gridex_prepare_customer_contract_signature_request_v1($1,$2,$3,$4,$5,now()+interval '1 day',$6,'internal')->>'ok' as ok",
      [t.company,t.customer,t.contract,tokenHash('test-44'),email,OUTSIDER])
    await service()
    await expect(queue(a)).rejects.toMatchObject({code:'42501'})
    // Prisansvarig får redan skapa avtal i drift och skickar därför via den vägen, men bara i sitt eget bolag.
    const senders = ['pricing_manager', ...allowed]
    for (const role of [...roles.filter(key=>!senders.includes(key) && key!=='super_admin'), ...senders]) {
      await db.exec('reset role')
      await seed(db,`delete from user_roles where user_id='${OUTSIDER}';
        insert into user_roles(company_id,user_id,role,role_id,status,is_active)
        select '${CLIENT_A}','${OUTSIDER}',key,id,'active',true from roles where key='${role}'`)
      await service()
      if (senders.includes(role)) {
        expect((await queue(a)).rows,role).toEqual([{receipt:null}])
        await expect(queue(b)).rejects.toMatchObject({code:'42501'})
      } else {
        await expect(queue(a),role).rejects.toMatchObject({code:'42501'})
      }
    }
    // Samma kommando får inte återanvändas med en avslutad eller ännu inte påbörjad tillhörighet.
    for (const change of ['disabled_at=now()', 'removed_at=now()', 'suspended_at=now()', "accepted_at=now()+interval '1 day'"]) {
      await db.exec('reset role')
      await seed(db,`update company_memberships set ${change}
        where user_id='${OUTSIDER}' and company_id='${CLIENT_A}' and status='active' and is_active`)
      await service()
      await expect(queue(a), change).rejects.toMatchObject({code:'42501'})
      await expect(prepare(a), change).rejects.toMatchObject({code:'42501'})
      await db.exec('reset role')
      await seed(db,`update company_memberships set disabled_at=null,removed_at=null,suspended_at=null,accepted_at=now()
        where user_id='${OUTSIDER}' and company_id='${CLIENT_A}'`)
      await service()
      expect((await queue(a)).rows, change).toEqual([{receipt:null}])
    }
    await expect(queue(a, mailbox, 'website')).rejects.toMatchObject({code:'42501'})
    await expect(queue(a, 'annan@example.invalid')).rejects.toMatchObject({message:'signature_saved_recipient_required'})
    await expect(prepare(a, 'annan@example.invalid')).rejects.toMatchObject({message:'signature_saved_recipient_required'})
    await expect(queue({...a, contract:b.contract})).rejects.toMatchObject({message:'signature_saved_binding_required'})
    for (const permission of ['contracts.create','contracts.write','pricing.write']) {
      await expect(db.query('select gridex_assert_contract_permission($1,$2)',[OUTSIDER,permission])).rejects.toMatchObject({code:'42501'})
    }
    await db.exec('reset role')
    await seed(db,`update company_memberships set is_active=false where user_id='${OUTSIDER}'`)
    await service()
    await expect(queue(a)).rejects.toMatchObject({code:'42501'})
    await db.exec('reset role')
    await seed(db,`update company_memberships set is_active=true where user_id='${OUTSIDER}'`)
    await service()
    await expect(prepare(a)).rejects.toMatchObject({message:'online_signature_tenant_legal_email_not_ready'})
    await db.exec('reset role')
    await seed(db,`insert into company_email_settings(company_id,sender_name,sender_email,domain,verification_status,
        verified_at,is_active,sender_mode,readiness_status) values
        ('${CLIENT_A}','Provbolaget','avtal@example.invalid','example.invalid','verified',now(),true,'verified_domain','ready');
      insert into company_email_templates(company_id,template_key,name,subject,body_html,body_text)
        values('${CLIENT_A}','contract.confirmation_sent','Avtal','Ditt avtal','<p>Prov</p>','Prov')`)
    await service()
    expect((await prepare(a)).rows).toEqual([{ok:'true'}])
    expect((await db.query('select 1 from tenant_email_outbox')).rows).toEqual([])
  } finally { await db.close() }
}, 300_000)
