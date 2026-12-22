// N37: how a contract was sold (lag 2005:59 2 kap. 2, 2 a, 3 a, 5 §§). Runs the actual migration
// 20261224930000 in PostgreSQL (PGlite) over table columns from supabase/schema.sql and the real
// withdrawal-right and identity functions. The permission gate is a small stand-in, and the signing
// commands are represented by the contract update they make. Not hosted RLS qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const migration = read('supabase/migrations/20261224930000_contract_sales_channel_registration.sql')
const importMigration = read('supabase/migrations/20261224993000_uploaded_agreement_registers_channel_with_import.sql')
const withdrawal = read('supabase/migrations/20261224170000_withdrawal_fourteen_days_early_start.sql')
const functionFrom = (source: string, start: string, end: string) => {
  const from = source.indexOf(start)
  return source.slice(from, source.indexOf(end, from) + end.length)
}
const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), ACTOR = id('e', 1), READER = id('e', 2)
const CONSUMER = id('c', 1), BUSINESS = id('c', 2), SOLE = id('c', 3), ASSOCIATION = id('c', 4), CUSTOMER_B = id('c', 9)
const PRIVATE_CONTRACT = id('1', 1), BUSINESS_CONTRACT = id('1', 2), SOLE_CONTRACT = id('1', 3), ASSOCIATION_CONTRACT = id('1', 4), LEGACY = id('1', 5), CONTRACT_B = id('1', 9)
const contractOf: Record<string, string> = { [CONSUMER]: PRIVATE_CONTRACT, [BUSINESS]: BUSINESS_CONTRACT, [SOLE]: SOLE_CONTRACT, [ASSOCIATION]: ASSOCIATION_CONTRACT }

let db: PGlite
let links = 0
async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> { return (await db.query<T>(sql, params)).rows }
async function failure(run: Promise<unknown>) {
  try { await run } catch (error) { return (error as Error).message }
  return 'accepted'
}

const register = async (registration: Row, input: { method?: string; customer?: string; contract?: string; company?: string; actor?: string } = {}) =>
  (await q<{ r: Row }>('select public.gridex_register_contract_sales_channel_v1($1,$2,$3,$4,$5,$6) r', [input.company ?? A, input.customer ?? CONSUMER,
    input.contract ?? contractOf[input.customer ?? CONSUMER], input.actor ?? ACTOR, input.method ?? 'uploaded_agreement', JSON.stringify(registration)]))[0].r
const PHONE = { sales_channel: 'telephone_company_initiative', call_at: '2026-12-01T09:00:00Z', offer_sent_at: '2026-12-01T10:00:00Z', offer_sent_method: 'email',
  invalidity_notice_confirmed: true, withdrawal_information_confirmed: true, customer_signed_on: '2026-12-02' }
const VISIT = { sales_channel: 'off_premises', information_form: 'paper', withdrawal_information_confirmed: true, customer_signed_on: '2026-12-02' }

async function link(input: { contract?: string; customer?: string; channel?: string } = {}) {
  const token = `hash-${++links}`
  const row = (await q<{ id: string }>(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, token_hash, recipient_email, channel, expires_at)
    values ($1,$2,$3,$4,'kund@example.invalid',$5, clock_timestamp() + interval '1 day') returning id`,
  [A, input.customer ?? CONSUMER, input.contract ?? PRIVATE_CONTRACT, token, input.channel ?? 'internal']))[0]
  return { id: row.id, token }
}
const acknowledge = (token: string, consent = false, version: string | null = 'v1') =>
  q('select public.gridex_acknowledge_signing_sales_channel_v1($1,$2,$3) r', [token, version, consent])
const signByLink = (requestId: string, contract = PRIVATE_CONTRACT) =>
  q(`update public.customer_contracts set status='signed', signed_at=now(), signature_snapshot=$2 where id=$1`, [contract, JSON.stringify({ signature_request_id: requestId })])
const signByImport = (signedAt = '2026-12-02T12:00:00Z', contract = PRIVATE_CONTRACT) =>
  q(`update public.customer_contracts set status='signed', signed_at=$3, signature_snapshot=$2 where id=$1`,
    [contract, JSON.stringify({ schema: 'gridex_imported_signed_contract_v1' }), signedAt])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;
    create function public.gridex_contract_actor_has_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean
      language sql as $$select p_actor_user_id = '${ACTOR}' and p_company_id = '${A}' and p_permission = 'contracts.write'$$;`)
  for (const name of ['companies', 'customers', 'customer_contracts', 'customer_contract_signature_requests', 'customer_authorization_documents', 'audit_logs']) {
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
  await db.exec(`create unique index on public.customer_contracts(company_id, id);
    alter table public.audit_logs alter column actor_type set not null, alter column request_id set not null, alter column correlation_id set not null,
      alter column resource_type set not null, alter column resource_id set not null;`)
  await db.exec(functionFrom(schema, 'CREATE FUNCTION public.gridex_normalize_swedish_identity(', '\n$$;'))
  await db.exec(functionFrom(withdrawal, 'CREATE OR REPLACE FUNCTION public.gridex_customer_withdrawal_right_v1(', '$body$;'))
  await db.query(`insert into public.companies(id, name) values ($1,'Alpha El'), ($2,'Beta El')`, [A, B])
  // Signed before the rule: applied migration leaves it alone.
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, signed_at) values ($1,$2,$3,'signed','2026-11-01T10:00:00Z')`, [LEGACY, A, CONSUMER])
  await db.exec(migration)
  // Stand-in for the import command, with its real trigger name: refuses, or signs the contract.
  await db.exec(`create function public.stand_in_import() returns trigger language plpgsql as $$ begin
      if new.metadata ? 'refuse' then raise exception '%', new.metadata->>'refuse'; end if;
      update public.customer_contracts set status = 'signed', signed_at = (new.metadata->>'declaredSignedDate' || 'T12:00:00Z')::timestamptz,
        signature_snapshot = '{"schema":"gridex_imported_signed_contract_v1"}' where id = new.customer_contract_id;
      return new; end $$;
    create trigger zz_customer_authorization_documents_finalize_signed_agreement_v after insert on public.customer_authorization_documents
      for each row execute function public.stand_in_import();`)
  await db.exec(importMigration)
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  await db.exec(`delete from public.customer_contract_signature_requests; delete from public.customer_contracts where id <> '${LEGACY}';
    delete from public.customer_contract_sales_channels; delete from public.audit_logs; delete from public.customers;`)
  await db.query(`insert into public.customers(id, company_id, customer_type, org_number) values ($1,$6,'private',null), ($2,$6,'business','5566778899'),
    ($3,$6,'business','9002021234'), ($4,$6,'association','8020001234'), ($5,$7,'private',null)`, [CONSUMER, BUSINESS, SOLE, ASSOCIATION, CUSTOMER_B, A, B])
  for (const [customer, contract] of Object.entries(contractOf)) {
    await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status) values ($1,$2,$3,'pending_signature')`, [contract, A, customer])
  }
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status) values ($1,$2,$3,'pending_signature')`, [CONTRACT_B, B, CUSTOMER_B])
})

describe('registration', () => {
  it('stores the channel with an audit row, company-bound, and keeps an identical registration', async () => {
    const first = await register(PHONE)
    expect(first).toMatchObject({ created: true, customer_kind: 'consumer' })
    expect(await register(PHONE)).toMatchObject({ id: first.id, created: false })
    expect(await q('select company_id, customer_contract_id, sales_channel, created_by from public.customer_contract_sales_channels')).toEqual([
      { company_id: A, customer_contract_id: PRIVATE_CONTRACT, sales_channel: 'telephone_company_initiative', created_by: ACTOR }])
    const audit = await q<{ action: string; company_id: string; actor_user_id: string; new_values: Row; metadata: Row }>('select * from public.audit_logs')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ action: 'customer_contract.sales_channel_registered', company_id: A, actor_user_id: ACTOR, metadata: { customer_id: CONSUMER } })
    expect(audit[0].new_values).toMatchObject({ offer_sent_method: 'email', customer_signed_on: '2026-12-02' })
  })

  it('refuses another company, a customer that is not the contract\'s, and a user without the permission', async () => {
    expect(await failure(register(PHONE, { contract: CONTRACT_B, customer: CUSTOMER_B }))).toBe('sales_channel_contract_not_found')
    expect(await failure(register(PHONE, { contract: PRIVATE_CONTRACT, customer: BUSINESS }))).toBe('sales_channel_contract_not_found')
    expect(await failure(register(PHONE, { company: B, contract: CONTRACT_B, customer: CUSTOMER_B }))).toContain('contract_permission_denied')
    expect(await failure(register(PHONE, { actor: READER }))).toContain('contract_permission_denied')
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(register(PHONE))).toBe('sales_channel_service_role_required')
  })

  it.each([
    ['no channel', { ...PHONE, sales_channel: null }, 'sales_channel_required'],
    ['no call time', { ...PHONE, call_at: null }, 'sales_channel_call_time_required'],
    ['no written offer', { ...PHONE, offer_sent_at: null }, 'sales_channel_offer_required'],
    ['offer without how', { ...PHONE, offer_sent_method: null }, 'sales_channel_offer_required'],
    ['no notice of invalidity', { ...PHONE, invalidity_notice_confirmed: false }, 'sales_channel_invalidity_notice_required'],
    ['offer before the call', { ...PHONE, offer_sent_at: '2026-12-01T08:00:00Z' }, 'sales_channel_offer_before_call'],
    ['signed the day before the offer', { ...PHONE, customer_signed_on: '2026-11-30' }, 'sales_channel_signed_before_offer'],
    ['same day without a time', { ...PHONE, customer_signed_on: '2026-12-01' }, 'sales_channel_signed_time_required'],
    ['same day, signed during the call', { ...PHONE, customer_signed_on: '2026-12-01', customer_signed_at: '2026-12-01T09:30:00Z' }, 'sales_channel_signed_before_offer'],
    ['call in the future', { ...PHONE, call_at: '2099-01-01T10:00:00Z' }, 'sales_channel_time_in_future'],
    ['no withdrawal information', { ...PHONE, withdrawal_information_confirmed: false }, 'sales_channel_withdrawal_information_required'],
    ['visit without paper or consent', { ...VISIT, information_form: null }, 'sales_channel_information_form_required'],
    ['visit without withdrawal information', { ...VISIT, withdrawal_information_confirmed: false }, 'sales_channel_withdrawal_information_required'],
    ['unreadable time', { ...PHONE, call_at: 'igår' }, 'sales_channel_input_invalid'],
  ])('consumer: refuses %s', async (_name, registration, message) => {
    expect(await failure(register(registration))).toBe(message)
    expect(await q('select 1 from public.customer_contract_sales_channels')).toEqual([])
  })

  it('accepts a signature the same day after the offer, paper and digital consent', async () => {
    await register({ ...PHONE, customer_signed_on: '2026-12-01', customer_signed_at: '2026-12-01T10:30:00Z' })
    await register(VISIT)
    await register({ ...VISIT, information_form: 'digital_consent' })
    expect(await q('select 1 from public.customer_contract_sales_channels')).toHaveLength(3)
  })

  it('companies: only the channel. A sole trader: also the withdrawal information', async () => {
    const bare = { sales_channel: 'telephone_company_initiative', customer_signed_on: '2026-12-02' }
    expect(await register(bare, { customer: BUSINESS })).toMatchObject({ customer_kind: 'business' })
    expect(await register(bare, { customer: ASSOCIATION })).toMatchObject({ customer_kind: 'business' })
    expect(await failure(register({ sales_channel: null, customer_signed_on: '2026-12-02' }, { customer: BUSINESS }))).toBe('sales_channel_required')
    expect(await failure(register(bare, { customer: SOLE }))).toBe('sales_channel_withdrawal_information_required')
    expect(await register({ ...bare, withdrawal_information_confirmed: true }, { customer: SOLE })).toMatchObject({ customer_kind: 'sole_trader' })
  })

  it('an unknown customer type is protected as a consumer', async () => {
    await db.query('update public.customers set customer_type = null where id = $1', [BUSINESS])
    expect(await failure(register({ sales_channel: 'telephone_company_initiative', customer_signed_on: '2026-12-02' }, { customer: BUSINESS }))).toBe('sales_channel_call_time_required')
  })
})

describe('uploaded agreement', () => {
  it('does not take effect without a registration, or with another signing day', async () => {
    expect(await failure(signByImport())).toBe('sales_channel_required')
    await register(PHONE)
    expect(await failure(signByImport('2026-12-01T09:30:00Z'))).toBe('sales_channel_signed_day_mismatch')
    expect(await q('select status from public.customer_contracts where id=$1', [PRIVATE_CONTRACT])).toEqual([{ status: 'pending_signature' }])
    await signByImport()
    expect(await failure(register(VISIT))).toBe('sales_channel_locked')
    expect(await register(PHONE)).toMatchObject({ created: false })
  })

  it('does not take effect when the customer became a consumer after the registration', async () => {
    await register({ sales_channel: 'telephone_company_initiative', customer_signed_on: '2026-12-02' }, { customer: BUSINESS })
    await db.query(`update public.customers set customer_type = 'private' where id = $1`, [BUSINESS])
    expect(await failure(signByImport(undefined, BUSINESS_CONTRACT))).toBe('sales_channel_customer_kind_changed')
  })
})

describe('uploaded agreement: registration and import in one transaction (20261224993000)', () => {
  const upload = (registration: Row | null, input: { metadata?: Row; actor?: string; role?: string } = {}) => q(`insert into public.customer_authorization_documents(company_id, customer_id,
      customer_contract_id, document_type, status, created_by, file_path, metadata) values ($1,$2,$3,'complete_agreement','active',$4,'avtal.pdf',$5)`,
  [A, CONSUMER, PRIVATE_CONTRACT, input.actor ?? ACTOR, JSON.stringify({ source: 'customer_intake', documentRole: 'signed_agreement', declaredSignedDate: '2026-12-02',
    ...(registration ? { salesChannelRegistration: registration } : {}), ...input.metadata })])
  const methods = async () => (await q<{ method: string }>('select method from public.customer_contract_sales_channels order by seq')).map((row) => row.method)

  it('a refused import leaves the earlier registration in force and the customer\'s link can still be signed', async () => {
    await register({ sales_channel: 'company_premises' }, { method: 'signing_link' })
    const { id: requestId } = await link()
    const refusal = 'admin_signed_contract_import_manual_binding_requires_reconciliation'
    expect(await failure(upload(PHONE, { metadata: { refuse: refusal } }))).toBe(refusal)
    expect(await failure(upload(PHONE, { metadata: { declaredSignedDate: '2026-12-01' } }))).toBe('sales_channel_signed_day_mismatch')
    expect(await failure(upload({ ...PHONE, offer_sent_at: null }))).toBe('sales_channel_offer_required')
    expect(await methods()).toEqual(['signing_link'])
    await signByLink(requestId)
    expect(await q('select status from public.customer_contracts where id=$1', [PRIVATE_CONTRACT])).toEqual([{ status: 'signed' }])
  })

  it('an accepted import registers the channel, audited with the staff member, and signs the contract', async () => {
    await register({ sales_channel: 'company_premises' }, { method: 'signing_link' })
    await upload(PHONE)
    expect(await methods()).toEqual(['signing_link', 'uploaded_agreement'])
    expect(await q('select status from public.customer_contracts where id=$1', [PRIVATE_CONTRACT])).toEqual([{ status: 'signed' }])
    expect(await q(`select actor_user_id from public.audit_logs where metadata->>'method' = 'uploaded_agreement'`)).toEqual([{ actor_user_id: ACTOR }])
  })

  it('still needs the statement, the permission and the server', async () => {
    expect(await failure(upload(null))).toBe('sales_channel_required')
    expect(await failure(upload(PHONE, { actor: READER }))).toContain('contract_permission_denied')
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(upload(PHONE))).toBe('sales_channel_service_role_required')
    expect(await methods()).toEqual([])
  })
})

describe('signing link', () => {
  const PHONE_LINK = { sales_channel: 'telephone_company_initiative', call_at: '2026-12-01T09:00:00Z' }

  it('a staff link needs the registration; website and portal links do not', async () => {
    expect(await failure(link())).toBe('sales_channel_required')
    await register(PHONE)
    expect(await failure(link())).toBe('sales_channel_required')
    const website = await link({ channel: 'website', customer: BUSINESS, contract: BUSINESS_CONTRACT })
    await signByLink(website.id, BUSINESS_CONTRACT)
  })

  it('phone: no contract unless the page showed the notice for this link', async () => {
    expect(await failure(register({ sales_channel: 'telephone_company_initiative' }, { method: 'signing_link' }))).toBe('sales_channel_call_time_required')
    await register(PHONE_LINK, { method: 'signing_link' })
    const { id: requestId, token } = await link()
    expect((await q<{ r: Row }>('select public.gridex_signing_sales_channel_v1($1) r', [token]))[0].r).toMatchObject({ sales_channel: 'telephone_company_initiative', customer_kind: 'consumer' })
    expect(await failure(signByLink(requestId))).toBe('sales_channel_acknowledgement_missing')
    expect(await failure(acknowledge(token, false, ''))).toBe('sales_channel_notice_required')
    await acknowledge(token)
    await signByLink(requestId)
    expect(await q('select status from public.customer_contracts where id=$1', [PRIVATE_CONTRACT])).toEqual([{ status: 'signed' }])
  })

  it('at the customer: no contract without the customer\'s own consent to digital form', async () => {
    await register({ sales_channel: 'off_premises' }, { method: 'signing_link' })
    const { id: requestId, token } = await link()
    expect(await failure(acknowledge(token, false))).toBe('sales_channel_digital_consent_required')
    expect(await failure(signByLink(requestId))).toBe('sales_channel_acknowledgement_missing')
    await acknowledge(token, true)
    await signByLink(requestId)
  })

  it('a link sent before the channel was changed cannot be signed', async () => {
    await register({ sales_channel: 'company_premises' }, { method: 'signing_link' })
    const { id: requestId } = await link()
    await register(PHONE_LINK, { method: 'signing_link' })
    expect(await failure(signByLink(requestId))).toBe('sales_channel_link_outdated')
  })

  it('cannot be activated past the signature', async () => {
    await register(PHONE_LINK, { method: 'signing_link' })
    expect(await failure(q(`update public.customer_contracts set status='active', signed_at=now() where id=$1`, [PRIVATE_CONTRACT]))).toBe('sales_channel_link_outdated')
  })

  it('companies sign without an acknowledgement', async () => {
    await register({ sales_channel: 'telephone_company_initiative' }, { method: 'signing_link', customer: BUSINESS })
    const { id: requestId, token } = await link({ customer: BUSINESS, contract: BUSINESS_CONTRACT })
    expect((await q<{ r: Row }>('select public.gridex_acknowledge_signing_sales_channel_v1($1,$2,$3) r', [token, 'v1', false]))[0].r).toEqual({ required: false })
    await signByLink(requestId, BUSINESS_CONTRACT)
  })
})

describe('earlier contracts and access', () => {
  it('an earlier signed contract is unchanged, still updatable, and can only be completed with its own signing day', async () => {
    expect(await q('select 1 from public.customer_contract_sales_channels where customer_contract_id=$1', [LEGACY])).toEqual([])
    await db.query(`update public.customer_contracts set status='active' where id=$1`, [LEGACY])
    const late = { sales_channel: 'company_premises', customer_signed_on: '2026-11-01' }
    expect(await failure(register(late, { contract: LEGACY }))).toBe('sales_channel_contract_signed')
    expect(await failure(register({ ...late, customer_signed_on: '2026-11-02' }, { contract: LEGACY, method: 'recorded_afterwards' }))).toBe('sales_channel_signed_day_mismatch')
    await register(late, { contract: LEGACY, method: 'recorded_afterwards' })
    expect(await failure(register({ ...late, sales_channel: 'distance_customer_initiative', withdrawal_information_confirmed: true }, { contract: LEGACY, method: 'recorded_afterwards' }))).toBe('sales_channel_locked')
    expect(await failure(register(late, { method: 'recorded_afterwards' }))).toBe('sales_channel_contract_not_signed')
  })

  it('no role reads or writes the tables directly except the server reading them', async () => {
    for (const table of ['customer_contract_sales_channels', 'customer_contract_sales_channel_acknowledgements']) {
      expect((await q(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.${table}'::regclass`))[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true })
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const [grant] = await q(`select has_table_privilege('${role}','public.${table}','select') s, has_table_privilege('${role}','public.${table}','insert,update,delete,truncate') w`)
        expect(grant).toEqual({ s: role === 'service_role', w: false })
      }
    }
    const open = await q(`select proname from pg_proc where proname like '%sales_channel%' and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('authenticated', oid, 'execute'))`)
    expect(open).toEqual([])
  })
})
