// Owner decision 2026-12-19 (samlad åtgärdsplan 8.1, 6B "Stämmer inte"): the
// button moves the contract to signature_failed instead of leaving it pending.
// Runs the real forward migrations 20261224480000, 20261224481000 and
// 20261224500000 in PostgreSQL (PGlite) over table columns from
// supabase/schema.sql, with the real contract event command
// (gridex_record_customer_contract_event_v1, 20261215200000 body) and the real
// state-machine trigger (20260727167000). Two companies prove isolation. Not
// hosted RLS or production qualification.
// Follow-ups: 20261224530000 (a new signing link records
// signature_retry_requested through the event command; the real send path,
// gridex_prepare_customer_contract_signature_request_v1 and its retained core,
// is installed from supabase/schema.sql) and 20261224531000 ("Stämmer inte" on
// an open link of a contract that is already signature_failed).
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const EVIDENCE = read('supabase/migrations/20261224480000_contract_signature_raw_ip_and_identity.sql')
const DISPUTE_V1 = read('supabase/migrations/20261224481000_contract_signature_identity_dispute.sql')
const SIGNATURE_FAILED = read('supabase/migrations/20261224500000_contract_identity_dispute_signature_failed.sql')
/** The rebind step of 20261224461000 (H20): the permission check of every caller names the company. */
const REBIND = read('supabase/migrations/20261224461000_contract_permission_company_bound.sql').match(/do \$rebind\$[\s\S]*?end \$rebind\$;/)![0]
const RETRY_EVENT = read('supabase/migrations/20261224530000_contract_signature_retry_event.sql')
const ALREADY_FAILED = read('supabase/migrations/20261224531000_contract_identity_dispute_already_failed.sql')
const DISPUTE_SIGNATURE = 'public.gridex_dispute_contract_signature_identity_v1(text,text,text,text,text)'
const CORE_SIGNATURE = 'public.gridex_prepare_signature_before_record_retention_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'
const ENTRY_SIGNATURE = 'public.gridex_prepare_customer_contract_signature_request_v1(uuid,uuid,uuid,text,text,timestamptz,uuid,text)'

/** One `CREATE FUNCTION public.<name>(` statement from supabase/schema.sql (the current deployed body). */
function schemaFunction(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = schema.indexOf('\n--\n-- Name:', start)
  return schema.slice(start, end)
}

/** One `create or replace function <name>(` statement up to its closing `$$;`. */
function functionStatement(file: string, name: string, through?: RegExp): string {
  const sql = read(`supabase/migrations/${file}`)
  const start = sql.indexOf(`create or replace function ${name}(`)
  expect(start).toBeGreaterThanOrEqual(0)
  const rest = sql.slice(start)
  const end = through ? rest.search(through) : rest.indexOf('\n$$;') + 4
  expect(end).toBeGreaterThan(0)
  return rest.slice(0, through ? end + (rest.match(through)?.[0].length ?? 0) : end)
}

const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'legal_bundle_versions',
  'legal_bundle_version_documents', 'powers_of_attorney', 'power_of_attorney_scopes', 'customer_authorization_documents',
  'authorization_scopes', 'audit_logs', 'customer_contract_signature_requests', 'contract_price_snapshots',
  'contract_publication_versions', 'contract_publications', 'tenant_contract_assignments', 'contract_product_versions',
  'price_plan_versions', 'customer_legal_acceptances', 'customer_contract_acceptances', 'customer_contract_evidence',
  'customer_operation_jobs', 'customer_contract_confirmation_deliveries', 'customer_operation_tasks',
  'customer_contract_events', 'domain_events', 'event_outbox']

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1)
const ACTOR = id('e', 99)
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

type Tenant = { company: string; customer: string; site: string; contract: string; bundle: string; product: string
  plan: string; publication: string; version: string; assignment: string; price: string; pnr: string; n: number }
const tenant = (company: string, n: number, pnr: string): Tenant => ({
  company, n, pnr, customer: id('c', n), site: id('d', n), contract: id('1', n), bundle: id('2', n),
  product: id('5', n * 10 + 1), plan: id('5', n * 10 + 2), publication: id('5', n * 10 + 3), version: id('5', n * 10 + 4),
  assignment: id('5', n * 10 + 5), price: id('5', n * 10 + 6),
})
const TA = tenant(A, 1, '199001011234')
const TB = tenant(B, 2, '198502023456')

let db: PGlite
let tokenCounter = 0
const newToken = () => sha(`dispute-token-${++tokenCounter}`)

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function rpc(name: string, args: unknown[]): Promise<Row> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  return (await q<{ result: Row }>(`select public.${name}(${placeholders}) as result`, args))[0].result
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}
const disputeSha = async () => (await q<{ h: string }>(
  `select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') as h from pg_proc where oid = to_regprocedure($1)`, [DISPUTE_SIGNATURE]))[0].h

async function seedTenant(t: Tenant) {
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, personal_number, email, customer_number)
    values ($1, $2, 'private', $3, $4, $5, $6)`, [t.customer, t.company, `Synthetic ${t.n}`, t.pnr, `c${t.n}@example.invalid`, `K-${t.n}`])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city, facility_id)
    values ($1, $2, $3, 'Street 1', '11122', 'Stockholm', '735999000000000017')`, [t.site, t.company, t.customer])
  await db.query(`insert into public.legal_bundle_versions(id, company_id, status, locked_at, rendered_snapshot, content_sha256, unresolved_variables)
    values ($1, $2, 'published', now(), '{"schema":"gridex_legal_bundle_v5"}', 'x', '{}')`, [t.bundle, t.company])
  await db.query(`insert into public.legal_bundle_version_documents(legal_bundle_version_id, module_key, title, rendered_body,
    content_sha256, template_version, unresolved_variables, sort_order) values ($1, 'terms', 'Villkor', 'Villkorstext', $2, 'v1', '{}', 0)`,
  [t.bundle, sha('Villkorstext')])
  await db.exec(`insert into tenant_contract_assignments(id, company_id) values ('${t.assignment}', '${t.company}');
    insert into contract_publications(id, assignment_id) values ('${t.publication}', '${t.assignment}');
    insert into contract_product_versions(id, status, locked_at, power_of_attorney_required) values ('${t.product}', 'approved', now(), false);
    insert into price_plan_versions(id, status, locked_at) values ('${t.plan}', 'published', now());
    insert into contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, status, locked_at)
      values ('${t.version}', '${t.publication}', '${t.product}', '${t.plan}', '${t.bundle}', 'published', now());
    insert into contract_price_snapshots(id, company_id, contract_id, snapshot_hash) values ('${t.price}', '${t.company}', '${t.contract}', 'price-sha-${t.n}');
    insert into customer_contracts(id, company_id, customer_id, customer_site_id, status, contract_price_snapshot_id,
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_name, contract_number)
      values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', 'pending_signature', '${t.price}', '${t.version}',
        '${t.product}', '${t.plan}', '${t.bundle}', 'Fast elavtal', 'AV-${t.n}');`)
}
async function link(t: Tenant, token = newToken()): Promise<string> {
  await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
    recipient_email, channel, expires_at) values ($1, $2, $3, $4, 'x@example.invalid', 'internal', now() + interval '1 day')`,
  [t.company, t.customer, t.contract, token])
  return token
}
const sign = (token: string) => rpc('gridex_finalize_customer_contract_signature_v2',
  [token, 'hmac:192.0.2.8', 'Vitest UA', '192.0.2.8', false, [], null])
const dispute = (token: string, reason = 'personal_number_wrong', comment: string | null = null) =>
  rpc('gridex_dispute_contract_signature_identity_v1', [token, reason, comment, 'hmac:198.51.100.4', 'Vitest UA'])
/** Staff send a new signing link: the real send path (entrypoint and retained core). */
const send = (t: Tenant, token = newToken()) => rpc('gridex_prepare_customer_contract_signature_request_v1',
  [t.company, t.customer, t.contract, token, 'Kund@Example.invalid', new Date(Date.now() + 86_400_000).toISOString(), ACTOR, 'internal'])
  .then((result) => ({ result, token }))
/** A failure recorded elsewhere (for example a failed website signing) through the event command. */
const failElsewhere = (t: Tenant, key: string) => rpc('gridex_record_customer_contract_event_v1',
  [t.company, t.contract, t.customer, 'signature_failed', new Date().toISOString(), 'Webbsigneringen misslyckades',
    { signature_failure_code: 'website_signing_failed' }, null, null, key])
/** Events of one send share the transaction's created_at; within it the retry precedes the new request. */
const contractEvents = async (t: Tenant) => (await q<{ event_type: string }>(`select event_type from public.customer_contract_events
  where company_id = $1 and customer_contract_id = $2
  order by created_at, case event_type when 'signature_failed' then 0 when 'signature_retry_requested' then 1 else 2 end`, [t.company, t.contract])).map((row) => row.event_type)
const status = async (t: Tenant) => (await q<{ status: string }>(`select status from public.customer_contracts where id = $1`, [t.contract]))[0].status
const count = async (table: string, where = 'true') => (await q<{ n: number }>(`select count(*)::int as n from ${table} where ${where}`))[0].n

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema storage; create schema extensions; create schema gridex_contract_notice_receipts;
    create table storage.buckets(id text, public boolean); create table storage.objects(bucket_id text, name text);
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$select sha256($1)$$;
    create function extensions.digest(text, text) returns bytea language sql immutable as $$select sha256(convert_to($1, 'UTF8'))$$;
    create function extensions.gen_random_bytes(integer) returns bytea language sql as $$select decode(md5(random()::text), 'hex')$$;
    create function public.gridex_new_public_resource_reference(text) returns text language sql as $$select $1 || '_' || gen_random_uuid()::text$$;
    create table gridex_contract_notice_receipts.receipts(event_id uuid, recorded_order bigint, company_id uuid, customer_id uuid,
      contract_id uuid, notice_received_on date, planned_contract_end_on date, stored_ended_at timestamptz);`)
  for (const name of tables) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`create unique index customers_id_company on public.customers(id, company_id);
    create unique index acceptance_dedupe on customer_contract_acceptances(customer_contract_id, acceptance_sha256);
    create unique index evidence_dedupe on customer_contract_evidence(customer_contract_id, evidence_type, evidence_sha256);
    create unique index confirmation_request_dedupe on customer_contract_confirmation_deliveries(signature_request_id);
    create unique index domain_events_idempotency on public.domain_events(company_id, idempotency_key);
    alter table public.customer_contract_events add constraint customer_contract_events_event_type_check check (event_type in (
      'created','signature_requested','signature_failed','signature_retry_requested','signed','activated','updated',
      'termination_notice_received','terminated','cancelled','note'));
    alter table public.audit_logs alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;
    alter table public.customer_operation_tasks alter column company_id set not null, alter column title set not null;
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$begin return; end$$;
    create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$select $1$$;
    create function public.gridex_get_customer_contract_signature_receipt_v1(text) returns jsonb language sql as $$
      select jsonb_build_object('request_id', r.id, 'contract_id', c.id, 'signed_at', c.signed_at)
      from public.customer_contract_signature_requests r join public.customer_contracts c on c.id = r.customer_contract_id where r.token_hash = $1$$;`)
  // The real contract event command and the real status state machine.
  await db.exec(functionStatement('20261215200000_contract_termination_first_notice_wins.sql', 'public.gridex_record_customer_contract_event_v1'))
  await db.exec(functionStatement('20260727167000_customer_contract_state_machine_and_active_invariant.sql',
    'public.gridex_enforce_customer_contract_state_v1', /for each row execute function public\.gridex_enforce_customer_contract_state_v1\(\);/))
  for (const file of ['20261224110000_poa_ended_state_and_signed_evidence_guard.sql', '20261224130000_freeze_poa_acceptance_parties.sql',
    '20261224190000_poa_signing_links.sql', '20261028091248_allow_contract_signature_before_supply_start.sql']) {
    await db.exec(read(`supabase/migrations/${file}`))
  }
  await db.exec(`create function public.gridex_queue_customer_contract_signature_command_v1(
      p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
      p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb)
    returns jsonb language sql as $$select null::jsonb$$;`)
  await db.exec(read('supabase/migrations/20261224260000_poa_validity_choice.sql'))
  await db.exec(EVIDENCE)
  await db.exec(DISPUTE_V1)
  // The current send path exactly as deployed (supabase/schema.sql), with its ACL.
  await db.exec(`create function public.gridex_assert_contract_permission(p_actor_user_id uuid, p_permission text) returns void
    language plpgsql as $$begin if p_actor_user_id is null then raise exception 'permission_denied'; end if; end$$;
    create function public.gridex_assert_contract_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns void
    language plpgsql as $$begin if p_actor_user_id is null or p_company_id is null then raise exception 'permission_denied'; end if; end$$;`)
  await db.exec(schemaFunction('gridex_prepare_signature_before_record_retention_v1'))
  await db.exec(REBIND)
  await db.exec(schemaFunction('gridex_prepare_customer_contract_signature_request_v1'))
  await db.exec(`revoke all on function ${CORE_SIGNATURE} from public;
    revoke all on function ${ENTRY_SIGNATURE} from public; grant execute on function ${ENTRY_SIGNATURE} to service_role;`)
  await db.query(`insert into public.companies(id, name, legal_name, org_number, is_active, lifecycle_status)
    values ($1, 'Alpha El', 'Alpha El AB', '5599999984', true, 'active'), ($2, 'Beta El', 'Beta El AB', '5599999976', true, 'active')`, [A, B])
})
afterAll(async () => { await db.close() })

describe('the forward migration replaces exactly the 20261224481000 dispute body', () => {
  it('starts from the pinned body, keeps profile and grants, and refuses to run twice', async () => {
    expect(await disputeSha()).toBe('ac57514e629c538f5a1a8b0894b54fac66ead0e87e31ce9b560a0bc78fb3d04f')
    const profile = async () => (await q(`select prosecdef, proconfig, proargnames, proacl::text as acl, proowner
      from pg_proc where oid = to_regprocedure($1)`, [DISPUTE_SIGNATURE]))[0]
    const before = await profile()
    await db.exec(SIGNATURE_FAILED)
    expect(await disputeSha()).toBe('5d593e98d4855542415b7724fb0df605e154e17ddcd9fe91faf6908e5478a7a1')
    expect(await profile()).toEqual(before)
    expect(await failure(db.exec(SIGNATURE_FAILED))).toBe('contract_identity_dispute_exact_predecessor_required')
    await db.exec('rollback')
    const grants = await q<{ grantee: string }>(`select grantee from information_schema.routine_privileges
      where routine_name = 'gridex_dispute_contract_signature_identity_v1' and privilege_type = 'EXECUTE' order by grantee`)
    expect(grants.map((row) => row.grantee)).toContain('service_role')
    expect(grants.map((row) => row.grantee)).not.toContain('anon')
    expect(grants.map((row) => row.grantee)).not.toContain('authenticated')
  })

  it('20261224530000 replaces exactly the deployed send core, keeps profile and ACL, and refuses to run twice', async () => {
    const sha = async (signature: string) => (await q<{ h: string }>(
      `select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') as h from pg_proc where oid = to_regprocedure($1)`, [signature]))[0].h
    const profile = async (signature: string) => (await q(`select prosecdef, proconfig, proargnames, proacl::text as acl, proowner
      from pg_proc where oid = to_regprocedure($1)`, [signature]))[0]
    expect(await sha(CORE_SIGNATURE)).toBe('d44782dc8777d72f089c9a4361a81a2dcdcf32aa639a1a312ad4a2b1531c35b5')
    expect(await sha(ENTRY_SIGNATURE)).toBe('b760a13e2388f791046a771fa0d1c79a76a3c1334fb3eff43140abdcdc402577')
    const before = await profile(CORE_SIGNATURE)
    const entryBefore = await profile(ENTRY_SIGNATURE)
    await db.exec(RETRY_EVENT)
    expect(await sha(CORE_SIGNATURE)).toBe('6ac0900d7f8b809196d60712be7ed52d2875d7facaec704d0e0a97812cdcc6b9')
    expect(await sha(ENTRY_SIGNATURE)).toBe('b760a13e2388f791046a771fa0d1c79a76a3c1334fb3eff43140abdcdc402577')
    // H20 stays: the replaced core still checks the permission in the contract's company.
    expect((await q<{ prosrc: string }>('select prosrc from pg_proc where oid = to_regprocedure($1)', [CORE_SIGNATURE]))[0].prosrc)
      .toContain("gridex_assert_contract_permission(p_actor_user_id,p_company_id,'contracts.create')")
    expect(await profile(CORE_SIGNATURE)).toEqual(before)
    expect(await profile(ENTRY_SIGNATURE)).toEqual(entryBefore)
    expect(await failure(db.exec(RETRY_EVENT))).toBe('contract_signature_retry_exact_predecessor_required')
    await db.exec('rollback')
    expect(await q(`select grantee from information_schema.routine_privileges
      where routine_name = 'gridex_prepare_signature_before_record_retention_v1' and grantee <> 'postgres'`)).toEqual([])
  })

  it('20261224531000 replaces exactly the 20261224500000 dispute body and refuses to run twice', async () => {
    const before = (await q(`select prosecdef, proconfig, proargnames, proacl::text as acl
      from pg_proc where oid = to_regprocedure($1)`, [DISPUTE_SIGNATURE]))[0]
    expect(await disputeSha()).toBe('5d593e98d4855542415b7724fb0df605e154e17ddcd9fe91faf6908e5478a7a1')
    await db.exec(ALREADY_FAILED)
    expect(await disputeSha()).toBe('7448196fb68c889ea23315482b904690a71dabb684b3dcc1c723e838a55c74c5')
    expect((await q(`select prosecdef, proconfig, proargnames, proacl::text as acl
      from pg_proc where oid = to_regprocedure($1)`, [DISPUTE_SIGNATURE]))[0]).toEqual(before)
    expect(await failure(db.exec(ALREADY_FAILED))).toBe('contract_identity_dispute_already_failed_exact_predecessor_required')
    await db.exec('rollback')
  })
})

describe('"Stämmer inte" moves the contract to signature_failed', () => {
  beforeEach(async () => {
    await db.query(`select set_config('test.role', 'service_role', false)`)
    await db.exec(`delete from public.audit_logs; delete from public.customer_operation_tasks; delete from public.customer_legal_acceptances;
      delete from public.customer_contract_acceptances; delete from public.customer_contract_evidence;
      delete from public.customer_contract_events; delete from public.event_outbox; delete from public.domain_events;
      delete from public.customer_contract_signature_requests; delete from public.customer_contracts;
      delete from public.contract_price_snapshots; delete from public.contract_publication_versions; delete from public.contract_publications;
      delete from public.tenant_contract_assignments; delete from public.contract_product_versions; delete from public.price_plan_versions;
      delete from public.legal_bundle_version_documents; delete from public.legal_bundle_versions; delete from public.customer_sites;
      delete from public.customers;`)
    await seedTenant(TA)
    await seedTenant(TB)
  })

  it('revokes the links, fails the contract through the event command, and tells staff to send a new link', async () => {
    const token = await link(TA)
    await link(TA)
    const tokenB = await link(TB)
    const result = await dispute(token, 'other', 'Fel person')
    expect(result).toMatchObject({ replayed: false, company_id: A, contract_id: TA.contract, contract_status: 'signature_failed' })

    expect(await status(TA)).toBe('signature_failed')
    const [contract] = await q<{ lifecycle_stage: string; metadata: Row }>(
      `select lifecycle_stage, metadata from public.customer_contracts where id = $1`, [TA.contract])
    expect(contract.lifecycle_stage).toBe('agreement_ready')
    expect(contract.metadata).toMatchObject({ signature_status: 'failed', signature_failure_code: 'identity_disputed',
      recoverable_by_new_signature_attempt: true, identity_dispute_task_id: result.task_id })
    // History, domain event and outbox come from the existing transition path.
    const events = await q(`select company_id, customer_id, event_type, metadata->>'idempotency_key' as key from public.customer_contract_events`)
    expect(events).toEqual([{ company_id: A, customer_id: TA.customer, event_type: 'signature_failed',
      key: `contract-signing-identity-disputed:${result.signature_request_id}` }])
    expect(await q(`select company_id, payload->>'previous_status' as previous, payload->>'new_status' as next from public.domain_events`))
      .toEqual([{ company_id: A, previous: 'pending_signature', next: 'signature_failed' }])
    expect(await count('public.event_outbox', `company_id = '${A}'`)).toBe(1)
    const audit = await q(`select company_id, action, previous_status, new_status, metadata->>'contract_event_id' as event_id from public.audit_logs`)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ company_id: A, action: 'contract_signing_identity_disputed',
      previous_status: 'pending_signature', new_status: 'signature_failed' })
    expect(audit[0].event_id).toBeTruthy()

    const [task] = await q<{ title: string; description: string; metadata: Row; company_id: string }>(
      `select company_id, title, description, metadata from public.customer_operation_tasks`)
    expect(task.company_id).toBe(A)
    expect(task.title).toContain('Signeringen misslyckades')
    expect(task.description).toContain('Signering misslyckades')
    expect(task.description).toContain('skicka sedan en ny signeringslänk')
    expect(task.metadata).toMatchObject({ contractStatus: 'signature_failed', nextStep: 'verify_identity_then_send_new_signing_link' })
    expect(await count('public.customer_contract_signature_requests', `company_id = '${A}' and revoked_at is null`)).toBe(0)

    // Company B is untouched and still signs.
    expect(await status(TB)).toBe('pending_signature')
    expect(await count('public.customer_contract_signature_requests', `company_id = '${B}' and revoked_at is not null`)).toBe(0)
    expect(await count('public.customer_contract_events', `company_id = '${B}'`)).toBe(0)
    expect(await count('public.customer_operation_tasks', `company_id = '${B}'`)).toBe(0)
    await sign(tokenB)
    expect(await status(TB)).toBe('signed')
  })

  it('a repeated click returns the same task and changes nothing more', async () => {
    const token = await link(TA)
    const other = await link(TA)
    const first = await dispute(token)
    const snapshot = async () => ({
      contract: await q(`select status, updated_at, metadata from public.customer_contracts where id = $1`, [TA.contract]),
      events: await count('public.customer_contract_events'), tasks: await count('public.customer_operation_tasks'),
      audit: await count('public.audit_logs'), domain: await count('public.domain_events'),
    })
    const before = await snapshot()
    expect(await dispute(token)).toMatchObject({ replayed: true, task_id: first.task_id, contract_status: 'signature_failed' })
    // The other link of the same contract was stopped by the same dispute.
    expect(await dispute(other, 'not_the_customer')).toMatchObject({ replayed: true, task_id: first.task_id })
    expect(await snapshot()).toEqual(before)
  })

  it('a signed, cancelled or draft contract is refused and nothing changes', async () => {
    const signed = await link(TA)
    const open = await link(TA, newToken())
    await sign(signed)
    expect(await status(TA)).toBe('signed')
    expect(await failure(dispute(signed))).toBe('signature_link_already_used')
    // A link left open on the signed contract cannot fail it either.
    await db.query(`update public.customer_contract_signature_requests set revoked_at = null where token_hash = $1`, [open])
    expect(await failure(dispute(open))).toBe('contract_not_pending_signature')
    expect(await status(TA)).toBe('signed')

    await db.exec(`delete from public.customer_contract_signature_requests where company_id = '${B}';
      delete from public.customer_contracts where company_id = '${B}'; delete from public.contract_price_snapshots where company_id = '${B}';`)
    await db.query(`insert into contract_price_snapshots(id, company_id, contract_id, snapshot_hash) values ($1, $2, $3, 'p')`, [TB.price, B, TB.contract])
    await db.query(`insert into customer_contracts(id, company_id, customer_id, customer_site_id, status, contract_price_snapshot_id,
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_number,
      ended_at, status_reason_code) values ($1, $2, $3, $4, 'cancelled', $5, $6, $7, $8, $9, 'AV-2', now(), 'customer_request')`,
    [TB.contract, B, TB.customer, TB.site, TB.price, TB.version, TB.product, TB.plan, TB.bundle])
    const cancelled = await link(TB)
    expect(await failure(dispute(cancelled))).toBe('contract_not_pending_signature')
    expect(await status(TB)).toBe('cancelled')

    // A draft contract with a stray link is not a signing that can fail.
    await db.exec(`delete from public.customer_contract_signature_requests where company_id = '${B}';
      delete from public.customer_contracts where company_id = '${B}';`)
    await db.query(`insert into customer_contracts(id, company_id, customer_id, customer_site_id, status, contract_price_snapshot_id,
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_number)
      values ($1, $2, $3, $4, 'draft', $5, $6, $7, $8, $9, 'AV-2')`,
    [TB.contract, B, TB.customer, TB.site, TB.price, TB.version, TB.product, TB.plan, TB.bundle])
    const draft = await link(TB)
    expect(await failure(dispute(draft))).toBe('contract_not_pending_signature')
    expect(await status(TB)).toBe('draft')

    expect(await count('public.customer_operation_tasks')).toBe(0)
    expect(await count('public.audit_logs')).toBe(0)
    expect(await count('public.customer_contract_events', `event_type = 'signature_failed'`)).toBe(0)
    expect(await count('public.customer_contract_signature_requests',
      `token_hash in ('${open}', '${draft}') and revoked_at is not null`)).toBe(0)
  })

  it('"Stämmer inte" on an open link of an already failed contract stops the links and tells staff, without a status change', async () => {
    const token = await link(TA)
    const second = await link(TA)
    const tokenB = await link(TB)
    // The signing failed elsewhere (for example on the website) and left the links open.
    await failElsewhere(TA, 'website-signing-failed:1')
    expect(await status(TA)).toBe('signature_failed')
    const metadataBefore = (await q<{ metadata: Row }>(`select metadata from public.customer_contracts where id = $1`, [TA.contract]))[0].metadata
    expect(await contractEvents(TA)).toEqual(['signature_failed'])

    const result = await dispute(token, 'not_the_customer')
    expect(result).toMatchObject({ replayed: false, company_id: A, contract_id: TA.contract,
      contract_status: 'signature_failed', previous_contract_status: 'signature_failed' })
    expect(await status(TA)).toBe('signature_failed')
    // No second failure event: the failure was already recorded; metadata is not rewritten.
    expect(await contractEvents(TA)).toEqual(['signature_failed'])
    expect((await q<{ metadata: Row }>(`select metadata from public.customer_contracts where id = $1`, [TA.contract]))[0].metadata)
      .toEqual(metadataBefore)
    expect(await count('public.customer_contract_signature_requests', `company_id = '${A}' and revoked_at is null`)).toBe(0)

    const tasks = await q<{ id: string; company_id: string; customer_id: string; task_type: string; priority: string
      description: string; metadata: Row }>(`select id, company_id, customer_id, task_type, priority, description, metadata
      from public.customer_operation_tasks`)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ id: result.task_id, company_id: A, customer_id: TA.customer,
      task_type: 'contract_signing_identity_disputed', priority: 'high' })
    expect(tasks[0].description).toContain('Signeringen hade redan misslyckats')
    expect(tasks[0].description).toContain('skicka sedan en ny signeringslänk')
    expect(tasks[0].metadata).toMatchObject({ contractStatus: 'signature_failed', previousContractStatus: 'signature_failed' })
    const audit = await q(`select company_id, previous_status, new_status, metadata->>'contract_already_signature_failed' as already
      from public.audit_logs`)
    expect(audit).toEqual([{ company_id: A, previous_status: 'signature_failed', new_status: 'signature_failed', already: 'true' }])

    // A repeated click on either stopped link returns the same task.
    expect(await dispute(token)).toMatchObject({ replayed: true, task_id: result.task_id, contract_status: 'signature_failed' })
    expect(await dispute(second)).toMatchObject({ replayed: true, task_id: result.task_id })
    expect(await count('public.customer_operation_tasks')).toBe(1)

    // Company B is untouched.
    expect(await status(TB)).toBe('pending_signature')
    expect(await count('public.customer_contract_signature_requests', `company_id = '${B}' and revoked_at is not null`)).toBe(0)
    expect(await count('public.customer_operation_tasks', `company_id = '${B}'`)).toBe(0)
    expect(await count('public.audit_logs', `company_id = '${B}'`)).toBe(0)
    await sign(tokenB)
    expect(await status(TB)).toBe('signed')
  })

  it('the state machine still guards the transition: a direct write to a terminal status is refused', async () => {
    const token = await link(TA)
    await dispute(token)
    expect(await failure(db.query(`update public.customer_contracts set status = 'signed' where id = $1`, [TA.contract])))
      .toBe('customer_contract_transition_not_allowed:signature_failed:signed')
  })

  it('staff send a new link: signature_failed -> pending_signature is a recorded signature_retry_requested event', async () => {
    const first = await link(TA)
    await link(TB)
    await dispute(first)
    const failedAt = (await q<{ metadata: Row }>(`select metadata from public.customer_contracts where id = $1`, [TA.contract]))[0]
      .metadata.signature_failed_at

    const { result, token } = await send(TA)
    expect(result).toMatchObject({ ok: true, company_id: A, contract_id: TA.contract, status: 'pending_signature' })
    expect(await status(TA)).toBe('pending_signature')
    const [contract] = await q<{ lifecycle_stage: string; metadata: Row; updated_by: string }>(
      `select lifecycle_stage, metadata, updated_by from public.customer_contracts where id = $1`, [TA.contract])
    expect(contract.lifecycle_stage).toBe('agreement_ready')
    expect(contract.updated_by).toBe(ACTOR)
    expect(contract.metadata).toMatchObject({ signature_status: 'pending', recoverable_by_new_signature_attempt: false,
      signature_retry_channel: 'internal', signature_failed_at: failedAt })
    expect(contract.metadata.signature_retry_requested_at).toBeTruthy()

    // History: failure, retry, then the new link's request, all in company A.
    expect(await contractEvents(TA)).toEqual(['signature_failed', 'signature_retry_requested', 'signature_requested'])
    const [retry] = await q<{ actor_user_id: string; key: string }>(`select actor_user_id, metadata->>'idempotency_key' as key
      from public.customer_contract_events where event_type = 'signature_retry_requested'`)
    expect(retry.actor_user_id).toBe(ACTOR)
    expect(retry.key).toBe(sha(`${token}:signature_retry_requested`))
    expect(await q(`select company_id, payload->>'previous_status' as previous, payload->>'new_status' as next
      from public.domain_events where payload->>'event_type' = 'signature_retry_requested'`))
      .toEqual([{ company_id: A, previous: 'signature_failed', next: 'pending_signature' }])
    expect(await count('public.event_outbox', `company_id = '${A}'`)).toBe(3)
    // The new link is the only open one and it can be disputed again.
    expect(await q(`select token_hash from public.customer_contract_signature_requests
      where company_id = $1 and revoked_at is null and used_at is null`, [A])).toEqual([{ token_hash: token }])
    expect(await dispute(token, 'not_the_customer')).toMatchObject({ replayed: false, contract_status: 'signature_failed' })
    expect(await count('public.customer_contract_events', `event_type = 'signature_failed'`)).toBe(2)

    // Company B is untouched.
    expect(await status(TB)).toBe('pending_signature')
    expect(await count('public.customer_contract_events', `company_id = '${B}'`)).toBe(0)
    expect(await count('public.domain_events', `company_id = '${B}'`)).toBe(0)
    expect(await count('public.customer_contract_signature_requests', `company_id = '${B}' and revoked_at is not null`)).toBe(0)
  })

  it('a repeat send on a pending contract records no retry; each retry after a new failure is its own event', async () => {
    const first = await link(TA)
    await dispute(first)
    const { token: retried } = await send(TA)
    // Sending again while pending: the earlier link is revoked, no second retry event.
    const { result: again, token: latest } = await send(TA)
    expect(again).toMatchObject({ ok: true, status: 'pending_signature' })
    expect(await contractEvents(TA)).toEqual(['signature_failed', 'signature_retry_requested', 'signature_requested', 'signature_requested'])
    expect(await count('public.customer_contract_signature_requests', `token_hash = '${retried}' and revoked_at is not null`)).toBe(1)

    // Fail again and send again: a second, distinct retry event.
    await dispute(latest)
    await send(TA)
    expect(await count('public.customer_contract_events', `event_type = 'signature_retry_requested'`)).toBe(2)
    expect(await count('public.customer_contract_events', `event_type = 'signature_failed'`)).toBe(2)
    expect(await status(TA)).toBe('pending_signature')
  })

  it('a retry that cannot be recorded rolls the whole send back; there is no direct status write fallback', async () => {
    const first = await link(TA)
    await dispute(first)
    const { token: retried } = await send(TA)
    await dispute(retried)
    const snapshot = async () => ({ status: await status(TA), events: await count('public.customer_contract_events'),
      links: await count('public.customer_contract_signature_requests'), domain: await count('public.domain_events'),
      metadata: (await q(`select metadata from public.customer_contracts where id = $1`, [TA.contract]))[0] })
    const before = await snapshot()
    // Reusing the first retry's link token replays that retry key: refused, nothing written.
    expect(await failure(send(TA, retried))).toBe('signature_request_retry_transition_failed')
    expect(await snapshot()).toEqual(before)
    expect(before.status).toBe('signature_failed')
  })

  it('a signed contract cannot get a new link, and company B cannot send for company A', async () => {
    const token = await link(TA)
    await sign(token)
    expect(await failure(send(TA))).toBe('signature_request_contract_already_finalized')
    expect(await failure(rpc('gridex_prepare_customer_contract_signature_request_v1',
      [B, TA.customer, TA.contract, newToken(), 'x@example.invalid', new Date(Date.now() + 86_400_000).toISOString(), ACTOR, 'internal'])))
      .toBe('signature_request_contract_not_found_for_tenant')
    expect(await count('public.customer_contract_events', `event_type = 'signature_retry_requested'`)).toBe(0)
    expect(await status(TA)).toBe('signed')
  })
})
