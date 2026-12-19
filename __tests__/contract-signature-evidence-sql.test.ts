// 6B short term (fullmakt/signering, samlad åtgärdsplan 2026-12-19 row 11v):
// the contract stores the raw signer IP next to its HMAC and the personal
// number in its identity snapshot, as the fullmakt does; the "Stämmer inte"
// button stops the signing and records a staff follow-up in the same company.
// Runs the real forward migrations 20261219480000 and 20261219481000 in
// PostgreSQL (PGlite) over table columns from supabase/schema.sql, after the
// finalize body they change (20261219260000) and its predecessors. Two
// companies prove isolation. Not hosted RLS or production qualification.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const EVIDENCE = read('supabase/migrations/20261219480000_contract_signature_raw_ip_and_identity.sql')
const DISPUTE = read('supabase/migrations/20261219481000_contract_signature_identity_dispute.sql')

const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'legal_bundle_versions',
  'legal_bundle_version_documents', 'powers_of_attorney', 'power_of_attorney_scopes', 'customer_authorization_documents',
  'authorization_scopes', 'audit_logs', 'customer_contract_signature_requests', 'contract_price_snapshots',
  'contract_publication_versions', 'contract_publications', 'tenant_contract_assignments', 'contract_product_versions',
  'price_plan_versions', 'customer_legal_acceptances', 'customer_contract_acceptances', 'customer_contract_evidence',
  'customer_operation_jobs', 'customer_contract_confirmation_deliveries', 'customer_operation_tasks']

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1)
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const POA_TITLE = 'Fullmakt', POA_BODY = 'Kunden ger fullmaktshavaren rätt att byta elleverantör.'
const FINALIZE_SIGNATURE = 'public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)'

type Tenant = { company: string; customer: string; site: string; contract: string; bundle: string; doc: string; product: string
  plan: string; publication: string; version: string; assignment: string; price: string; pnr: string; n: number }
const tenant = (company: string, n: number, pnr: string): Tenant => ({
  company, n, pnr, customer: id('c', n), site: id('d', n), contract: id('1', n), bundle: id('2', n), doc: id('3', n),
  product: id('5', n * 10 + 1), plan: id('5', n * 10 + 2), publication: id('5', n * 10 + 3), version: id('5', n * 10 + 4),
  assignment: id('5', n * 10 + 5), price: id('5', n * 10 + 6),
})
const TA = tenant(A, 1, '199001011234')
const TB = tenant(B, 2, '198502023456')

let db: PGlite
let tokenCounter = 0
const newToken = () => sha(`token-${++tokenCounter}`)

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
const prosrcSha = async () => (await q<{ h: string }>(
  `select encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') as h from pg_proc where oid = to_regprocedure($1)`, [FINALIZE_SIGNATURE]))[0].h

async function seedTenant(t: Tenant, poaRequired: boolean) {
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, personal_number, email, customer_number)
    values ($1, $2, 'private', $3, $4, $5, $6)`, [t.customer, t.company, `Synthetic ${t.n}`, t.pnr, `c${t.n}@example.invalid`, `K-${t.n}`])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city, facility_id)
    values ($1, $2, $3, 'Street 1', '11122', 'Stockholm', '735999000000000017')`, [t.site, t.company, t.customer])
  await db.query(`insert into public.legal_bundle_versions(id, company_id, status, locked_at, rendered_snapshot, content_sha256, unresolved_variables)
    values ($1, $2, 'published', now(), '{"schema":"gridex_legal_bundle_v5"}', 'x', '{}')`, [t.bundle, t.company])
  await db.query(`insert into public.legal_bundle_version_documents(id, legal_bundle_version_id, module_key, title, rendered_body,
    content_sha256, template_version, unresolved_variables) values ($1, $2, 'power_of_attorney', $3, $4, $5, 'v1', '{}')`,
  [t.doc, t.bundle, POA_TITLE, POA_BODY, sha(`${POA_TITLE}\n${POA_BODY}`)])
  await db.query(`insert into public.legal_bundle_version_documents(legal_bundle_version_id, module_key, title, rendered_body,
    content_sha256, template_version, unresolved_variables, sort_order) values ($1, 'terms', 'Villkor', 'Villkorstext', $2, 'v1', '{}', 0)`,
  [t.bundle, sha('Villkorstext')])
  await db.exec(`insert into tenant_contract_assignments(id, company_id) values ('${t.assignment}', '${t.company}');
    insert into contract_publications(id, assignment_id) values ('${t.publication}', '${t.assignment}');
    insert into contract_product_versions(id, status, locked_at, power_of_attorney_required) values ('${t.product}', 'approved', now(), ${poaRequired});
    insert into price_plan_versions(id, status, locked_at) values ('${t.plan}', 'published', now());
    insert into contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, status, locked_at)
      values ('${t.version}', '${t.publication}', '${t.product}', '${t.plan}', '${t.bundle}', 'published', now());
    insert into contract_price_snapshots(id, company_id, contract_id, snapshot_hash) values ('${t.price}', '${t.company}', '${t.contract}', 'price-sha-${t.n}');
    insert into customer_contracts(id, company_id, customer_id, customer_site_id, status, contract_price_snapshot_id,
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_name, contract_number)
      values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', 'pending_signature', '${t.price}', '${t.version}',
        '${t.product}', '${t.plan}', '${t.bundle}', 'Fast elavtal', 'AV-${t.n}');`)
}
async function link(t: Tenant, token = newToken(), contract = t.contract, company = t.company): Promise<string> {
  await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
    recipient_email, channel, expires_at) values ($1, $2, $3, $4, 'x@example.invalid', 'internal', now() + interval '1 day')`,
  [company, t.customer, contract, token])
  return token
}
const sign = (token: string, ip: string | null, poa = false) => rpc('gridex_finalize_customer_contract_signature_v2',
  [token, ip ? `hmac:${ip}` : null, 'Vitest UA', ip, poa, poa ? ['supplier_switch'] : [], poa ? 'ops_online_poa_v1' : null])
const dispute = (token: string, reason = 'personal_number_wrong', comment: string | null = null) =>
  rpc('gridex_dispute_contract_signature_identity_v1', [token, reason, comment, 'hmac:198.51.100.4', 'Vitest UA'])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema storage; create schema extensions;
    create table storage.buckets(id text, public boolean); create table storage.objects(bucket_id text, name text);
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$select sha256($1)$$;
    create function public.gridex_new_public_resource_reference(text) returns text language sql as $$select $1 || '_' || gen_random_uuid()::text$$;`)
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
    alter table public.audit_logs alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;
    alter table public.customer_operation_tasks alter column company_id set not null, alter column title set not null;
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$begin return; end$$;
    create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$select $1$$;
    create function public.gridex_get_customer_contract_signature_receipt_v1(text) returns jsonb language sql as $$
      select jsonb_build_object('request_id', r.id, 'contract_id', c.id, 'signed_at', c.signed_at)
      from public.customer_contract_signature_requests r join public.customer_contracts c on c.id = r.customer_contract_id where r.token_hash = $1$$;
    create function public.gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamptz, text, jsonb, uuid, uuid, text)
      returns jsonb language sql as $$select '{}'::jsonb$$;`)
  for (const file of ['20261219110000_poa_ended_state_and_signed_evidence_guard.sql', '20261219130000_freeze_poa_acceptance_parties.sql',
    '20261219190000_poa_signing_links.sql', '20261028091248_allow_contract_signature_before_supply_start.sql']) {
    await db.exec(read(`supabase/migrations/${file}`))
  }
  // Bounded fixture of the v1 command that 20261219260000 wraps (not exercised here).
  await db.exec(`create function public.gridex_queue_customer_contract_signature_command_v1(
      p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
      p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb)
    returns jsonb language sql as $$select null::jsonb$$;`)
  await db.exec(read('supabase/migrations/20261219260000_poa_validity_choice.sql'))
  await db.query(`insert into public.companies(id, name, legal_name, org_number, is_active, lifecycle_status)
    values ($1, 'Alpha El', 'Alpha El AB', '5599999984', true, 'active'), ($2, 'Beta El', 'Beta El AB', '5599999976', true, 'active')`, [A, B])
})
afterAll(async () => { await db.close() })

describe('the forward migration replaces exactly the expected finalize body', () => {
  it('starts from the 20261219260000 body, keeps the profile and grants, and refuses to run twice', async () => {
    expect(await prosrcSha()).toBe('add96ef63ebd08a90a3cd78c9b42019214e34ca63b4dcb575acec4be417a96ca')
    const profile = async () => (await q(`select prosecdef, proconfig, proargnames, proacl::text as acl, proowner
      from pg_proc where oid = to_regprocedure($1)`, [FINALIZE_SIGNATURE]))[0]
    const before = await profile()
    await db.exec(EVIDENCE)
    await db.exec(DISPUTE)
    expect(await prosrcSha()).toBe('1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6')
    expect(await profile()).toEqual(before)
    expect(await failure(db.exec(EVIDENCE))).toBe('contract_signature_finalize_exact_predecessor_required')
    await db.exec('rollback')
    const grants = await q<{ grantee: string }>(`select grantee from information_schema.routine_privileges
      where routine_name = 'gridex_dispute_contract_signature_identity_v1' and privilege_type = 'EXECUTE' order by grantee`)
    expect(grants.map((row) => row.grantee)).not.toContain('anon')
    expect(grants.map((row) => row.grantee)).not.toContain('authenticated')
    expect(grants.map((row) => row.grantee)).toContain('service_role')
  })
})

describe('contract signing stores the raw IP and the personal number', () => {
  beforeEach(async () => {
    await db.query(`select set_config('test.role', 'service_role', false)`)
    await db.exec(`delete from public.power_of_attorney_scopes; delete from public.powers_of_attorney; delete from public.audit_logs;
      delete from public.customer_legal_acceptances; delete from public.customer_contract_acceptances; delete from public.customer_contract_evidence;
      delete from public.customer_operation_tasks; delete from public.customer_contract_signature_requests; delete from public.customer_contracts;
      delete from public.contract_price_snapshots; delete from public.contract_publication_versions; delete from public.contract_publications;
      delete from public.tenant_contract_assignments; delete from public.contract_product_versions; delete from public.price_plan_versions;
      delete from public.legal_bundle_version_documents; delete from public.legal_bundle_versions; delete from public.customer_sites;
      delete from public.customers;`)
    await seedTenant(TA, false)
    await seedTenant(TB, false)
  })

  const evidence = async (t: Tenant) => (await q(`select c.signature_snapshot, c.signature_snapshot_sha256, c.signed_ip_hash,
      encode(sha256(convert_to(c.signature_snapshot::text, 'UTF8')), 'hex') as recomputed,
      (select evidence_snapshot from public.customer_contract_evidence e where e.customer_contract_id = c.id and e.company_id = c.company_id) as evidence,
      (select customer_identity_snapshot from public.customer_contract_acceptances a where a.customer_contract_id = c.id and a.company_id = c.company_id) as acceptance_identity,
      (select array_agg(distinct accepted_ip) from public.customer_legal_acceptances l where l.contract_id = c.id and l.company_id = c.company_id) as legal_ips,
      (select array_agg(distinct accepted_ip_hash) from public.customer_legal_acceptances l where l.contract_id = c.id and l.company_id = c.company_id) as legal_ip_hashes
    from public.customer_contracts c where c.id = $1 and c.company_id = $2`, [t.contract, t.company]))[0]

  it('company A: the raw IP sits next to the HMAC, the snapshot holds the personal number, and the hash binds both', async () => {
    await sign(await link(TA), '192.0.2.8')
    const row = await evidence(TA)
    const snapshot = row.signature_snapshot as Row
    expect(snapshot.request_evidence).toEqual({ ip_address: '192.0.2.8', ip_address_source: 'signer_reported', ip_hash: 'hmac:192.0.2.8', user_agent: 'Vitest UA' })
    expect(snapshot.customer_identity_snapshot).toMatchObject({ customer_id: TA.customer, personal_number: TA.pnr })
    expect(row.signed_ip_hash).toBe('hmac:192.0.2.8')
    expect(row.signature_snapshot_sha256).toBe(row.recomputed)
    expect(row.evidence).toEqual(snapshot)
    expect(row.acceptance_identity).toMatchObject({ personal_number: TA.pnr })
    expect(row.legal_ips).toEqual(['192.0.2.8'])
    expect(row.legal_ip_hashes).toEqual(['hmac:192.0.2.8'])
  })

  it('company B signs with its own token: its own customer and IP; company A is untouched', async () => {
    const tokenA = await link(TA)
    await sign(await link(TB), '2001:db8::5')
    const b = await evidence(TB)
    expect((b.signature_snapshot as Row).customer_identity_snapshot).toMatchObject({ customer_id: TB.customer, personal_number: TB.pnr })
    expect(((b.signature_snapshot as Row).request_evidence as Row).ip_address).toBe('2001:db8::5')
    expect(JSON.stringify(b)).not.toContain(TA.pnr)
    expect(await q(`select status, signature_snapshot from public.customer_contracts where id = $1`, [TA.contract]))
      .toEqual([{ status: 'pending_signature', signature_snapshot: {} }])
    expect(await q(`select count(*)::int as n from public.customer_legal_acceptances where company_id = $1`, [A])).toEqual([{ n: 0 }])
    // A's link still signs A's contract with A's identity afterwards.
    await sign(tokenA, '192.0.2.9')
    expect(((await evidence(TA)).signature_snapshot as Row).customer_identity_snapshot).toMatchObject({ personal_number: TA.pnr })
  })

  it('with a fullmakt both the contract and the fullmakt keep the raw IP', async () => {
    await db.query(`update public.contract_product_versions set power_of_attorney_required = true where id = $1`, [TA.product])
    await sign(await link(TA), '192.0.2.10', true)
    const row = await evidence(TA)
    expect(((row.signature_snapshot as Row).request_evidence as Row).ip_address).toBe('192.0.2.10')
    expect(await q(`select accepted_ip, signer_identity_number from public.powers_of_attorney where company_id = $1`, [A]))
      .toEqual([{ accepted_ip: '192.0.2.10', signer_identity_number: TA.pnr }])
  })

  it('no IP or an unusable one: the contract still signs, ip_address is null and nothing invents an address', async () => {
    await sign(await link(TA), null)
    expect(((await evidence(TA)).signature_snapshot as Row).request_evidence).toMatchObject({ ip_address: null, ip_hash: null })
    await sign(await link(TB), '10.0.0.0/8')
    const b = await evidence(TB)
    expect(((b.signature_snapshot as Row).request_evidence as Row).ip_address).toBeNull()
    expect(await q(`select count(*)::int as n, count(accepted_ip)::int as with_ip from public.customer_legal_acceptances where company_id = $1`, [B]))
      .toEqual([{ n: 1, with_ip: 0 }])
  })

  it('a business customer without a personal number gets no personal_number key', async () => {
    await db.query(`update public.customers set customer_type = 'business', personal_number = null, company_name = 'Firma AB',
      identity_number = '5560000001' where id = $1`, [TA.customer])
    await sign(await link(TA), '192.0.2.8')
    expect((await evidence(TA)).signature_snapshot as Row).not.toHaveProperty('customer_identity_snapshot.personal_number')
  })

  it('a private customer with only identity_number uses it, as the fullmakt does', async () => {
    await db.query(`update public.customers set personal_number = null, identity_number = '197001011239' where id = $1`, [TA.customer])
    await sign(await link(TA), '192.0.2.8')
    expect(((await evidence(TA)).signature_snapshot as Row).customer_identity_snapshot).toMatchObject({ personal_number: '197001011239' })
  })
})

describe('"Stämmer inte" stops the signing and records a staff follow-up in the same company', () => {
  beforeEach(async () => {
    await db.query(`select set_config('test.role', 'service_role', false)`)
    await db.exec(`delete from public.audit_logs; delete from public.customer_operation_tasks; delete from public.customer_legal_acceptances;
      delete from public.customer_contract_acceptances; delete from public.customer_contract_evidence;
      delete from public.customer_contract_signature_requests; delete from public.customer_contracts;
      delete from public.contract_price_snapshots; delete from public.contract_publication_versions; delete from public.contract_publications;
      delete from public.tenant_contract_assignments; delete from public.contract_product_versions; delete from public.price_plan_versions;
      delete from public.legal_bundle_version_documents; delete from public.legal_bundle_versions; delete from public.customer_sites;
      delete from public.customers;`)
    await seedTenant(TA, false)
    await seedTenant(TB, false)
  })

  it('revokes every open link of the contract, creates one high-priority task for the customer and audits it', async () => {
    const token = await link(TA)
    const older = await link(TA)
    const tokenB = await link(TB)
    const result = await dispute(token, 'other', '  Fel person  ')
    expect(result).toMatchObject({ replayed: false, company_id: A, contract_id: TA.contract })
    const tasks = await q(`select company_id, customer_id, task_type, status, priority, description, metadata from public.customer_operation_tasks`)
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({ company_id: A, customer_id: TA.customer, task_type: 'contract_signing_identity_disputed',
      status: 'open', priority: 'high', metadata: { contractId: TA.contract, reasonCode: 'other', comment: 'Fel person', ipHash: 'hmac:198.51.100.4' } })
    expect(String(tasks[0].description)).toContain('Fel person')
    expect(result.task_id).toBeTruthy()
    const requests = await q<{ token_hash: string; revoked: boolean; company_id: string }>(`select token_hash, revoked_at is not null as revoked, company_id
      from public.customer_contract_signature_requests order by token_hash`)
    expect(requests.filter((row) => row.company_id === A).every((row) => row.revoked)).toBe(true)
    expect(requests.find((row) => row.token_hash === tokenB)?.revoked).toBe(false)
    // The 20261219481000 body only; 20261219500000 replaces it and moves the contract to signature_failed
    // (contract-signing-identity-dispute-signature-failed-sql.test.ts).
    expect(await q(`select status from public.customer_contracts where id = $1`, [TA.contract])).toEqual([{ status: 'pending_signature' }])
    expect(await q(`select company_id, action, entity_id from public.audit_logs`))
      .toEqual([{ company_id: A, action: 'contract_signing_identity_disputed', entity_id: TA.contract }])
    // The stopped link no longer signs, the other one neither; a repeated click returns the same task.
    expect(await failure(sign(token, '192.0.2.8'))).toBe('signature_link_revoked')
    expect(await failure(sign(older, '192.0.2.8'))).toBe('signature_link_revoked')
    expect(await dispute(token, 'other', 'Fel person')).toMatchObject({ replayed: true, task_id: result.task_id })
    expect(await q(`select count(*)::int as n from public.customer_operation_tasks`)).toEqual([{ n: 1 }])
    // Company B's link is untouched and still signs.
    await sign(tokenB, '192.0.2.20')
    expect(await q(`select status from public.customer_contracts where id = $1`, [TB.contract])).toEqual([{ status: 'signed' }])
  })

  it('a link of company A that points at company B\'s contract is refused and changes nothing', async () => {
    const forged = await link(TA, newToken(), TB.contract, A)
    const tokenB = await link(TB)
    expect(await failure(dispute(forged))).toBe('signature_exact_locked_chain_invalid')
    expect(await q(`select count(*)::int as n from public.customer_operation_tasks`)).toEqual([{ n: 0 }])
    expect(await q(`select count(*)::int as n from public.customer_contract_signature_requests where revoked_at is not null`)).toEqual([{ n: 0 }])
    expect(await q(`select count(*)::int as n from public.audit_logs`)).toEqual([{ n: 0 }])
    await sign(tokenB, '192.0.2.21')
    expect(await q(`select status from public.customer_contracts where id = $1`, [TB.contract])).toEqual([{ status: 'signed' }])
  })

  it('a link whose customer is not the contract\'s customer is refused', async () => {
    const token = newToken()
    await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
      recipient_email, channel, expires_at) values ($1, $2, $3, $4, 'x@example.invalid', 'internal', now() + interval '1 day')`,
    [A, TB.customer, TA.contract, token])
    expect(await failure(dispute(token))).toBe('signature_exact_locked_chain_invalid')
    expect(await q(`select count(*)::int as n from public.customer_operation_tasks`)).toEqual([{ n: 0 }])
  })

  it('refuses a signed, an expired, an unknown or an unreasoned dispute, and any caller but service_role', async () => {
    const signed = await link(TA)
    await sign(signed, '192.0.2.8')
    expect(await failure(dispute(signed))).toBe('signature_link_already_used')
    const expired = newToken()
    await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
      recipient_email, channel, created_at, expires_at) values ($1, $2, $3, $4, 'x@example.invalid', 'internal', now() - interval '2 days', now() - interval '1 day')`,
    [B, TB.customer, TB.contract, expired])
    expect(await failure(dispute(expired))).toBe('signature_link_expired')
    expect(await failure(dispute(sha('never-issued')))).toBe('signature_link_not_found')
    expect(await failure(dispute('not-a-token'))).toBe('signature_token_invalid')
    const open = await link(TB)
    expect(await failure(dispute(open, 'because'))).toBe('signature_identity_dispute_reason_invalid')
    expect(await failure(dispute(open, 'other', '   '))).toBe('signature_identity_dispute_comment_required')
    expect(await failure(dispute(open, 'personal_number_wrong', 'x'.repeat(1001)))).toBe('signature_identity_dispute_comment_too_long')
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(dispute(open))).toBe('signature_service_role_required')
    await db.query(`select set_config('test.role', 'service_role', false)`)
    expect(await q(`select count(*)::int as n from public.customer_operation_tasks`)).toEqual([{ n: 0 }])
    expect(await q(`select count(*)::int as n from public.customer_contract_signature_requests where revoked_at is not null`)).toEqual([{ n: 0 }])
  })
})
