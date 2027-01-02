import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { seed, uid } from './helpers/newBusinessGateDatabase'

it('behåller alla rader och kontrollerar medlemskap separat före, mellan och efter två bolag', async () => {
  const db = await createFullCanonicalDatabase()
  const [a,b,c,actor,run] = [5401,5402,5403,5404,5405].map(uid)
  try {
    await prepareServiceRole(db)
    await applyForwardMigration(db, '20270120680655_retention_preview_batch.sql')
    await seed(db, `
      insert into auth.users(id,email) values ('${actor}','prov@example.invalid');
      insert into public.user_profiles(id,email,full_name,user_status) values ('${actor}','prov@example.invalid','Prov','active');
      insert into public.companies(id,name,status,is_active) values
        ('${a}','A','active',true),('${b}','B','active',true),('${c}','C','active',true);
      insert into public.company_memberships(company_id,user_id,accepted_at) values
        ('${a}','${actor}',now()),('${c}','${actor}',now());
      insert into public.customer_portal_api_access_logs(company_id,route,action,created_at)
        values ('${a}','/prov','prov',now()-interval '36 months');
    `)
    const invoke = async (ids: string[]) => (await db.query<{ result: unknown[] }>(
      'select public.gridex_portal_retention_preview_batch_v1($1,$2::uuid[],$3) result', [run,ids,actor])).rows[0].result
    await db.exec('set role authenticated')
    await expect(invoke([a])).rejects.toThrow(/permission denied/)
    await db.exec('set role service_role')
    await expect(invoke([a,a])).rejects.toThrow('retention_preview_invalid_batch')
    const result = await invoke([a,b,c])
    expect(result).toMatchObject([
      { companyId: a, runId: run, mode: 'dry_run', ok: true, permissionData: { companyId: a, deletionActivated: false } },
      { companyId: b, runId: run, mode: 'dry_run', ok: false, errorCode: 'retention_preview_denied' },
      { companyId: c, runId: run, mode: 'dry_run', ok: true, permissionData: { companyId: c, deletionActivated: false } },
    ])
    expect(result[0]).toEqual((await invoke([a]))[0])
    expect(result[2]).toEqual((await invoke([c]))[0])
    expect((await db.query('select company_id from public.customer_portal_api_access_logs')).rows).toEqual([{ company_id:a }])
    expect((await db.query('select id from public.tenant_email_outbox')).rows).toEqual([])
  } finally { await db.close() }
}, 300_000)
