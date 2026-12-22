// Avtalsmallar step C: the filled contract template is frozen on the signing request
// (20261224770000) and signed with its checkboxes (20261224771000).
// Runs the real forward migrations in PostgreSQL (PGlite) over table columns from
// supabase/schema.sql, after the finalize body they change (20261224260000 + 20261224480000).
// The v1 signature command is a bounded fixture (it inserts and revokes requests the way
// gridex_prepare_customer_contract_signature_request_v1 does). Two companies prove isolation.
// Not hosted RLS or production qualification.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { CONTRACT_DOCUMENT_CUSTOMER_KINDS, CONTRACT_DOCUMENT_PRODUCT_KEYS } from '@/lib/contract-documents/registry'
import { canonicalJson, renderContractDocument, type RenderedContractDocument } from '@/lib/contract-documents/render'
import type { ContractDocumentCustomerKind, ContractDocumentProductKey } from '@/lib/contract-documents/registry'
import { COMPANY_B, starterSource, syntheticValues, templateInput } from './helpers/contractDocumentFixtures'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const FREEZE = read('supabase/migrations/20261224770000_contract_document_signing_freeze.sql')
const FINALIZE = read('supabase/migrations/20261224771000_contract_document_signing_finalize.sql')
const FINALIZE_SIGNATURE = 'public.gridex_finalize_customer_contract_signature_v2(text,text,text,text,boolean,text[],text)'

const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'legal_bundle_versions',
  'legal_bundle_version_documents', 'powers_of_attorney', 'power_of_attorney_scopes', 'customer_authorization_documents',
  'authorization_scopes', 'audit_logs', 'customer_contract_signature_requests', 'contract_price_snapshots',
  'contract_publication_versions', 'contract_publications', 'tenant_contract_assignments', 'contract_product_versions',
  'price_plan_versions', 'customer_legal_acceptances', 'customer_contract_acceptances', 'customer_contract_evidence',
  'customer_operation_jobs', 'customer_contract_confirmation_deliveries', 'customer_operation_tasks']

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), ACTOR = id('e', 1)
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const json = (value: unknown) => value === null || value === undefined ? null : JSON.stringify(value)
const POA_TITLE = 'Fullmakt', POA_BODY = 'Kunden ger fullmaktshavaren rätt att byta elleverantör.'
const ISSUED_AT = '2027-02-03T13:05:00.000Z'

type Tenant = { company: string; customer: string; site: string; contract: string; bundle: string; doc: string; product: string
  plan: string; publication: string; version: string; assignment: string; price: string; n: number; kind: ContractDocumentCustomerKind
  number: string }
const tenant = (company: string, n: number, kind: ContractDocumentCustomerKind): Tenant => ({
  company, n, kind, number: `AV-${n}`, customer: id('c', n), site: id('d', n), contract: id('1', n), bundle: id('2', n), doc: id('3', n),
  product: id('5', n * 10 + 1), plan: id('5', n * 10 + 2), publication: id('5', n * 10 + 3), version: id('5', n * 10 + 4),
  assignment: id('5', n * 10 + 5), price: id('5', n * 10 + 6),
})
const PRIVATE_A = tenant(A, 1, 'private')
const BUSINESS_A = tenant(A, 2, 'business')
const PRIVATE_B = tenant(B, 3, 'private')
const TEMPLATE = (company: string, product: ContractDocumentProductKey, kind: ContractDocumentCustomerKind) =>
  id('7', (company === A ? 100 : 200) + CONTRACT_DOCUMENT_PRODUCT_KEYS.indexOf(product) * 2 + CONTRACT_DOCUMENT_CUSTOMER_KINDS.indexOf(kind))
const VERSION = (company: string, product: ContractDocumentProductKey, kind: ContractDocumentCustomerKind) =>
  id('8', (company === A ? 100 : 200) + CONTRACT_DOCUMENT_PRODUCT_KEYS.indexOf(product) * 2 + CONTRACT_DOCUMENT_CUSTOMER_KINDS.indexOf(kind))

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

function rendered(t: Pick<Tenant, 'company' | 'kind' | 'number'>, product: ContractDocumentProductKey = 'kvartspris',
  change: (values: ReturnType<typeof syntheticValues>) => void = () => {}): RenderedContractDocument {
  const values = syntheticValues(product, t.kind, t.company === B ? { company: COMPANY_B } : {})
  values.avtal.nummer = t.number
  // Some starter templates have no campaign section; the renderer then refuses a campaign.
  if (!starterSource(product, t.kind).includes('{{#om kampanj}}')) {
    values.pris.kampanj = null
    values.pris.kampanjperiod = null
  }
  change(values)
  return renderContractDocument({
    template: templateInput(starterSource(product, t.kind), product, t.kind, VERSION(t.company, product, t.kind)),
    values, issuedAt: ISSUED_AT,
  })
}

async function seedTemplates(company: string) {
  for (const product of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
    for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
      const source = starterSource(product, kind)
      await db.query(`insert into public.contract_document_templates(id, company_id, product_key, customer_kind) values ($1, $2, $3, $4)`,
        [TEMPLATE(company, product, kind), company, product, kind])
      await db.query(`insert into public.contract_document_template_versions(id, template_id, company_id, body_sha256, status)
        values ($1, $2, $3, $4, 'published')`, [VERSION(company, product, kind), TEMPLATE(company, product, kind), company, sha(source)])
    }
  }
}

async function seedTenant(t: Tenant, poaRequired = true) {
  const business = t.kind === 'business'
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, company_name, personal_number, org_number, email, customer_number)
    values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [t.customer, t.company, business ? 'business' : 'private',
    business ? 'Exempelbolaget AB' : `Synthetic ${t.n}`, business ? 'Exempelbolaget AB' : null,
    business ? null : '199003152346', business ? '5599222220' : null, `c${t.n}@example.invalid`, `K-${t.n}`])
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
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_name, contract_number,
      business_representative_name, updated_at)
      values ('${t.contract}', '${t.company}', '${t.customer}', '${t.site}', 'pending_signature', '${t.price}', '${t.version}',
        '${t.product}', '${t.plan}', '${t.bundle}', 'Elavtal', '${t.number}', ${business ? "'Bertil Exempel'" : 'null'}, '2027-02-03T12:00:00Z');`)
}

const updatedAt = async (t: Tenant) => (await q<{ u: string }>(`select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as u
  from public.customer_contracts where id = $1`, [t.contract]))[0].u

// PostgREST runs a service-role call as SET ROLE service_role; the command checks that setting.
async function queued(t: Tenant, command: string, doc: RenderedContractDocument | Row | null, token: string | null = newToken(),
  expected?: string | null): Promise<Row | null> {
  const expectedUpdatedAt = expected === undefined ? (doc ? await updatedAt(t) : null) : expected
  await db.exec('begin; set local role service_role;')
  try {
    const result = await db.query<{ result: Row | null }>(`select public.gridex_queue_customer_contract_signature_command_v3($1, $2, $3, $4,
      'x@example.invalid', 'internal', 72, $5, null, $6::jsonb, null, $7::jsonb, $8::timestamptz) as result`,
    [t.company, t.customer, t.contract, ACTOR, command, token ? json({ token_hash: token }) : null, json(doc), expectedUpdatedAt])
    await db.exec('commit')
    return result.rows[0].result
  } catch (error) {
    await db.exec('rollback')
    throw error
  }
}
const requestOf = async (token: string) => (await q(`select * from public.customer_contract_signature_requests where token_hash = $1`, [token]))[0]
const finalize = (token: string, options: { poa?: boolean; scopes?: string[]; checkboxes?: string[] | null } = {}) => {
  const poa = options.poa ?? false
  const args = [token, 'hmac:192.0.2.8', 'Vitest UA', '192.0.2.8', poa, options.scopes ?? (poa ? ['supplier_switch'] : []),
    poa ? 'ops_online_poa_v1' : null]
  return options.checkboxes === null
    ? rpc('gridex_finalize_customer_contract_signature_v2', args)
    : rpc('gridex_finalize_customer_contract_signature_v3', [...args, options.checkboxes ?? []])
}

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
  // Columns added after schema.sql was dumped (20261224620000, 20261224740000) and the template
  // catalogue (20261224730000), reduced to what these functions read.
  await db.exec(`alter table public.customer_contracts add column notice_days integer,
      add column business_representative_name text, add column business_representative_personal_number text,
      add column discount_months integer;
    create table public.contract_document_templates(id uuid primary key, company_id uuid not null, product_key text not null,
      customer_kind text not null);
    create table public.contract_document_template_versions(id uuid primary key, template_id uuid not null, company_id uuid not null,
      body_sha256 text not null, status text not null);
    create unique index customers_id_company on public.customers(id, company_id);
    create unique index acceptance_dedupe on customer_contract_acceptances(customer_contract_id, acceptance_sha256);
    create unique index evidence_dedupe on customer_contract_evidence(customer_contract_id, evidence_type, evidence_sha256);
    create unique index confirmation_request_dedupe on customer_contract_confirmation_deliveries(signature_request_id);
    alter table public.audit_logs alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$begin return; end$$;
    create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$select $1$$;
    create function public.gridex_get_customer_contract_signature_receipt_v1(text) returns jsonb language sql as $$
      select jsonb_build_object('request_id', r.id, 'contract_id', c.id, 'signed_at', c.signed_at)
      from public.customer_contract_signature_requests r join public.customer_contracts c on c.id = r.customer_contract_id where r.token_hash = $1$$;
    create function public.gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamptz, text, jsonb, uuid, uuid, text)
      returns jsonb language sql as $$select '{}'::jsonb$$;`)
  for (const file of ['20261224110000_poa_ended_state_and_signed_evidence_guard.sql', '20261224130000_freeze_poa_acceptance_parties.sql',
    '20261224190000_poa_signing_links.sql', '20261028091248_allow_contract_signature_before_supply_start.sql']) {
    await db.exec(read(`supabase/migrations/${file}`))
  }
  // Bounded fixture of the v1 signature command: revokes the earlier unused links, inserts the
  // request, then updates its metadata (as v1 does), and replays by command key.
  await db.exec(`create function public.gridex_queue_customer_contract_signature_command_v1(
      p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
      p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb)
    returns jsonb language plpgsql as $$
    declare r public.customer_contract_signature_requests%rowtype;
      k text := 'contract_signature_command:' || coalesce(p_command_id::text, 'initial:' || p_contract_id::text);
    begin
      select * into r from public.customer_contract_signature_requests where company_id = p_company_id and metadata->>'signature_command_key' = k;
      if found then return jsonb_build_object('request', jsonb_build_object('request_id', r.id), 'replayed', true); end if;
      if p_mail is null then return null; end if;
      update public.customer_contract_signature_requests set revoked_at = now()
        where company_id = p_company_id and customer_contract_id = p_contract_id and used_at is null and revoked_at is null;
      update public.customer_contracts set updated_at = now() where id = p_contract_id and company_id = p_company_id;
      insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash, recipient_email,
        channel, expires_at, metadata)
      values (p_company_id, p_customer_id, p_contract_id, p_mail->>'token_hash', p_recipient_email, p_channel,
        now() + make_interval(secs => p_expires_in_hours * 3600), jsonb_build_object('signature_command_key', k))
      returning * into r;
      update public.customer_contract_signature_requests set metadata = metadata || jsonb_build_object('signature_command_result', 'ok')
        where id = r.id;
      return jsonb_build_object('request', jsonb_build_object('request_id', r.id), 'replayed', false);
    end $$;`)
  await db.exec(read('supabase/migrations/20261224260000_poa_validity_choice.sql'))
  await db.exec(read('supabase/migrations/20261224480000_contract_signature_raw_ip_and_identity.sql'))
  await db.query(`insert into public.companies(id, name, legal_name, org_number, is_active, lifecycle_status)
    values ($1, 'Alpha El', 'Alpha El AB', '5599999984', true, 'active'), ($2, 'Beta El', 'Beta El AB', '5599999976', true, 'active')`, [A, B])
})
afterAll(async () => { await db.close() })

describe('the forward migrations', () => {
  it('replace exactly the expected finalize body, keep its profile and grants, and refuse to run twice', async () => {
    expect(await prosrcSha()).toBe('1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6')
    const profile = async () => (await q(`select prosecdef, proconfig, proargnames, proacl::text as acl, proowner
      from pg_proc where oid = to_regprocedure($1)`, [FINALIZE_SIGNATURE]))[0]
    const before = await profile()
    expect(await failure(db.exec(FINALIZE))).toBe('contract_document_signing_freeze_required')
    await db.exec('rollback')
    await db.exec(FREEZE)
    await db.exec(FINALIZE)
    expect(await prosrcSha()).not.toBe('1ab3e56b4d802a1527df8265a534b5fae4e38eb74895a14372a5460aaba05ee6')
    expect(await profile()).toEqual(before)
    expect(await failure(db.exec(FINALIZE))).toBe('contract_signature_finalize_exact_predecessor_required')
    await db.exec('rollback')
    for (const routine of ['gridex_queue_customer_contract_signature_command_v3', 'gridex_finalize_customer_contract_signature_v3',
      'gridex_signature_request_contract_document_v1']) {
      const grants = await q<{ grantee: string }>(`select grantee from information_schema.routine_privileges
        where routine_name = $1 and privilege_type = 'EXECUTE'`, [routine])
      expect(grants.map((row) => row.grantee), routine).toContain('service_role')
      expect(grants.map((row) => row.grantee), routine).not.toContain('anon')
      expect(grants.map((row) => row.grantee), routine).not.toContain('authenticated')
    }
    await seedTemplates(A)
    await seedTemplates(B)
  })

  it('computes the same canonical JSON and document hash as the renderer, for every product and kind', async () => {
    for (const product of CONTRACT_DOCUMENT_PRODUCT_KEYS) {
      for (const kind of CONTRACT_DOCUMENT_CUSTOMER_KINDS) {
        const doc = rendered({ company: A, kind, number: 'AV-1' }, product, (values) => {
          values.kund.namn = 'Örjan "Citat" Å\\ström – AB'
        })
        const { documentSha256, ...rest } = doc
        const [row] = await q<{ canonical: string; hash: string }>(`select public.gridex_contract_document_canonical_json_v1($1::jsonb - 'documentSha256') as canonical,
          encode(sha256(convert_to(public.gridex_contract_document_canonical_json_v1($1::jsonb - 'documentSha256'), 'UTF8')), 'hex') as hash`, [json(doc)])
        expect(row.canonical, `${product}/${kind}`).toBe(canonicalJson(rest))
        expect(row.hash).toBe(documentSha256)
      }
    }
  })
})

async function resetTenants() {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  await db.exec(`delete from public.power_of_attorney_scopes; delete from public.powers_of_attorney; delete from public.audit_logs;
    delete from public.customer_legal_acceptances; delete from public.customer_contract_acceptances; delete from public.customer_contract_evidence;
    delete from public.customer_operation_tasks; delete from public.customer_contract_signature_requests; delete from public.customer_contracts;
    delete from public.contract_price_snapshots; delete from public.contract_publication_versions; delete from public.contract_publications;
    delete from public.tenant_contract_assignments; delete from public.contract_product_versions; delete from public.price_plan_versions;
    delete from public.legal_bundle_version_documents; delete from public.legal_bundle_versions; delete from public.customer_sites;
    delete from public.customers;`)
  await seedTenant(PRIVATE_A)
  await seedTenant(BUSINESS_A)
  await seedTenant(PRIVATE_B)
}

describe('freezing the document on the signing request', () => {
  beforeEach(resetTenants)

  it('a present template freezes the document and its hashes; the signing page reads it by token', async () => {
    const doc = rendered(PRIVATE_A)
    const token = newToken()
    expect(await queued(PRIVATE_A, id('6', 1), doc, null)).toBeNull()
    const sent = await queued(PRIVATE_A, id('6', 1), doc, token)
    expect(sent).toMatchObject({ replayed: false, contract_document_sha256: doc.documentSha256,
      contract_template_version_id: doc.templateVersionId })
    expect(await requestOf(token)).toMatchObject({ contract_document: doc, contract_document_sha256: doc.documentSha256,
      contract_template_version_id: doc.templateVersionId, contract_template_body_sha256: doc.bodySha256 })
    expect(await rpc('gridex_signature_request_contract_document_v1', [token])).toMatchObject({ document: doc,
      document_sha256: doc.documentSha256, company_id: A, contract_id: PRIVATE_A.contract })
    // A replay returns the stored document, even when the caller rendered again.
    const again = rendered(PRIVATE_A, 'kvartspris', (values) => { values.avtal.avtalsdatum = '2027-02-04' })
    expect(await queued(PRIVATE_A, id('6', 1), again, token)).toMatchObject({ replayed: true, contract_document_sha256: doc.documentSha256 })
  })

  it('an absent template keeps today\'s flow: no document, no hashes', async () => {
    const token = newToken()
    expect(await queued(PRIVATE_A, id('6', 2), null, token)).toMatchObject({ replayed: false, contract_document_sha256: null })
    expect(await requestOf(token)).toMatchObject({ contract_document: null, contract_document_sha256: null, contract_template_version_id: null })
    expect(await rpc('gridex_signature_request_contract_document_v1', [token])).toBeNull()
  })

  it('a new link revokes the earlier unused link and freezes a new document', async () => {
    const first = newToken(), second = newToken()
    await queued(PRIVATE_A, id('6', 3), rendered(PRIVATE_A), first)
    const changed = rendered(PRIVATE_A, 'kvartspris', (values) => { values.pris.paslag = '3.10' })
    await queued(PRIVATE_A, id('6', 4), changed, second)
    expect((await requestOf(first)).revoked_at).not.toBeNull()
    expect(await requestOf(second)).toMatchObject({ revoked_at: null, contract_document_sha256: changed.documentSha256 })
    expect((await requestOf(first)).contract_document_sha256).not.toBe(changed.documentSha256)
  })

  it('refuses a document rendered before the contract changed', async () => {
    expect(await failure(queued(PRIVATE_A, id('6', 5), rendered(PRIVATE_A), newToken(), '2027-01-01T00:00:00Z'))).toBe('contract_document_stale')
    expect(await q(`select id from public.customer_contract_signature_requests`)).toEqual([])
  })

  it('refuses a changed document, another company\'s template, an unpublished version and another contract', async () => {
    const doc = rendered(PRIVATE_A)
    const tampered = { ...doc, customerName: 'Någon annan' }
    expect(await failure(queued(PRIVATE_A, id('6', 6), tampered))).toBe('contract_document_hash_mismatch')
    // Company B's own published template, rendered for company A's contract.
    expect(await failure(queued(PRIVATE_A, id('6', 7), rendered({ ...PRIVATE_A, company: B })))).toBe('contract_document_template_not_published')
    await db.query(`update public.contract_document_template_versions set status = 'superseded' where id = $1`, [VERSION(A, 'fastpris', 'private')])
    expect(await failure(queued(PRIVATE_A, id('6', 8), rendered(PRIVATE_A, 'fastpris')))).toBe('contract_document_template_not_published')
    await db.query(`update public.contract_document_template_versions set status = 'published' where id = $1`, [VERSION(A, 'fastpris', 'private')])
    expect(await failure(queued(PRIVATE_A, id('6', 9), rendered({ ...PRIVATE_A, number: 'AV-99' })))).toBe('contract_document_contract_mismatch')
    expect(await failure(queued(PRIVATE_A, id('6', 10), rendered({ ...PRIVATE_A, kind: 'business' })))).toBe('contract_document_contract_mismatch')
    expect(await q(`select id from public.customer_contract_signature_requests`)).toEqual([])
    // Company B signs with its own template.
    const own = newToken()
    await queued(PRIVATE_B, id('6', 11), rendered(PRIVATE_B), own)
    expect((await requestOf(own)).contract_template_version_id).toBe(VERSION(B, 'kvartspris', 'private'))
  })

  it('never lets the frozen document change; the rest of the request still updates', async () => {
    const token = newToken()
    await queued(PRIVATE_A, id('6', 12), rendered(PRIVATE_A), token)
    for (const change of ['contract_document = null, contract_document_sha256 = null, contract_template_version_id = null, contract_template_body_sha256 = null',
      `contract_document = contract_document || '{"customerName":"X"}'`, `contract_document_sha256 = '${'0'.repeat(64)}'`]) {
      expect(await failure(db.query(`update public.customer_contract_signature_requests set ${change} where token_hash = $1`, [token])))
        .toMatch(/contract_document_frozen|customer_contract_signature_requests_contract_document_shape/)
    }
    await db.query(`update public.customer_contract_signature_requests set revoked_at = now(), metadata = metadata || '{"y":1}' where token_hash = $1`, [token])
    expect((await requestOf(token)).revoked_at).not.toBeNull()
  })
})

describe('signing a frozen document', () => {
  beforeEach(resetTenants)

  const privateBoxes = ['villkor.accept', 'samtycke.kvartspris']

  it('is refused through v2, without a required box, with an unknown or repeated key, and when the fullmakt differs from the ticks', async () => {
    const token = newToken()
    await queued(PRIVATE_A, id('6', 20), rendered(PRIVATE_A), token)
    expect(await failure(finalize(token, { poa: true, checkboxes: null }))).toBe('contract_document_checkboxes_required')
    expect(await failure(finalize(token, { poa: true, checkboxes: ['fullmakt.byte', 'villkor.accept'] }))).toBe('contract_document_required_checkbox_missing')
    expect(await failure(finalize(token, { poa: true, checkboxes: [...privateBoxes, 'fullmakt.byte', 'okand.ruta'] }))).toBe('contract_document_checkbox_unknown')
    expect(await failure(finalize(token, { poa: true, checkboxes: [...privateBoxes, 'fullmakt.byte', 'villkor.accept'] }))).toBe('contract_document_checkbox_unknown')
    // fullmakt.byte unticked but a fullmakt sent, information ticked but not in the scopes, information alone.
    await db.query(`update public.contract_product_versions set power_of_attorney_required = false where id = $1`, [PRIVATE_A.product])
    expect(await failure(finalize(token, { poa: true, checkboxes: privateBoxes }))).toBe('contract_document_poa_scopes_mismatch')
    expect(await failure(finalize(token, { poa: true, checkboxes: [...privateBoxes, 'fullmakt.byte', 'fullmakt.information'] })))
      .toBe('contract_document_poa_scopes_mismatch')
    expect(await failure(finalize(token, { poa: false, checkboxes: [...privateBoxes, 'fullmakt.information'] }))).toBe('contract_document_poa_scopes_mismatch')
    expect(await q(`select status from public.customer_contracts where id = $1`, [PRIVATE_A.contract])).toEqual([{ status: 'pending_signature' }])
    expect(await q(`select id from public.powers_of_attorney`)).toEqual([])
  })

  it('binds the document hash, template version and checkbox states in the signature snapshot and stores the checkbox evidence', async () => {
    const doc = rendered(PRIVATE_A)
    const token = newToken()
    await queued(PRIVATE_A, id('6', 21), doc, token)
    await finalize(token, { poa: true, scopes: ['supplier_switch', 'facility_information_lookup'],
      checkboxes: [...privateBoxes, 'fullmakt.byte', 'fullmakt.information'] })
    const [contract] = await q<{ signature_snapshot: Row; signature_snapshot_sha256: string; recomputed: string }>(`select signature_snapshot,
      signature_snapshot_sha256, encode(sha256(convert_to(signature_snapshot::text, 'UTF8')), 'hex') as recomputed
      from public.customer_contracts where id = $1`, [PRIVATE_A.contract])
    expect(contract.signature_snapshot_sha256).toBe(contract.recomputed)
    const frozen = contract.signature_snapshot.contract_document as Row
    expect(frozen).toMatchObject({ schema: 'gridex_contract_document_v1', document_sha256: doc.documentSha256,
      template_version_id: doc.templateVersionId, template_body_sha256: doc.bodySha256 })
    expect(frozen.checkboxes).toEqual(doc.checkboxes.map((box) => ({ key: box.key, evidence: box.evidence, required: box.required,
      checked: [...privateBoxes, 'fullmakt.byte', 'fullmakt.information'].includes(box.key) })))
    const evidence = await q<{ evidence_snapshot: Row }>(`select evidence_snapshot from public.customer_contract_evidence
      where customer_contract_id = $1 and evidence_type = 'contract_document_checkbox'`, [PRIVATE_A.contract])
    expect(evidence).toHaveLength(1)
    expect(evidence[0].evidence_snapshot).toMatchObject({ checkbox_key: 'villkor.accept', evidence: 'terms_acceptance',
      text: doc.checkboxes.find((box) => box.key === 'villkor.accept')!.text, document_sha256: doc.documentSha256,
      signature_snapshot_sha256: contract.signature_snapshot_sha256 })
    expect(await q(`select signer_identity_number, scope_summary from public.powers_of_attorney where customer_contract_id = $1`, [PRIVATE_A.contract]))
      .toEqual([{ signer_identity_number: '199003152346', scope_summary: { scopes: ['supplier_switch', 'facility_information_lookup'] } }])
  })

  it('a product confirmation becomes evidence too (fastpris)', async () => {
    const doc = rendered(PRIVATE_A, 'fastpris')
    const token = newToken()
    await queued(PRIVATE_A, id('6', 22), doc, token)
    await finalize(token, { poa: true, checkboxes: ['villkor.accept', 'bekraftelse.fast_pris', 'fullmakt.byte'] })
    const keys = await q<{ key: string }>(`select evidence_snapshot->>'checkbox_key' as key from public.customer_contract_evidence
      where customer_contract_id = $1 and evidence_type = 'contract_document_checkbox' order by 1`, [PRIVATE_A.contract])
    expect(keys.map((row) => row.key)).toEqual(['bekraftelse.fast_pris', 'villkor.accept'])
  })

  it('a business customer signs the fullmakt online as the frozen representative, without a personnummer match', async () => {
    const token = newToken()
    await queued(BUSINESS_A, id('6', 23), rendered(BUSINESS_A), token)
    await finalize(token, { poa: true, checkboxes: ['villkor.accept', 'samtycke.kvartspris', 'fullmakt.byte'] })
    const [poa] = await q<{ signer_name: string; signer_identity_number: string; fullmakt_snapshot: Row }>(`select signer_name,
      signer_identity_number, fullmakt_snapshot from public.powers_of_attorney where customer_contract_id = $1`, [BUSINESS_A.contract])
    expect(poa.signer_name).toBe('Bertil Exempel')
    expect(poa.signer_identity_number).toBe('5599222220')
    expect(poa.fullmakt_snapshot).toMatchObject({
      customer: { name: 'Exempelbolaget AB', identity: '5599222220' },
      signer: { kind: 'authorized_representative', name: 'Bertil Exempel', role_label: 'Företrädare', signs_for: 'Exempelbolaget AB',
        signs_for_organization_number: '5599222220' },
    })
  })

  it('the representative\'s personnummer, when given, is the fullmakt signer identity', async () => {
    await db.query(`update public.customer_contracts set business_representative_personal_number = '198501011236' where id = $1`, [BUSINESS_A.contract])
    const token = newToken()
    await queued(BUSINESS_A, id('6', 24), rendered(BUSINESS_A), token)
    await finalize(token, { poa: true, checkboxes: ['villkor.accept', 'samtycke.kvartspris', 'fullmakt.byte'] })
    expect(await q(`select signer_identity_number from public.powers_of_attorney where customer_contract_id = $1`, [BUSINESS_A.contract]))
      .toEqual([{ signer_identity_number: '198501011236' }])
  })

  it('a business fullmakt online is still refused without a template, or when the representative changed after the link', async () => {
    const plain = newToken()
    await queued(BUSINESS_A, id('6', 25), null, plain)
    expect(await failure(finalize(plain, { poa: true }))).toBe('poa_authorized_business_signer_required')
    const token = newToken()
    await queued(BUSINESS_A, id('6', 26), rendered(BUSINESS_A), token)
    await db.query(`update public.customer_contracts set business_representative_name = 'Annan Person' where id = $1`, [BUSINESS_A.contract])
    expect(await failure(finalize(token, { poa: true, checkboxes: ['villkor.accept', 'samtycke.kvartspris', 'fullmakt.byte'] })))
      .toBe('poa_authorized_business_signer_required')
  })

  it('a request without a document signs as before through v2 or v3; v3 refuses keys without a document', async () => {
    const token = newToken()
    await queued(PRIVATE_A, id('6', 27), null, token)
    expect(await failure(finalize(token, { poa: true, checkboxes: ['villkor.accept'] }))).toBe('contract_document_checkboxes_without_document')
    await finalize(token, { poa: true, checkboxes: [] })
    const [contract] = await q<{ signature_snapshot: Row }>(`select signature_snapshot from public.customer_contracts where id = $1`, [PRIVATE_A.contract])
    expect(contract.signature_snapshot).not.toHaveProperty('contract_document')
    const legacy = newToken()
    await queued(PRIVATE_B, id('6', 28), null, legacy)
    await finalize(legacy, { poa: true, checkboxes: null })
    expect(await q(`select count(*)::int as n from public.customer_contract_evidence where evidence_type = 'contract_document_checkbox'`))
      .toEqual([{ n: 0 }])
  })
})

// Last: the migration adds guards that every internal link from then on must pass.
describe('N37: the real signing commands with the sales-channel guards (20261224930000)', () => {
  beforeAll(async () => {
    await db.exec(`create unique index if not exists contracts_company_id on public.customer_contracts(company_id, id);
      create or replace function public.gridex_contract_actor_has_permission(uuid, uuid, text) returns boolean language sql as $$select true$$;
      create or replace function public.gridex_customer_withdrawal_right_v1(text, text, date) returns text language sql immutable as
        $$select case when $1 = 'private' then 'consumer' end$$;`)
    await db.exec(read('supabase/migrations/20261224930000_contract_sales_channel_registration.sql'))
  })
  beforeEach(resetTenants)
  const register = (channel: string) => rpc('gridex_register_contract_sales_channel_v1', [A, PRIVATE_A.customer, PRIVATE_A.contract, ACTOR, 'signing_link',
    json({ sales_channel: channel, call_at: '2026-12-01T09:00:00Z' })])

  it.each([['telephone_company_initiative', false], ['off_premises', true]] as const)('%s: refused without the page\'s notice, signed with it, nothing stored in between', async (channel, consent) => {
    expect(await failure(queued(PRIVATE_A, id('6', 90), null, newToken()))).toBe('sales_channel_required')
    await register(channel)
    const token = newToken()
    await queued(PRIVATE_A, id('6', 91), null, token)
    expect(await failure(finalize(token, { poa: true, checkboxes: [] }))).toBe('sales_channel_acknowledgement_missing')
    expect(await requestOf(token)).toMatchObject({ used_at: null })
    expect(await q('select status, signed_at from public.customer_contracts where id = $1', [PRIVATE_A.contract])).toEqual([{ status: 'pending_signature', signed_at: null }])
    await rpc('gridex_acknowledge_signing_sales_channel_v1', [token, 'v1', consent])
    await finalize(token, { poa: true, checkboxes: [] })
    expect(await q('select status from public.customer_contracts where id = $1', [PRIVATE_A.contract])).toEqual([{ status: 'signed' }])
  })
})
