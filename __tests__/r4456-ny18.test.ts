// r4456: NY.18
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

const id = (n: number) => '17000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), old = id(2), next = id(3)
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await applyForwardMigration(db, '20270110170000_permission_move')
  await db.exec(`begin; set local session_replication_role=replica;
    insert into gridex_service_permission.request_timing_receipts
      (company_id,assignment_id,scope_basis_version,permission_id,scope,proof,request_day)
    select '${company}',a,1,gen_random_uuid(),
      jsonb_build_object('providerActorId','${id(4)}','customerId','${id(5)}','environment','test','objects',array['point']),
      jsonb_build_object('networkStart',d),d
    from (values ('${old}'::uuid,date '2024-01-01'),('${next}',date '2025-01-01')) t(a,d);
    insert into public.ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,status,approved_by,approved_at,approved_assignment_version)
    values ('${company}','${next}','end_user_contract','test',repeat('a',64),'1',now(),'verified','${id(7)}',now(),1);
    insert into gridex_service_permission.origins(intent_id,company_id,assignment_id,permission_id,actor_user_id,message_code,command_key,basis)
    select gen_random_uuid(),company_id,assignment_id,permission_id,'${id(7)}','Z13','original',jsonb_build_object('evidenceSha256',repeat('a',64))
    from gridex_service_permission.request_timing_receipts where assignment_id='${old}';
    commit;`)
}, 300000)
afterAll(async () => { await db?.close() })

const check = async (assignment:string, point='point') => (await db.query<{reason:string|null}>(`
  select gridex_service_permission.move_hold_v1(jsonb_populate_record(null::public.ediel_service_assignments,
    jsonb_build_object('company_id','${company}','id',$1::uuid,'scope_basis_version',1,'environment','test',
      'provider_actor_id','${id(4)}','customer_id','${id(5)}','object_ids',array[$2::text]))) as reason`,[assignment,point])).rows[0].reason

it('stoppar den gamla rätten även utan en senare slutavisering', async () => {
  expect(await check(old)).toBe('previous_network_contract')
  expect(await check(old,'another')).toBeNull()
})
it('kräver nytt kundunderlag även om ett nytt uppdrag registrerats', async () => {
  expect(await check(next)).toBe('new_customer_consent_required')
  await db.exec(`begin; set local session_replication_role=replica;
    update public.ediel_service_evidence set source_sha256=repeat('b',64) where assignment_id='${next}';`)
  try { expect(await check(next)).toBeNull() } finally { await db.exec('rollback') }
})
it.each([['2025-05-25','held'],['2025-06-01','authorized']])('prövar begärans dag %s separat från rapportstarten',async (day,status) => {
  expect((await db.query<{status:string}>(`select gridex_service_permission.evaluate_request_period_v1(
    'V','2025-06-01 00:00+01',null,$1,'2025-06-01',null)->>'status' as status`,[day])).rows[0].status).toBe(status)
})
