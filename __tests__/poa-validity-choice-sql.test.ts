// Owner decision 2026-12-19: staff choose the fullmakt validity when they send a
// fullmakt signing link or a contract with a fullmakt for online signing; the
// choice is frozen with the send and decides valid_from/valid_to at signing.
// Runs the actual forward migration 20261231260000 in PostgreSQL (PGlite) over
// table columns from supabase/schema.sql, after the real link migration
// (20261231190000), its acceptance-parties freeze (20261231130000) and ended
// guard (20261231110000), and the online-signing finalize it redefines
// (20261028091248). The v1 signature command is a bounded fixture that inserts
// the request the way the real command does. Not hosted RLS or production
// qualification.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { lastDayAfterMonths, normalizePoaValidityChoice, resolvePoaValidity, type PoaValidityChoice } from '@/lib/customers/poaValidity'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261231260000_poa_validity_choice.sql')

const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'legal_bundle_versions',
  'legal_bundle_version_documents', 'powers_of_attorney', 'power_of_attorney_scopes', 'customer_authorization_documents',
  'authorization_scopes', 'audit_logs', 'customer_contract_signature_requests', 'contract_price_snapshots',
  'contract_publication_versions', 'contract_publications', 'tenant_contract_assignments', 'contract_product_versions',
  'price_plan_versions', 'customer_legal_acceptances', 'customer_contract_acceptances', 'customer_contract_evidence',
  'customer_operation_jobs', 'customer_contract_confirmation_deliveries']

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), ACTOR = id('e', 1)
const CONSUMER = id('c', 1), SITE = id('d', 1), CONTRACT = id('1', 1), BUNDLE = id('2', 1), DOC = id('3', 1)
const ONLINE_CONTRACT = id('1', 2)
const PRODUCT = id('5', 1), PRICE_PLAN = id('5', 2), PUBLICATION = id('5', 3), PUBLICATION_VERSION = id('5', 4), ASSIGNMENT = id('5', 5)
const PRICE_SNAPSHOT = id('5', 6)
const POA_TITLE = 'Fullmakt', POA_BODY = 'Kunden ger fullmaktshavaren rätt att byta elleverantör.'
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const ONLINE_TOKEN = sha('online-token')

let db: PGlite
let tokenCounter = 0
const newTokenHash = () => sha(`token-${++tokenCounter}`)
const today = currentStockholmCalendarDate()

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
const json = (value: unknown) => value === null ? null : JSON.stringify(value)

const createLink = (validity: unknown, token = newTokenHash()) =>
  rpc('gridex_create_poa_signing_link_v2', [A, CONSUMER, CONTRACT, ACTOR, token, null, null, json(validity)])
const accept = (token: string, terms: unknown) => rpc('gridex_accept_poa_signing_link_v1', [token, terms, '203.0.113.7', 'iphash', 'Vitest UA'])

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
    create function public.ediel_require_contract_records_available_v1(uuid, uuid) returns void language plpgsql as $$begin return; end$$;
    create function public.gridex_legacy_legal_type_for_module(text) returns text language sql as $$select $1$$;
    create function public.gridex_get_customer_contract_signature_receipt_v1(text) returns jsonb language sql as $$
      select jsonb_build_object('request_id', r.id, 'contract_id', c.id, 'signed_at', c.signed_at)
      from public.customer_contract_signature_requests r join public.customer_contracts c on c.id = r.customer_contract_id where r.token_hash = $1$$;
    create function public.gridex_record_customer_contract_event_v1(uuid, uuid, uuid, text, timestamptz, text, jsonb, uuid, uuid, text)
      returns jsonb language sql as $$select '{}'::jsonb$$;`)
  for (const file of ['20261231110000_poa_ended_state_and_signed_evidence_guard.sql', '20261231130000_freeze_poa_acceptance_parties.sql',
    '20261231190000_poa_signing_links.sql', '20261028091248_allow_contract_signature_before_supply_start.sql']) {
    await db.exec(read(`supabase/migrations/${file}`))
  }
  // Bounded fixture of the v1 signature command: inserts the request the way
  // gridex_prepare_customer_contract_signature_request_v1 does and replays by command id.
  await db.exec(`create function public.gridex_queue_customer_contract_signature_command_v1(
      p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor_user_id uuid, p_recipient_email text,
      p_channel text, p_expires_in_hours double precision, p_command_id uuid, p_expected_request_id uuid, p_mail jsonb)
    returns jsonb language plpgsql as $$
    declare r public.customer_contract_signature_requests%rowtype;
    begin
      select * into r from public.customer_contract_signature_requests where metadata->>'signature_command_key' = p_command_id::text;
      if found then return jsonb_build_object('request', jsonb_build_object('request_id', r.id), 'replayed', true); end if;
      if p_mail is null then return null; end if;
      insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash, recipient_email,
        channel, expires_at, metadata)
      values (p_company_id, p_customer_id, p_contract_id, p_mail->>'token_hash', p_recipient_email, p_channel,
        now() + make_interval(secs => p_expires_in_hours * 3600), jsonb_build_object('signature_command_key', p_command_id::text))
      returning * into r;
      return jsonb_build_object('request', jsonb_build_object('request_id', r.id), 'replayed', false);
    end $$;`)
  await db.exec(MIGRATION)
  await db.exec(schema.match(/CREATE FUNCTION public\.gridex_supplier_switch_power_of_attorney_v1\([\s\S]*?\n\$\$;/)![0])
  await db.query(`select set_config('test.role', 'service_role', false)`)

  await db.query(`insert into public.companies(id, name, legal_name, org_number, is_active, lifecycle_status)
    values ($1, 'Alpha El', 'Alpha El AB', '5599999984', true, 'active'), ($2, 'Beta El', 'Beta El AB', '5599999976', true, 'active')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, personal_number, email, customer_number)
    values ($1, $2, 'private', 'Synthetic Consumer', '199001011234', 'consumer@example.invalid', 'K-1')`, [CONSUMER, A])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city, facility_id)
    values ($1, $2, $3, 'Approved Street 1', '11122', 'Stockholm', '735999000000000017')`, [SITE, A, CONSUMER])
  await db.query(`insert into public.legal_bundle_versions(id, company_id, status, locked_at, rendered_snapshot, content_sha256, unresolved_variables)
    values ($1, $2, 'published', now(), '{"schema":"gridex_legal_bundle_v5"}', 'x', '{}')`, [BUNDLE, A])
  await db.query(`insert into public.legal_bundle_version_documents(id, legal_bundle_version_id, module_key, title, rendered_body,
    content_sha256, template_version, unresolved_variables) values ($1, $2, 'power_of_attorney', $3, $4, $5, 'v1', '{}')`,
  [DOC, BUNDLE, POA_TITLE, POA_BODY, sha(`${POA_TITLE}\n${POA_BODY}`)])
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, customer_site_id, status, signed_at, contract_name, contract_number, legal_bundle_version_id)
    values ($1, $2, $3, $4, 'signed', now() - interval '2 days', 'Rörligt elavtal', 'A-1', $5)`, [CONTRACT, A, CONSUMER, SITE, BUNDLE])
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  await db.exec(`delete from public.power_of_attorney_scopes; update public.power_of_attorney_signing_links set superseded_by_link_id = null;
    delete from public.power_of_attorney_signing_links; delete from public.powers_of_attorney; delete from public.audit_logs;
    delete from public.customer_legal_acceptances; delete from public.customer_contract_acceptances; delete from public.customer_contract_evidence;
    delete from public.customer_contract_signature_requests; delete from public.customer_contracts where id <> '${CONTRACT}';
    delete from public.contract_price_snapshots; delete from public.contract_publication_versions; delete from public.contract_publications;
    delete from public.tenant_contract_assignments; delete from public.contract_product_versions; delete from public.price_plan_versions;`)
})

describe('the database rules equal the shared model', () => {
  const choices: Array<Parameters<typeof normalizePoaValidityChoice>[0]> = [
    null, { months: 1 }, { months: 36 }, { ends: 'end_date', end_date: addCalendarDays(today, 1) },
    { starts: 'fixed_date', start_date: today, months: 24 }, { starts: 'fixed_date', start_date: addCalendarDays(today, 40), months: 6 },
    { starts: 'fixed_date', start_date: addCalendarDays(today, 3), ends: 'end_date', end_date: addCalendarDays(today, 200) },
  ]
  it('freezes the same form and resolves the same dates for signing days around the start', async () => {
    for (const input of choices) {
      const frozen = normalizePoaValidityChoice(input, today)
      expect(await rpc('gridex_poa_validity_choice_v1', [json(input), today])).toEqual(frozen)
      for (const offset of [0, 3, 6]) {
        const signedOn = addCalendarDays(today, offset)
        let expected: Row
        try {
          const resolved = resolvePoaValidity(frozen, signedOn)
          expected = { valid_from: resolved.validFrom, valid_to: resolved.validTo, choice: frozen }
        } catch {
          expected = { error: 'poa_validity_elapsed' }
        }
        const actual = await rpc('gridex_poa_validity_resolve_v1', [json(frozen), signedOn]).catch((error: Error) => ({ error: error.message }))
        expect(actual).toEqual(expected)
      }
    }
  })

  it('refuses the same invalid choices with stable codes', async () => {
    const cases: Array<[unknown, string]> = [
      [{ starts: 'fixed_date', start_date: addCalendarDays(today, -1) }, 'poa_validity_start_in_past'],
      [{ starts: 'fixed_date', start_date: '2027-02-30' }, 'poa_validity_invalid'],
      [{ months: 0 }, 'poa_validity_months_invalid'], [{ months: 37 }, 'poa_validity_months_invalid'], [{ months: '12' }, 'poa_validity_months_invalid'],
      [{ ends: 'end_date', end_date: today }, 'poa_validity_end_before_start'],
      [{ ends: 'end_date', end_date: addCalendarDays(lastDayAfterMonths(today, 36), 1) }, 'poa_validity_too_long'],
      [{ starts: 'tomorrow' }, 'poa_validity_invalid'], ['12 months', 'poa_validity_invalid'],
    ]
    for (const [input, code] of cases) expect(await failure(rpc('gridex_poa_validity_choice_v1', [json(input), today]))).toBe(code)
  })
})

describe('fullmakt signing link', () => {
  it('freezes the chosen validity in the hashed terms and gives the link exactly 7 days', async () => {
    const start = addCalendarDays(today, 5)
    const link = await createLink({ starts: 'fixed_date', start_date: start, months: 6 })
    const choice: PoaValidityChoice = { schema: 'gridex_poa_validity_choice_v1', starts: 'fixed_date', start_date: start, ends: 'months', months: 6, end_date: null }
    expect((link.terms as Row).validity).toEqual(choice)
    expect((link.terms as Row).schema).toBe('gridex_poa_signing_link_terms_v2')
    const stored = (await q(`select terms_sha256 = encode(sha256(convert_to(terms_snapshot::text, 'UTF8')), 'hex') as hashed,
      terms_snapshot->'validity' as validity, extract(epoch from expires_at - created_at)::int as seconds
      from public.power_of_attorney_signing_links where id = $1`, [link.link_id]))[0]
    expect(stored).toMatchObject({ hashed: true, validity: choice })
    expect(Math.abs(Number(stored.seconds) - 7 * 24 * 3600)).toBeLessThan(5)
    const audit = (await q(`select metadata from public.audit_logs where action = 'power_of_attorney_signing_link_created'`))[0]
    expect((audit.metadata as Row).validity).toEqual(choice)
  })

  it('refuses an invalid choice and creates nothing; the old v1 entry point is closed to the service role', async () => {
    expect(await failure(createLink({ starts: 'fixed_date', start_date: addCalendarDays(today, -1) }))).toBe('poa_validity_start_in_past')
    expect(await failure(createLink({ months: 48 }))).toBe('poa_validity_months_invalid')
    expect(await q(`select id from public.power_of_attorney_signing_links`)).toEqual([])
    const grants = await q(`select has_function_privilege('service_role', 'public.gridex_create_poa_signing_link_v1(uuid, uuid, uuid, uuid, text, text, jsonb, integer)', 'execute') as v1,
      has_function_privilege('service_role', 'public.gridex_create_poa_signing_link_v2(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb)', 'execute') as v2,
      has_function_privilege('authenticated', 'public.gridex_create_poa_signing_link_v2(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb)', 'execute') as auth`)
    expect(grants).toEqual([{ v1: false, v2: true, auth: false }])
  })

  it('stores the frozen start and end on the signed fullmakt, its scopes and its snapshot', async () => {
    const start = addCalendarDays(today, 5)
    const token = newTokenHash()
    const link = await createLink({ starts: 'fixed_date', start_date: start, months: 6 }, token)
    expect(await accept(token, link.terms_sha256)).toMatchObject({ ok: true })
    const end = lastDayAfterMonths(start, 6)
    const poa = (await q(`select valid_from::text, valid_to::text, valid_until::text, fullmakt_snapshot, evidence_payload,
      to_char(expires_at at time zone 'Europe/Stockholm', 'YYYY-MM-DD HH24:MI') as expires_local from public.powers_of_attorney`))[0]
    expect(poa).toMatchObject({ valid_from: start, valid_to: end, valid_until: end, expires_local: `${addCalendarDays(end, 1)} 00:00` })
    expect(poa.fullmakt_snapshot).toMatchObject({ valid_from: start, valid_to: end, validity: (link.terms as Row).validity })
    expect(poa.evidence_payload).toMatchObject({ validity_choice: (link.terms as Row).validity })
    expect(await q(`select distinct valid_from::text, valid_to::text from public.power_of_attorney_scopes`)).toEqual([{ valid_from: start, valid_to: end }])
  })

  it('keeps the default: signing day and 12 months', async () => {
    const token = newTokenHash()
    const link = await createLink(null, token)
    await accept(token, link.terms_sha256)
    expect(await q(`select valid_from::text, valid_to::text from public.powers_of_attorney`))
      .toEqual([{ valid_from: today, valid_to: lastDayAfterMonths(today, 12) }])
  })

  it('refuses, audited, a signing after the chosen last day and creates no fullmakt', async () => {
    const token = newTokenHash()
    const link = await createLink({ ends: 'end_date', end_date: addCalendarDays(today, 1) }, token)
    // The link was sent two days ago: its last fullmakt day was yesterday.
    const shifted = { ...(link.terms as Row), validity: { ...((link.terms as Row).validity as Row), end_date: addCalendarDays(today, -1) } }
    await db.query(`update public.power_of_attorney_signing_links set terms_snapshot = $1::jsonb,
      terms_sha256 = encode(sha256(convert_to($1::jsonb::text, 'UTF8')), 'hex') where id = $2`, [JSON.stringify(shifted), link.link_id])
    const hash = (await q<{ h: string }>(`select terms_sha256 as h from public.power_of_attorney_signing_links where id = $1`, [link.link_id]))[0].h
    expect(await accept(token, hash)).toMatchObject({ ok: false, code: 'validity_elapsed' })
    expect(await q(`select id from public.powers_of_attorney`)).toEqual([])
    expect((await q(`select metadata from public.audit_logs where action = 'power_of_attorney_signing_link_refused'`)).map((row) => (row.metadata as Row).reason))
      .toEqual(['validity_elapsed'])
  })

  it('a link frozen before the choice existed keeps 12 months from acceptance', async () => {
    const token = newTokenHash()
    const link = await createLink(null, token)
    const legacy = { ...(link.terms as Row), validity: { months: 12, starts: 'on_acceptance' } }
    await db.query(`update public.power_of_attorney_signing_links set terms_snapshot = $1::jsonb,
      terms_sha256 = encode(sha256(convert_to($1::jsonb::text, 'UTF8')), 'hex') where id = $2`, [JSON.stringify(legacy), link.link_id])
    const hash = (await q<{ h: string }>(`select terms_sha256 as h from public.power_of_attorney_signing_links where id = $1`, [link.link_id]))[0].h
    expect(await accept(token, hash)).toMatchObject({ ok: true })
    expect(await q(`select valid_from::text, valid_to::text from public.powers_of_attorney`))
      .toEqual([{ valid_from: today, valid_to: lastDayAfterMonths(today, 12) }])
  })
})

// "A valid fullmakt already exists" for the signing link means one the contract's supplier
// switch can use (the Z03 gate rule, gridex_supplier_switch_power_of_attorney_v1). A
// fullmakt that only gives facility information never stops a link for the contract.
describe('a valid fullmakt already exists', () => {
  const OTHER_CUSTOMER = id('c', 7), OTHER_SITE = id('d', 7)
  beforeEach(async () => {
    await db.exec(`delete from public.customer_authorization_documents;
      insert into public.customers(id, company_id, customer_type, full_name, personal_number)
        values ('${OTHER_CUSTOMER}', '${A}', 'private', 'Other Consumer', '198001011234') on conflict do nothing;
      insert into public.customer_sites(id, company_id, customer_id, street) values ('${OTHER_SITE}', '${A}', '${CONSUMER}', 'Second Street 2')
        on conflict do nothing;`)
  })
  const JSON_COLUMNS = new Set(['metadata', 'signed_scope_snapshot'])
  async function poa(values: Row = {}, archived = true): Promise<string> {
    const row: Row = { company_id: A, customer_id: CONSUMER, status: 'signed', scope: 'supplier_switch', source: 'website_api',
      accepted_at: new Date(Date.now() - 86400000).toISOString(), valid_from: addCalendarDays(today, -1), valid_to: addCalendarDays(today, 300),
      valid_until: addCalendarDays(today, 300), metadata: {}, ...values }
    const columns = Object.keys(row)
    const inserted = await q<{ id: string }>(`insert into public.powers_of_attorney(${columns.join(', ')})
      values (${columns.map((column, index) => JSON_COLUMNS.has(column) ? `$${index + 1}::jsonb` : `$${index + 1}`).join(', ')}) returning id`,
    columns.map((column) => JSON_COLUMNS.has(column) ? JSON.stringify(row[column]) : row[column]))
    const poaId = inserted[0].id
    if (archived) {
      const doc = await q<{ id: string }>(`insert into public.customer_authorization_documents(company_id, customer_id, power_of_attorney_id,
        document_type, status) values ($1, $2, $3, 'power_of_attorney', 'active') returning id`, [row.company_id, row.customer_id, poaId])
      await db.query(`update public.powers_of_attorney set document_id = $1 where id = $2`, [doc[0].id, poaId])
    }
    return poaId
  }
  const linked = { site_id: SITE, customer_site_id: SITE, customer_contract_id: CONTRACT, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'] }
  const exists = async (customer = CONSUMER, company = A, contract = CONTRACT) =>
    (await q<{ v: boolean }>(`select public.gridex_poa_signing_link_contract_poa_exists_v1($1, $2, $3) as v`, [company, customer, contract]))[0].v
  const gate = async () => (await q<{ v: string | null }>(`select public.gridex_supplier_switch_power_of_attorney_v1($1, $2) as v`, [A, CONTRACT]))[0].v

  it('a fullmakt the contract’s switch can use refuses a new link', async () => {
    const poaId = await poa(linked)
    expect(await gate()).toBe(poaId)
    expect(await exists()).toBe(true)
    expect(await failure(createLink(null))).toBe('poa_signing_link_valid_poa_exists')
  })

  it.each<[string, Row]>([
    ['customer-wide', {}],
    ['bound to the facility but not to the contract', { site_id: SITE, customer_site_id: SITE }],
    ['bound to another contract of the facility', { ...linked, customer_contract_id: id('1', 9) }],
    ['bound to another facility', { ...linked, site_id: OTHER_SITE, customer_site_id: OTHER_SITE }],
    ['signed for facility information only', { ...linked, signed_scope_snapshot: ['facility_information_lookup'] }],
    ['with contradictory contract fields', { ...linked, contract_id: id('1', 9) }],
    ['ended', { ...linked, valid_from: addCalendarDays(today, -400), valid_to: addCalendarDays(today, -1), valid_until: addCalendarDays(today, -1) }],
    ['revoked', { ...linked, status: 'revoked', revoked_at: new Date().toISOString() }],
    ['of another customer', { ...linked, customer_id: OTHER_CUSTOMER }],
    ['of another company', { ...linked, company_id: B }],
  ])('the switch cannot use a fullmakt that is %s, so a link for the contract is created and signed', async (_name, values) => {
    await poa(values)
    expect(await gate()).toBeNull()
    expect(await exists()).toBe(false)
    const token = newTokenHash()
    const link = await createLink(null, token)
    expect(await accept(token, link.terms_sha256)).toMatchObject({ ok: true })
    // The contract now has its own fullmakt; the switch can use it.
    expect(await gate()).not.toBeNull()
    expect(await failure(createLink(null))).toBe('poa_signing_link_valid_poa_exists')
  })

  it('a signed fullmakt of the contract that starts later refuses a second link', async () => {
    await poa({ ...linked, valid_from: addCalendarDays(today, 3) })
    expect(await exists()).toBe(true)
  })

  it('the newest fullmakt of the contract governs: after a revocation an older one does not stop a link', async () => {
    await poa({ ...linked, created_at: new Date(Date.now() - 7200000).toISOString() })
    await poa({ ...linked, status: 'revoked', revoked_at: new Date().toISOString() })
    expect(await gate()).toBeNull()
    expect(await exists()).toBe(false)
  })

  it('is company-bound and closed to the application roles', async () => {
    await poa(linked)
    expect(await exists(CONSUMER, B)).toBe(false)
    expect(await exists(OTHER_CUSTOMER)).toBe(false)
    expect(await q(`select has_function_privilege('authenticated', 'public.gridex_poa_signing_link_contract_poa_exists_v1(uuid, uuid, uuid)', 'execute') as a,
      has_function_privilege('anon', 'public.gridex_poa_signing_link_contract_poa_exists_v1(uuid, uuid, uuid)', 'execute') as b`)).toEqual([{ a: false, b: false }])
  })
})

async function seedOnlineContract() {
  await db.exec(`insert into tenant_contract_assignments(id, company_id) values ('${ASSIGNMENT}', '${A}');
    insert into contract_publications(id, assignment_id) values ('${PUBLICATION}', '${ASSIGNMENT}');
    insert into contract_product_versions(id, status, locked_at, power_of_attorney_required) values ('${PRODUCT}', 'approved', now(), true);
    insert into price_plan_versions(id, status, locked_at) values ('${PRICE_PLAN}', 'published', now());
    insert into contract_publication_versions(id, contract_publication_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, status, locked_at)
      values ('${PUBLICATION_VERSION}', '${PUBLICATION}', '${PRODUCT}', '${PRICE_PLAN}', '${BUNDLE}', 'published', now());
    insert into contract_price_snapshots(id, company_id, contract_id, snapshot_hash) values ('${PRICE_SNAPSHOT}', '${A}', '${ONLINE_CONTRACT}', 'price-sha');
    insert into customer_contracts(id, company_id, customer_id, customer_site_id, status, contract_price_snapshot_id,
      contract_publication_version_id, contract_product_version_id, price_plan_version_id, legal_bundle_version_id, contract_name, contract_number)
      values ('${ONLINE_CONTRACT}', '${A}', '${CONSUMER}', '${SITE}', 'pending_signature', '${PRICE_SNAPSHOT}', '${PUBLICATION_VERSION}',
        '${PRODUCT}', '${PRICE_PLAN}', '${BUNDLE}', 'Fast elavtal', 'A-2');`)
}
const COMMAND = id('6', 1)
// PostgREST runs a service-role call as SET ROLE service_role; the command checks that setting.
async function queued(validity: unknown, mail: Row | null = { token_hash: ONLINE_TOKEN }): Promise<Row | null> {
  await db.exec('begin; set local role service_role;')
  try {
    const result = await db.query<{ result: Row | null }>(`select public.gridex_queue_customer_contract_signature_command_v2($1, $2, $3, $4,
      'consumer@example.invalid', 'internal', 72, $5, null, $6::jsonb, $7::jsonb) as result`,
    [A, CONSUMER, ONLINE_CONTRACT, ACTOR, COMMAND, json(mail), json(validity)])
    await db.exec('commit')
    return result.rows[0].result
  } catch (error) {
    await db.exec('rollback')
    throw error
  }
}
const finalize = () => rpc('gridex_finalize_customer_contract_signature_v2',
  [ONLINE_TOKEN, 'iphash', 'Vitest UA', '192.0.2.8', true, ['supplier_switch', 'facility_information_lookup'], 'ops_online_poa_v1'])

describe('online contract signing with a fullmakt', () => {
  beforeEach(seedOnlineContract)

  it('freezes the choice on the request the command inserts; the probe and a replay with another choice are checked', async () => {
    const start = addCalendarDays(today, 3)
    const choice = { starts: 'fixed_date', start_date: start, ends: 'end_date', end_date: addCalendarDays(today, 100) }
    expect(await failure(queued({ starts: 'fixed_date', start_date: addCalendarDays(today, -1) }, null))).toBe('poa_validity_start_in_past')
    expect(await queued(choice, null)).toBeNull()
    const sent = await queued(choice)
    const frozen = normalizePoaValidityChoice(choice, today)
    expect(sent).toMatchObject({ replayed: false, poa_validity: frozen })
    expect(await rpc('gridex_signature_request_poa_validity_v1', [ONLINE_TOKEN])).toEqual(frozen)
    expect(await queued(choice)).toMatchObject({ replayed: true })
    expect(await failure(queued(null))).toBe('signature_command_scope_conflict')
  })

  it('never lets the frozen choice change after the request is stored', async () => {
    await queued({ months: 6 })
    expect(await failure(db.query(`update public.customer_contract_signature_requests set poa_validity_choice = null`))).toBe('poa_validity_frozen')
    expect(await failure(db.query(`update public.customer_contract_signature_requests set poa_validity_choice = $1::jsonb`,
      [json(normalizePoaValidityChoice({ months: 36 }, today))]))).toBe('poa_validity_frozen')
    expect(await failure(db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id,
      token_hash, recipient_email, expires_at, poa_validity_choice) values ($1, $2, $3, $4, 'x@example.invalid', now() + interval '1 day', '{"months": 6}')`,
    [A, CONSUMER, ONLINE_CONTRACT, sha('other')]))).toBe('poa_validity_invalid')
  })

  it('signs the fullmakt with the frozen start and end and binds the choice in the signature snapshot', async () => {
    const start = addCalendarDays(today, 3)
    await queued({ starts: 'fixed_date', start_date: start, months: 24 })
    await finalize()
    const end = lastDayAfterMonths(start, 24)
    const rows = await q(`select p.valid_from::text, p.valid_to::text, p.fullmakt_snapshot, p.evidence_payload, c.signature_snapshot
      from public.powers_of_attorney p join public.customer_contracts c on c.id = p.customer_contract_id`)
    expect(rows).toHaveLength(1)
    const frozen = normalizePoaValidityChoice({ starts: 'fixed_date', start_date: start, months: 24 }, today)
    expect(rows[0]).toMatchObject({ valid_from: start, valid_to: end, fullmakt_snapshot: { valid_from: start, valid_to: end, validity: frozen },
      evidence_payload: { validity_choice: frozen } })
    expect((rows[0].signature_snapshot as Row).power_of_attorney_snapshot).toMatchObject({ valid_from: start, valid_to: end, validity: frozen })
  })

  it('a request without a choice keeps the signing day and 12 months', async () => {
    await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
      recipient_email, channel, expires_at) values ($1, $2, $3, $4, 'consumer@example.invalid', 'internal', now() + interval '1 day')`,
    [A, CONSUMER, ONLINE_CONTRACT, ONLINE_TOKEN])
    await finalize()
    expect(await q(`select valid_from::text, valid_to::text from public.powers_of_attorney`))
      .toEqual([{ valid_from: today, valid_to: lastDayAfterMonths(today, 12) }])
  })

  it('refuses the signing after the chosen last day and commits nothing', async () => {
    const elapsed = { schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null, ends: 'end_date', months: null,
      end_date: addCalendarDays(today, -1) }
    await db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash,
      recipient_email, channel, expires_at, poa_validity_choice) values ($1, $2, $3, $4, 'consumer@example.invalid', 'internal',
      now() + interval '1 day', $5::jsonb)`, [A, CONSUMER, ONLINE_CONTRACT, ONLINE_TOKEN, json(elapsed)])
    expect(await failure(finalize())).toBe('poa_validity_elapsed')
    expect(await q(`select status, signed_at from public.customer_contracts where id = $1`, [ONLINE_CONTRACT]))
      .toEqual([{ status: 'pending_signature', signed_at: null }])
    expect(await q(`select id from public.powers_of_attorney`)).toEqual([])
  })
})
