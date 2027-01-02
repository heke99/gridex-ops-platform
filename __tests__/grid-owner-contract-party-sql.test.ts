import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { customerStartCatalog, newCompany } from './helpers/customerStartCatalog'
import { seed, uid } from './helpers/newBusinessGateDatabase'
import { resolveGridOwnerAgreementReference } from '@/lib/routes/agreementReferenceResolver'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => db) }))

it('kontrollerar original och bolag, återanvänder exakt samma underlag och stoppar två möjliga avtal', async () => {
  db = await createFullCanonicalDatabase()
  const [company,other,user,outsider,owner,otherOwner,doc] = [5801,5802,5803,5804,5805,5806,5807].map(uid)
  try {
    await customerStartCatalog(db)
    await newCompany(db,company,user,1)
    await newCompany(db,other,outsider,2)
    await seed(db,`
      insert into public.grid_owners(id,name,owner_code) values ('${owner}','Provnät','TES'),('${otherOwner}','Provnät två','TE2');
      insert into public.grid_owner_access_agreements(id,company_id,grid_owner_id,status,signed_at,document_id,
        external_agreement_number,preferred_receiver_ediel_id)
      select id,c,g,s,now()-interval '1 day',d,'Avtal 1','11111' from (values
        ('${uid(5811)}'::uuid,'${company}'::uuid,'${owner}'::uuid,'active','${doc}'::uuid),
        ('${uid(5812)}','${company}','${owner}','active','${doc}'),
        ('${uid(5813)}','${company}','${owner}','draft','${doc}'),
        ('${uid(5814)}','${company}','${owner}','draft','${uid(5808)}'),
        ('${uid(5815)}','${other}','${owner}','draft','${doc}'),
        ('${uid(5816)}','${company}','${otherOwner}','draft','${doc}')
      ) as input(id,c,g,s,d);
    `)
    await applyForwardMigration(db,'20270120680660_grid_owner_contract_party.sql')
    const confirm = (id: number, actor=user, kind='agent', revision=0, checked=true) => db.query(
      'select public.gridex_confirm_grid_owner_party_v1($1,$2,$3,$4,$5,$6,$7) result',
      [company,actor,uid(id),revision,kind,'Provföretaget',checked])
    const rows = async () => (await db.query<{ party_source: string }>(
      'select party_source from public.gridex_grid_owner_party_register_v1 order by id')).rows.map(r => r.party_source)
    await db.exec('set role authenticated')
    await expect(confirm(5811)).rejects.toThrow(/permission denied/)
    await db.exec('set role service_role')
    expect(await rows()).toEqual(Array(6).fill('unknown'))
    await expect(confirm(5811,outsider)).rejects.toThrow('party_review_denied')
    await expect(confirm(5815)).rejects.toThrow('party_review_unavailable')
    await expect(confirm(5811,user,'agent',0,false)).rejects.toThrow('party_input_required')
    await expect(confirm(5811,user,'other')).rejects.toThrow('party_input_required')
    expect((await confirm(5811)).rows).toEqual([{result:'confirmed'}])
    await expect(confirm(5811)).rejects.toThrow('party_review_unavailable')
    expect(await rows()).toEqual(['confirmed','same_document','same_document','unknown','unknown','unknown'])
    await confirm(5812,user,'party')
    expect(await rows()).toEqual(['confirmed','confirmed','unknown','unknown','unknown','unknown'])
    await db.exec('reset role')
    expect((await db.query("select company_id,actor_user_id from public.audit_logs where action='grid_owner_party_confirmed'")).rows)
      .toEqual(Array(2).fill({company_id:company,actor_user_id:user}))
    expect(await resolveGridOwnerAgreementReference({ companyId:company,gridOwnerId:owner,routeScope:'metering_access',requireActiveAgreement:true }))
      .toMatchObject({ status:'ambiguous',agreement:null })
    await db.query("update public.grid_owner_access_agreements set external_agreement_number='Nytt' where id=$1",[uid(5812)])
    expect(await rows()).toEqual(['confirmed','unknown','same_document','unknown','unknown','unknown'])
    await db.query(`insert into public.user_permission_overrides(company_id,user_id,permission_key,effect)
      values ($1,$2,'contracts.write','deny')`,[company,user])
    await expect(confirm(5813)).rejects.toThrow('party_review_denied')
  } finally { await db.close() }
},300_000)
