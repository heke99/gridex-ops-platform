// A signing link for a website or partner contract is sent without a staff member (20261224990000).
// Runs the real v1 signature command, its prepare step and the v2/v3 wrappers in PostgreSQL (PGlite)
// over table columns from supabase/schema.sql. Two companies prove isolation. Synthetic data only.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', file), 'utf8')
const schema = read('schema.sql')
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start)
  return source.slice(from, source.indexOf(end, from) + end.length)
}
const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), CLIENT_A = id('c', 1), CLIENT_B = id('c', 2), CLIENT_OFF = id('c', 3)
const contract = (n: number) => id('1', n), customer = (n: number) => id('2', n)
const TABLES = ['companies', 'customers', 'customer_contracts', 'customer_contract_signature_requests', 'contract_price_snapshots',
  'contract_publication_versions', 'contract_publications', 'tenant_contract_assignments', 'contract_product_versions', 'price_plan_versions',
  'legal_bundle_versions', 'legal_bundle_version_documents', 'integration_api_clients', 'communication_logs', 'tenant_email_outbox',
  'company_email_templates', 'email_event_rules', 'powers_of_attorney', 'audit_logs', 'customer_operation_tasks']
let db: PGlite
const q = async <T extends Row = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

const mail = (n: number) => {
  const url = `https://app.example.invalid/sign/contract/${createHash('sha256').update(`token-${n}`).digest('hex')}`
  return { signing_url: url, from: 'Alpha <kund@alpha.invalid>', sender_email: 'kund@alpha.invalid', sender_mode: 'verified',
    subject: 'Signera ditt elavtal', html: `<a href="${url}">Signera</a>`, template_id: 'system-default:contract.signature_requested:sv',
    template_version: '1', contract_name: 'Elavtal', contract_number: `AV-${n}` }
}
async function call(name: 'command_v3' | 'command_api_v1', input: { company?: string; n: number; caller: string | null; channel?: string; mail?: Row | null }) {
  await db.exec('begin; set local role service_role;')
  try {
    const [row] = await q<{ result: Row }>(`select public.gridex_queue_customer_contract_signature_${name}($1, $2, $3, $4, 'kund@example.invalid', $5, 72,
      null, null, $6::jsonb, null, null, null) as result`, [input.company ?? A, customer(input.n), contract(input.n), input.caller,
      input.channel ?? 'website', JSON.stringify(input.mail === undefined ? mail(input.n) : input.mail)])
    await db.exec('commit')
    return row.result
  } catch (error) {
    await db.exec('rollback')
    return (error as Error).message
  }
}
const requests = (n: number) => q('select channel, created_by, metadata from public.customer_contract_signature_requests where customer_contract_id = $1', [contract(n)])

async function seedContract(company: string, n: number, agreementChannel: string, status = 'pending_signature') {
  const chain = (k: number) => id('5', n * 10 + k)
  await db.exec(`insert into customers(id, company_id, customer_type) values ('${customer(n)}', '${company}', 'private');
    insert into tenant_contract_assignments(id, company_id) values ('${chain(1)}', '${company}');
    insert into contract_publications(id, assignment_id) values ('${chain(2)}', '${chain(1)}');
    insert into contract_product_versions(id, status, locked_at) values ('${chain(3)}', 'approved', now());
    insert into price_plan_versions(id, status, locked_at) values ('${chain(4)}', 'published', now());
    insert into legal_bundle_versions(id, company_id, status, locked_at, unresolved_variables) values ('${chain(5)}', '${company}', 'published', now(), '{}');
    insert into legal_bundle_version_documents(legal_bundle_version_id, module_key, title) values ('${chain(5)}', 'terms', 'Villkor');
    insert into contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, status, locked_at)
      values ('${chain(6)}', '${chain(2)}', '${chain(3)}', '${chain(4)}', '${chain(5)}', 'published', now());
    insert into contract_price_snapshots(id, company_id, contract_id, snapshot_hash) values ('${chain(7)}', '${company}', '${contract(n)}', 'price');
    insert into customer_contracts(id, company_id, customer_id, status, agreement_channel, contract_price_snapshot_id, contract_publication_version_id,
      contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_name, contract_number, updated_at)
      values ('${contract(n)}', '${company}', '${customer(n)}', '${status}', '${agreementChannel}', '${chain(7)}', '${chain(6)}', '${chain(3)}', '${chain(4)}',
        '${chain(5)}', 'Elavtal', 'AV-${n}', now());`)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema storage; create schema extensions; create schema private;
    create table storage.buckets(id text, public boolean); create table storage.objects(bucket_id text, name text);
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select 'service_role'$$;
    create function extensions.digest(bytea, text) returns bytea language sql immutable as $$select sha256($1)$$;
    create function public.gridex_new_public_resource_reference(text) returns text language sql as $$select $1 || '_' || gen_random_uuid()::text$$;`)
  for (const name of TABLES) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    await db.exec(`create table public.${name} (${ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      return column.startsWith('id uuid') ? 'id uuid primary key default gen_random_uuid()' : column
    }).join(', ')})`)
  }
  await db.exec(`create table public.contract_document_templates(id uuid primary key, company_id uuid, product_key text, customer_kind text);
    create table public.contract_document_template_versions(id uuid primary key, template_id uuid, company_id uuid, body_sha256 text, status text);
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$begin return; end$$;
    create function public.gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamptz, text, jsonb, uuid, uuid, text)
      returns jsonb language sql as $$select '{}'::jsonb$$;
    -- The company-bound permission check (20261224461000): nobody holds contracts.create here, null included.
    create function public.gridex_assert_contract_permission(uuid, uuid, text) returns void language plpgsql as $$
      begin raise exception using errcode = '42501', message = 'contract_permission_denied:' || $3; end$$;`)
  const signing = read('migrations/20260818165847_canonical_online_signature_v1.sql')
  const bound = (sql: string) => sql.replace(/gridex_assert_contract_permission\(\s*p_actor_user_id\s*,/g, 'gridex_assert_contract_permission(p_actor_user_id,p_company_id,')
  const prepare = between(signing, 'create or replace function public.gridex_prepare_customer_contract_signature_request_v1(', '$function$;')
  await db.exec(bound(prepare).replace('gridex_prepare_customer_contract_signature_request_v1', 'gridex_prepare_signature_before_record_retention_v1'))
  await db.exec(between(signing, 'create or replace function public.gridex_mark_customer_contract_signature_request_sent_v1(', '$function$;'))
  await db.exec(`create function public.gridex_prepare_customer_contract_signature_request_v1(p_company_id uuid, p_customer_id uuid, p_contract_id uuid,
      p_token_hash text, p_recipient_email text, p_expires_at timestamptz, p_actor_user_id uuid, p_channel text) returns jsonb language sql security definer as
      $$select public.gridex_prepare_signature_before_record_retention_v1($1, $2, $3, $4, $5, $6, $7, $8)$$;`)
  await db.exec(bound(between(read('migrations/20261124041100_queue_customer_contract_signature_command.sql'),
    'CREATE FUNCTION public.gridex_queue_customer_contract_signature_command_v1(', '$signature_command$;')))
  const validity = read('migrations/20261224260000_poa_validity_choice.sql')
  await db.exec(`create function public.gridex_poa_validity_choice_v1(jsonb, date) returns jsonb language sql as $$select coalesce($1, '{}'::jsonb)$$;
    alter table public.customer_contract_signature_requests add column poa_validity_choice jsonb;`)
  await db.exec(between(validity, 'create function public.gridex_queue_customer_contract_signature_command_v2(', 'end $$;'))
  await db.exec(read('migrations/20261224770000_contract_document_signing_freeze.sql'))
  await db.exec(`insert into companies(id, name, is_active, lifecycle_status) values ('${A}', 'Alpha', true, 'active'), ('${B}', 'Beta', true, 'active');
    insert into integration_api_clients(id, company_id, status) values ('${CLIENT_A}', '${A}', 'active'), ('${CLIENT_B}', '${B}', 'active'), ('${CLIENT_OFF}', '${A}', 'revoked');`)
  await seedContract(A, 1, 'external_website')
  await seedContract(A, 2, 'api')
  await seedContract(A, 3, 'internal')
  await seedContract(B, 4, 'external_website')
  await seedContract(A, 5, 'external_website', 'signed')
})
afterAll(async () => { await db.close() })

describe('signing link without a staff member', () => {
  it('was impossible before: no actor, no link', async () => {
    expect(await call('command_v3', { n: 1, caller: null })).toBe('signature_command_invalid')
  })

  it('applies once, keeps the function profile and is only for the service role', async () => {
    const profile = () => q(`select proname, prosecdef, proconfig, proacl::text from pg_proc where proname in
      ('gridex_queue_customer_contract_signature_command_v1', 'gridex_prepare_signature_before_record_retention_v1') order by 1`)
    const before = await profile()
    await db.exec(read('migrations/20261224990000_api_contract_signing_link_without_staff_actor.sql'))
    expect(await profile()).toEqual(before)
    const grants = (await q<{ grantee: string }>(`select grantee from information_schema.routine_privileges
      where routine_name = 'gridex_queue_customer_contract_signature_command_api_v1'`)).map((row) => row.grantee)
    expect(grants).toContain('service_role')
    expect(grants).not.toContain('anon')
    expect(grants).not.toContain('authenticated')
    expect(grants).not.toContain('PUBLIC')
  })

  it('still refuses a missing or unauthorised staff member outside the API command', async () => {
    expect(await call('command_v3', { n: 1, caller: null })).toBe('signature_command_invalid')
    expect(await call('command_v3', { n: 1, caller: id('e', 1) })).toBe('contract_permission_denied:contracts.create')
    expect(await requests(1)).toEqual([])
  })

  it('sends one link for the website contract, names the API client and replays the same link', async () => {
    const first = await call('command_api_v1', { n: 1, caller: CLIENT_A }) as Row
    expect(first).toMatchObject({ replayed: false, delivery_status: 'queued' })
    const again = await call('command_api_v1', { n: 1, caller: CLIENT_A, mail: null }) as Row
    expect(again).toMatchObject({ replayed: true })
    expect((again.request as Row).request_id).toBe((first.request as Row).request_id)
    const rows = await requests(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ channel: 'website', created_by: null, metadata: { api_client_id: CLIENT_A } })
    expect(await q('select to_email, status from public.tenant_email_outbox')).toEqual([{ to_email: 'kund@example.invalid', status: 'queued' }])
  })

  it('sends a link for a partner contract', async () => {
    expect(await call('command_api_v1', { n: 2, caller: CLIENT_A, channel: 'partner_api' })).toMatchObject({ replayed: false })
  })

  it.each([
    ['another company\'s client', { n: 1, caller: CLIENT_B }, 'signature_command_api_client_not_active'],
    ['a revoked client', { n: 1, caller: CLIENT_OFF }, 'signature_command_api_client_not_active'],
    ['another company\'s contract', { n: 4, caller: CLIENT_A }, 'signature_request_contract_not_found_for_tenant'],
    ['a contract staff created', { n: 3, caller: CLIENT_A }, 'signature_command_api_contract_channel_mismatch'],
    ['the staff channel', { n: 1, caller: CLIENT_A, channel: 'internal' }, 'signature_command_invalid'],
    ['a signed contract', { n: 5, caller: CLIENT_A }, 'signature_request_contract_already_finalized'],
  ])('refuses %s', async (_label, input, message) => {
    expect(await call('command_api_v1', input)).toBe(message)
  })
})

// N37: the two migrations together. A website or partner contract says how it was sold, and the same
// rules apply as when staff register it. The base function that creates a partner contract is a small
// stand-in; the registration, guards, signing command and constraints are the real ones.
describe('together with the sales channel registration', () => {
  const NOW = Date.now()
  const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString()
  const register = async (n: number, method: string, registration: Row, input: { company?: string; client?: string } = {}) => {
    try {
      return (await q<{ r: Row }>('select public.gridex_register_api_contract_sales_channel_v1($1,$2,$3,$4,$5,$6) r',
        [input.company ?? A, customer(n), contract(n), input.client ?? CLIENT_A, method, JSON.stringify(registration)]))[0].r
    } catch (error) { return (error as Error).message }
  }
  const createPartner = async (n: number, method: string, registration: Row | null, acceptedAt: string | null, customerType = 'private') => {
    try {
      return (await q<{ r: Row }>('select public.gridex_create_partner_contract_with_sales_channel_v1($1,$2,$3,null,false,null,$4,$5) r', [A, CLIENT_A,
        JSON.stringify({ n, customer_id: customer(n), contract_id: contract(n), customer_type: customerType, agreement: acceptedAt ? { accepted_at: acceptedAt } : {} }), method, JSON.stringify(registration)]))[0].r
    } catch (error) { return (error as Error).message }
  }
  const sign = async (n: number, set: string) => {
    try { await q(`update public.customer_contracts set status = 'signed', ${set} where id = $1`, [contract(n)]); return 'signed' } catch (error) { return (error as Error).message }
  }
  const signOnLink = async (n: number) => {
    const [row] = await q<{ id: string }>('select id from public.customer_contract_signature_requests where customer_contract_id = $1', [contract(n)])
    return sign(n, `signed_at = clock_timestamp(), signature_snapshot = '{"signature_request_id":"${row.id}"}'`)
  }
  const stored = (n: number) => q('select method, sales_channel, order_source, customer_kind, created_by, created_by_api_client_id from public.customer_contract_sales_channels where customer_contract_id = $1 order by seq', [contract(n)])
  const phone = { order_source: 'telephone_company_initiative', call_at: ago(5), offer_sent_at: ago(4), offer_sent_method: 'email', invalidity_notice_confirmed: true,
    withdrawal_information_confirmed: true, customer_signed_at: ago(3) }

  beforeAll(async () => {
    await db.exec('create unique index on public.customer_contracts(company_id, id); create function public.gridex_contract_actor_has_permission(uuid, uuid, text) returns boolean language sql as $$select true$$;')
    await db.exec(between(schema, 'CREATE FUNCTION public.gridex_normalize_swedish_identity(', '\n$$;'))
    await db.exec(between(read('migrations/20261224170000_withdrawal_fourteen_days_early_start.sql'), 'CREATE OR REPLACE FUNCTION public.gridex_customer_withdrawal_right_v1(', '$body$;'))
    await db.exec(read('migrations/20261224930000_contract_sales_channel_registration.sql'))
    await db.exec(read('migrations/20261224991000_api_contract_sales_channel.sql'))
    await db.exec(`create function public.gridex_create_partner_contract_v1(p_company_id uuid, p_client uuid, p jsonb) returns jsonb language plpgsql as $f$
      begin
        insert into public.customers(id, company_id, customer_type) values ((p->>'customer_id')::uuid, p_company_id, p->>'customer_type');
        insert into public.customer_contracts(id, company_id, customer_id, agreement_channel, status, signed_at, customer_contract_reference)
          values ((p->>'contract_id')::uuid, p_company_id, (p->>'customer_id')::uuid, 'api',
            case when p#>>'{agreement,accepted_at}' is null then 'pending_signature' else 'signed' end, (p#>>'{agreement,accepted_at}')::timestamptz, 'ref-' || (p->>'n'));
        return jsonb_build_object('contract_reference', 'ref-' || (p->>'n'));
      end $f$;`)
    for (const n of [11, 12, 13]) await seedContract(A, n, 'external_website')
    for (const n of [21, 22, 23]) await seedContract(A, n, 'api')
    await seedContract(B, 31, 'api')
  })

  it('refuses the link until the channel is stated, then sends it and the customer can sign', async () => {
    expect(await call('command_api_v1', { n: 11, caller: CLIENT_A })).toBe('sales_channel_required')
    expect(await requests(11)).toEqual([])
    expect(await register(11, 'signing_link', { order_source: 'web' })).toMatchObject({ created: true, customer_kind: 'consumer' })
    expect(await register(11, 'signing_link', { order_source: 'web' })).toMatchObject({ created: false })
    expect(await call('command_api_v1', { n: 11, caller: CLIENT_A })).toMatchObject({ replayed: false })
    expect(await signOnLink(11)).toBe('signed')
    expect(await stored(11)).toEqual([{ method: 'signing_link', sales_channel: 'distance_customer_initiative', order_source: 'web',
      customer_kind: 'consumer', created_by: null, created_by_api_client_id: CLIENT_A }])
    expect(await q(`select actor_type, actor_user_id, system_actor from public.audit_logs where entity_id = $1 and action = 'customer_contract.sales_channel_registered'`, [contract(11)]))
      .toEqual([{ actor_type: 'system', actor_user_id: null, system_actor: `api_client:${CLIENT_A}` }])
  })

  it('lets the website order be signed at exactly the registered time, and a repeated application changes nothing', async () => {
    const at = ago(1)
    const sale = { order_source: 'web', withdrawal_information_confirmed: true, customer_signed_at: at }
    expect(await register(12, 'api_agreement', sale)).toMatchObject({ created: true })
    expect(await sign(12, `signed_at = '${ago(2)}'`)).toBe('sales_channel_signed_day_mismatch')
    expect(await sign(12, `signed_at = '${at}'`)).toBe('signed')
    expect(await register(12, 'api_agreement', { ...sale, customer_signed_at: ago(0.5) })).toMatchObject({ created: false })
    expect(await stored(12)).toHaveLength(1)
  })

  it('needs the notice on the signing page when the partner called the consumer', async () => {
    expect(await register(21, 'signing_link', { order_source: 'telephone_company_initiative' })).toBe('sales_channel_evidence_incomplete')
    expect(await register(21, 'signing_link', { order_source: 'telephone_company_initiative', call_at: ago(2) })).toMatchObject({ created: true })
    expect(await call('command_api_v1', { n: 21, caller: CLIENT_A, channel: 'partner_api' })).toMatchObject({ replayed: false })
    expect(await signOnLink(21)).toBe('sales_channel_acknowledgement_missing')
    const [row] = await q<{ token_hash: string }>('select token_hash from public.customer_contract_signature_requests where customer_contract_id = $1', [contract(21)])
    await q('select public.gridex_acknowledge_signing_sales_channel_v1($1, $2, false)', [row.token_hash, 'v1'])
    expect(await signOnLink(21)).toBe('signed')
  })

  it('needs the consent to a digital form when the contract was sold at the customer\'s home', async () => {
    await register(22, 'signing_link', { order_source: 'off_premises' })
    await call('command_api_v1', { n: 22, caller: CLIENT_A, channel: 'partner_api' })
    const [row] = await q<{ token_hash: string }>('select token_hash from public.customer_contract_signature_requests where customer_contract_id = $1', [contract(22)])
    await expect(q('select public.gridex_acknowledge_signing_sales_channel_v1($1, $2, false)', [row.token_hash, 'v1'])).rejects.toThrow('sales_channel_digital_consent_required')
    await q('select public.gridex_acknowledge_signing_sales_channel_v1($1, $2, true)', [row.token_hash, 'v1'])
    expect(await signOnLink(22)).toBe('signed')
  })

  it.each([
    ['nothing stated', 41, {}, 'sales_channel_required'],
    ['a call without a written offer', 42, { ...phone, offer_sent_at: null }, 'sales_channel_evidence_incomplete'],
    ['a call without the notice that the contract is otherwise void', 43, { ...phone, invalidity_notice_confirmed: false }, 'sales_channel_evidence_incomplete'],
    ['an acceptance before the written offer', 44, { ...phone, offer_sent_at: ago(2) }, 'sales_channel_evidence_incomplete'],
    ['a sale at home without paper or consent', 45, { order_source: 'off_premises', withdrawal_information_confirmed: true, customer_signed_at: phone.customer_signed_at }, 'sales_channel_evidence_incomplete'],
    ['another signing time than the contract', 46, { ...phone, customer_signed_at: ago(1) }, 'sales_channel_signed_day_mismatch'],
  ])('creates no signed partner contract with %s', async (_label, n, registration, message) => {
    expect(await createPartner(n, 'api_agreement', registration, phone.customer_signed_at)).toBe(message)
    expect(await q('select id from public.customer_contracts where id = $1', [contract(n)])).toEqual([])
    expect(await q('select id from public.customers where id = $1', [customer(n)])).toEqual([])
  })

  it.each([
    ['phone, with all evidence', 51, phone, 'private', 'telephone_company_initiative'],
    ['at home, on paper', 52, { order_source: 'off_premises', information_form: 'paper', withdrawal_information_confirmed: true, customer_signed_at: phone.customer_signed_at }, 'private', 'off_premises'],
    ['a call from the customer', 53, { order_source: 'telephone_customer_initiative', withdrawal_information_confirmed: true, customer_signed_at: phone.customer_signed_at }, 'private', 'distance_customer_initiative'],
    ['a shop', 54, { order_source: 'business_premises', customer_signed_at: phone.customer_signed_at }, 'private', 'company_premises'],
    ['a call to a company', 55, { order_source: 'telephone_company_initiative', customer_signed_at: phone.customer_signed_at }, 'business', 'telephone_company_initiative'],
  ])('creates a signed partner contract sold by %s', async (_label, n, registration, type, channel) => {
    expect(await createPartner(n, 'api_agreement', registration, phone.customer_signed_at, type)).toEqual({ contract_reference: `ref-${n}` })
    expect(await stored(n)).toEqual([expect.objectContaining({ method: 'api_agreement', sales_channel: channel, order_source: registration.order_source })])
  })

  it('keeps the companies apart and leaves staff contracts to staff', async () => {
    expect(await register(31, 'signing_link', { order_source: 'web' })).toBe('sales_channel_contract_not_found')
    expect(await register(31, 'signing_link', { order_source: 'web' }, { company: B })).toBe('sales_channel_api_client_not_active')
    expect(await register(13, 'signing_link', { order_source: 'web' }, { client: CLIENT_OFF })).toBe('sales_channel_api_client_not_active')
    expect(await register(3, 'signing_link', { order_source: 'web' })).toBe('sales_channel_contract_not_found')
  })

  it('is only for the service role', async () => {
    const grants = (await q<{ grantee: string }>(`select grantee from information_schema.routine_privileges where routine_name in
      ('gridex_register_api_contract_sales_channel_v1', 'gridex_create_partner_contract_with_sales_channel_v1')`)).map((row) => row.grantee)
    for (const role of ['anon', 'authenticated', 'PUBLIC']) expect(grants).not.toContain(role)
  })
})
