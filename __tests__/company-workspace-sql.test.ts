import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, afterAll, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261215400000_company_workspace.sql', 'utf8')
const deliveryMigration = readFileSync('supabase/migrations/20261215401000_company_invitation_job.sql', 'utf8')
const root = '11111111-1111-4111-8111-111111111111'
const child = '22222222-2222-4222-8222-222222222222'
const actor = '33333333-3333-4333-8333-333333333333'
const db = new PGlite()

function definition(name: string) {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  const end = schema.indexOf('$$;', start)
  if (start < 0 || end < 0) throw new Error(name)
  return schema.slice(start, end + 3)
}

// The captured schema is already upgraded. Restore the one previous job list
// for replay. The migration itself checks the entire predecessor body by SHA256.
const capturedProvisioning = definition('canonical_provision_company_v1_unchecked')
const beforeDelivery = capturedProvisioning.replace(
  "'admin_access','ediel_configuration'",
  "'admin_access','auth_invite','ediel_configuration'",
)

beforeAll(async () => {
  // Run the real canonical wrappers against isolated tenant tables. Stub only
  // unrelated seed jobs, hash implementation and the platform actor directory.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    ${definition('gridex_normalize_org_number')}
    create table companies(id uuid primary key,name text,legal_name text,slug text unique,
      org_number text,normalized_org_number text generated always as (gridex_normalize_org_number(org_number)) stored,
      status text,is_active boolean default true,is_paused boolean default false,primary_contact_email text,
      primary_contact_name text,phone text,website text,industry text,metadata jsonb,created_by uuid,
      created_at timestamptz,updated_at timestamptz,customer_number_prefix text);
    create unique index ux_companies_normalized_org on companies(normalized_org_number) where normalized_org_number is not null;
    create table customers(id uuid primary key default gen_random_uuid(),company_id uuid references companies);
    insert into companies(id,name,slug,org_number,status) values ('${root}','Synthetic AB','primary','550000-0004','active');
    insert into customers(company_id) values ('${root}');
    create table canonical_provisioning_requests(idempotency_key text primary key,company_id uuid,request_payload jsonb,
      result_payload jsonb,request_hash text,completed_at timestamptz);
    create table company_onboarding_lifecycle(company_id uuid primary key,current_step text,status text);
    create table company_provisioning_jobs(company_id uuid,job_key text,idempotency_key text,
      unique(company_id,job_key,idempotency_key));
    create table company_invitations(company_id uuid,status text,idempotency_key text);
    ${definition('canonical_enqueue_invitation_delivery_job')}
    create trigger canonical_enqueue_invitation_delivery_job after insert on company_invitations
      for each row execute function canonical_enqueue_invitation_delivery_job();
    create table canonical_audit_events(company_id uuid,event_type text,aggregate_type text,aggregate_id uuid,
      state_version int,actor_user_id uuid,reason text,idempotency_key text,after_state jsonb,metadata jsonb);
    create table canonical_domain_events(id uuid default gen_random_uuid(),company_id uuid,event_type text,
      aggregate_type text,aggregate_id uuid,aggregate_version int,idempotency_key text,payload jsonb,created_by uuid);
    create table canonical_event_outbox(company_id uuid,domain_event_id uuid,topic text,idempotency_key text,payload jsonb);
    create table canonical_command_results(company_id uuid,command_type text,idempotency_key text,request_payload jsonb,
      result_payload jsonb,actor_user_id uuid,request_hash text);
    create function canonical_actor_is_platform_admin(uuid) returns boolean language sql as 'select $1 = ''${actor}''::uuid';
    create function canonical_json_sha256(jsonb) returns text language sql as 'select md5($1::text)';
    create function canonical_seed_company_capabilities(uuid) returns void language sql as 'select';
    create function gridex_seed_company_onboarding_tasks(uuid) returns void language sql as 'select';
    ${beforeDelivery}
    ${definition('canonical_provision_company_v3_pre_invitation_intent')}
    ${definition('canonical_provision_company')}
    ${migration}
    ${deliveryMigration}
  `)
}, 30000)

afterAll(() => db.close())

it('replays the exact previous job list into the current captured function', async () => {
  expect(beforeDelivery).not.toBe(capturedProvisioning)
  const { rows } = await db.query<{ prosrc: string }>(
    "select prosrc from pg_proc where oid = 'public.canonical_provision_company_v1_unchecked(jsonb)'::regprocedure",
  )
  expect(rows).toEqual([{ prosrc: capturedProvisioning.split('$$')[1] }])
})

function provision(overrides = {}) {
  const command = { company_id: child, legal_company_id: root, actor_user_id: actor, name: 'Synthetic 2',
    organization_number: '550000 0004', slug: 'secondary', idempotency_key: 'synthetic-workspace', ...overrides }
  return db.query('select gridex_provision_company_workspace($1::jsonb) as result', [JSON.stringify(command)])
}

it('keeps ordinary duplicates blocked and only grants the workspace RPC to service_role', async () => {
  await expect(db.exec("insert into companies(id,org_number) values(gen_random_uuid(),'5500000004')"))
    .rejects.toMatchObject({ code: '23505', constraint: 'ux_companies_normalized_org' })
  const access = await db.query("select rolname from pg_roles where rolname in ('anon','authenticated','service_role') and has_function_privilege(rolname,'gridex_provision_company_workspace(jsonb)','execute')")
  expect(access.rows).toEqual([{ rolname: 'service_role' }])
})

it('provisions an independent tenant without moving customers and binds retries to the original request', async () => {
  const first = await provision()
  expect(first.rows[0]).toMatchObject({ result: { company_id: child } })
  expect((await provision()).rows).toEqual(first.rows)
  await expect(provision({ name: 'changed' })).rejects.toThrow('idempotency_key_payload_mismatch')
  expect((await db.query('select id,legal_name,legal_company_id,normalized_org_number,status from companies where id=$1', [child])).rows)
    .toEqual([{ id: child, legal_name: 'Synthetic AB', legal_company_id: root, normalized_org_number: '5500000004', status: 'onboarding' }])
  expect((await db.query('select company_id from customers')).rows).toEqual([{ company_id: root }])
  expect((await db.query('select distinct company_id from company_provisioning_jobs')).rows).toEqual([{ company_id: child }])
  await expect(db.query('update companies set legal_company_id=null where id=$1', [child])).rejects.toThrow('workspace_owner_immutable')
  await expect(db.query("update companies set org_number='9999999999' where id=$1", [child])).rejects.toMatchObject({ code: '23503' })
  await expect(db.query('update companies set org_number=null where id=$1', [root])).rejects.toMatchObject({ code: '23503' })
})

it('rejects non-admins, unrelated numbers, missing owners and paused companies', async () => {
  const other = { company_id: crypto.randomUUID(), slug: 'third', idempotency_key: 'other' }
  await expect(provision({ ...other, actor_user_id: root })).rejects.toThrow('actor_not_authorized')
  await expect(provision({ ...other, organization_number: '9999999999' })).rejects.toThrow('workspace_owner_invalid')
  await expect(provision({ ...other, legal_company_id: crypto.randomUUID() })).rejects.toThrow('workspace_owner_invalid')
  await db.query('update companies set is_paused=true where id=$1', [root])
  try {
    await expect(provision(other)).rejects.toThrow('workspace_owner_invalid')
  } finally {
    await db.query('update companies set is_paused=false where id=$1', [root])
  }
  expect((await db.query("select id from companies where slug='third'")).rows).toEqual([])
})

it('queues delivery only for a saved pending invitation and never for the provisioning key', async () => {
  const workspace = crypto.randomUUID()
  await provision({ company_id: workspace, slug: 'invitation-test', idempotency_key: 'invite-workspace' })
  const jobs = () => db.query(
    "select company_id,idempotency_key from company_provisioning_jobs where job_key='auth_invite' and company_id=$1",
    [workspace],
  )
  expect((await jobs()).rows).toEqual([])
  await db.query("insert into company_invitations values ($1,'revoked','old')", [workspace])
  expect((await jobs()).rows).toEqual([])
  await db.query("insert into company_invitations values ($1,'pending','invite-1'),($1,'pending','invite-1')", [workspace])
  expect((await jobs()).rows).toEqual([{ company_id: workspace, idempotency_key: 'invite-1' }])
})

it('fails closed without the delivery trigger or when the provisioning definition has changed', async () => {
  await db.exec('alter table company_invitations disable trigger canonical_enqueue_invitation_delivery_job')
  try {
    await expect(db.exec(deliveryMigration)).rejects.toThrow('Active invitation delivery trigger required')
  } finally {
    await db.exec('alter table company_invitations enable trigger canonical_enqueue_invitation_delivery_job')
  }
  await expect(db.exec(deliveryMigration)).rejects.toThrow('Company provisioning definition changed')
})
