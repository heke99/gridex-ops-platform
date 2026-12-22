// 20261222931000: the whole offer as PDFs on the invitation after a sales call (lag 2005:59
// 2 kap. 3 a §), and complete withdrawal information before the signature (2 kap. 2 and 4 §§).
// Runs the real migrations 20261222930000 and 20261222931000 in PostgreSQL (PGlite) over table
// columns from supabase/schema.sql. Command v3 is a bounded fixture writing the request and the
// queued mail the way 20261124041100 does. Not hosted RLS qualification.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SalesChannelError, salesChannelErrorFrom } from '@/lib/customer-contracts/salesChannel'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const between = (source: string, start: string, end: string) => {
  const from = source.indexOf(start)
  return source.slice(from, source.indexOf(end, from) + end.length)
}
const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), ACTOR = id('e', 1)
const CONSUMER = id('c', 1), BUSINESS = id('c', 2), SOLE = id('c', 3), CUSTOMER_B = id('c', 9)
const CONTRACT: Record<string, string> = { [CONSUMER]: id('1', 1), [BUSINESS]: id('1', 2), [SOLE]: id('1', 3), [CUSTOMER_B]: id('1', 9) }
const BUNDLE = id('2', 1), BUNDLE_B = id('2', 2)
const PDF = { filename: 'anbud-elavtal.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF-1.4 anbud').toString('base64') }
const SIGNATURE = 'uuid,uuid,uuid,uuid,text,text,double precision,uuid,uuid,jsonb,jsonb,jsonb,timestamptz'

let db: PGlite
let commands = 0
async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> { return (await db.query<T>(sql, params)).rows }
async function failure(run: Promise<unknown>) {
  try { await run } catch (error) { return (error as Error).message }
  return 'accepted'
}
const register = (customer: string, registration: Row, method = 'signing_link', company = A) =>
  q('select public.gridex_register_contract_sales_channel_v1($1,$2,$3,$4,$5,$6)', [company, customer, CONTRACT[customer], ACTOR, method, JSON.stringify(registration)])
const PHONE = { sales_channel: 'telephone_company_initiative', call_at: '2026-12-01T09:00:00Z' }

async function command(version: 'v3' | 'v4', customer: string, attachments: unknown = [PDF], key = id('9', ++commands), company = A, role = 'service_role'): Promise<Row | null> {
  await db.exec(`begin; set local role ${role};`)
  try {
    const args = [company, customer, CONTRACT[customer], ACTOR, 'kund@example.invalid', 'internal', 72, key, null, '{"subject":"Anbud"}', null, null, null]
    const extra = version === 'v4' ? [JSON.stringify(attachments)] : []
    const result = await db.query<{ r: Row | null }>(`select public.gridex_queue_customer_contract_signature_command_${version}(${[...args, ...extra].map((_, i) => `$${i + 1}`).join(',')}) r`, [...args, ...extra])
    await db.exec('commit')
    return result.rows[0].r
  } catch (error) {
    await db.exec('rollback')
    throw error
  }
}

async function publish(change: { module?: string; sql?: string } = {}) {
  await db.exec('delete from public.legal_bundle_version_documents')
  for (const [bundle, n] of [[BUNDLE, 1], [BUNDLE_B, 2]] as const) {
    for (const key of ['withdrawal_right', 'withdrawal_form']) {
      await db.query(`insert into public.legal_bundle_version_documents(legal_bundle_version_id, module_key, title, rendered_body, legal_template_version_id, unresolved_variables, tenant_customized)
        select $1, $2, v.title, 'Kontakta Bolag ${n}, Provgatan 1, kund@example.invalid. Så gör du.', v.id, '{}', false from public.legal_template_versions v
          join public.withdrawal_information_approved_versions a on a.version_label = $2 and a.content_sha256 = encode(sha256(convert_to(v.title || E'\\n' || v.body,'UTF8')),'hex')`, [bundle, key])
    }
  }
  if (change.sql) await db.query(`update public.legal_bundle_version_documents set ${change.sql} where legal_bundle_version_id = $1 and module_key = $2`, [BUNDLE, change.module ?? 'withdrawal_form'])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select 'service_role'$$;
    create function public.gridex_contract_actor_has_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql as $$select true$$;`)
  for (const name of ['companies', 'customers', 'customer_contracts', 'customer_contract_signature_requests', 'audit_logs', 'legal_bundle_versions',
    'legal_bundle_version_documents', 'legal_template_versions', 'tenant_email_outbox']) {
    const ddl = schema.match(new RegExp(String.raw`CREATE TABLE public\.${name} \([\s\S]*?\n\);`))![0]
    const columns = ddl.split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      return column.startsWith('id uuid') ? 'id uuid primary key default gen_random_uuid()' : column
    })
    await db.exec(`create table public.${name} (${columns.join(', ')})`)
  }
  await db.exec(`create unique index on public.customer_contracts(company_id, id);
    create table public.withdrawal_information_approved_versions(content_sha256 text primary key, module_key text not null, version_label text not null);`)
  await db.exec(between(schema, 'CREATE FUNCTION public.gridex_normalize_swedish_identity(', '\n$$;'))
  await db.exec(between(read('supabase/migrations/20261222170000_withdrawal_fourteen_days_early_start.sql'), 'CREATE OR REPLACE FUNCTION public.gridex_customer_withdrawal_right_v1(', '$body$;'))
  await db.exec(read('supabase/migrations/20261222930000_contract_sales_channel_registration.sql'))
  await db.exec(`create function public.gridex_queue_customer_contract_signature_command_v3(p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_actor uuid, p_to text,
      p_channel text, p_hours double precision, p_command uuid, p_expected uuid, p_mail jsonb, p_poa jsonb, p_doc jsonb, p_updated timestamptz)
    returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
    declare v_log uuid := gen_random_uuid(); v_old text; begin
      select metadata->>'log' into v_old from public.customer_contract_signature_requests where metadata->>'command' = p_command::text;
      if v_old is not null then return jsonb_build_object('replayed', true, 'communication_log_id', v_old); end if;
      if p_mail is null then return null; end if;
      insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, channel, recipient_email, token_hash, expires_at, metadata)
        values (p_company_id, p_customer_id, p_contract_id, p_channel, p_to, v_log::text, now() + interval '3 days', jsonb_build_object('command', p_command, 'log', v_log));
      insert into public.tenant_email_outbox(company_id, customer_id, communication_log_id, email_type, to_email, subject, html_body, status)
        values (p_company_id, p_customer_id, v_log, 'contract.signature_requested', p_to, 'Anbud', '<p>x</p>', 'queued');
      return jsonb_build_object('replayed', false, 'communication_log_id', v_log); end $$;
    grant execute on function public.gridex_queue_customer_contract_signature_command_v3(${SIGNATURE}) to service_role;`)
  await db.query(`insert into public.companies(id, name) values ($1,'Bolag 1'), ($2,'Bolag 2')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, customer_type, org_number) values ($1,$5,'private',null), ($2,$5,'business','5566778899'), ($3,$5,'business','9002021234'), ($4,$6,'private',null)`,
    [CONSUMER, BUSINESS, SOLE, CUSTOMER_B, A, B])
  await db.query(`insert into public.legal_bundle_versions(id, company_id) values ($1,$2), ($3,$4)`, [BUNDLE, A, BUNDLE_B, B])
  for (const key of ['withdrawal_right', 'withdrawal_form']) {
    await db.query(`insert into public.legal_template_versions(title, body) values ($1, 'Standardtext')`, [key])
    await db.query(`insert into public.withdrawal_information_approved_versions values (encode(sha256(convert_to($1 || E'\\nStandardtext','UTF8')),'hex'), $1, $1)`, [key])
  }
  await db.exec(read('supabase/migrations/20261222931000_telephone_offer_attachment_and_withdrawal_information.sql'))
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`delete from public.tenant_email_outbox; delete from public.customer_contract_signature_requests; delete from public.customer_contracts; delete from public.customer_contract_sales_channels;`)
  for (const [customer, contract] of Object.entries(CONTRACT)) {
    await db.query(`insert into public.customer_contracts(id, company_id, customer_id, status, legal_bundle_version_id) values ($1,$2,$3,'pending_signature',$4)`,
      [contract, customer === CUSTOMER_B ? B : A, customer, customer === CUSTOMER_B ? BUNDLE_B : BUNDLE])
  }
  await publish()
})

describe('the offer after a sales call', () => {
  it('a link without the offer attached is refused by the database, and nothing is queued', async () => {
    await register(CONSUMER, PHONE)
    expect(await failure(command('v3', CONSUMER))).toContain('sales_channel_offer_document_required')
    expect(await q('select id from public.tenant_email_outbox union all select id from public.customer_contract_signature_requests')).toEqual([])
  })

  it('stores the PDFs on the queued mail of this contract; a replay keeps what was sent', async () => {
    await register(CONSUMER, PHONE)
    await register(CUSTOMER_B, PHONE, 'signing_link', B)
    await command('v4', CUSTOMER_B, [{ ...PDF, filename: 'bolag-b.pdf' }], undefined, B)
    const key = id('9', 900)
    expect(await command('v4', CONSUMER, [PDF], key)).toMatchObject({ replayed: false })
    expect(await command('v4', CONSUMER, [{ ...PDF, filename: 'annan.pdf' }], key)).toMatchObject({ replayed: true })
    expect(await q('select company_id, attachments from public.tenant_email_outbox order by company_id')).toEqual([
      { company_id: A, attachments: [PDF] }, { company_id: B, attachments: [{ ...PDF, filename: 'bolag-b.pdf' }] }])
  })

  it('the permission to send does not outlive the command', async () => {
    await register(CONSUMER, PHONE)
    await db.exec('begin')
    await q(`select set_config('role', 'service_role', true)`)
    const args = [A, CONSUMER, CONTRACT[CONSUMER], ACTOR, 'kund@example.invalid', 'internal', 72, id('9', 901), null, '{}', null, null, null]
    await db.query(`select public.gridex_queue_customer_contract_signature_command_v4(${args.map((_, i) => `$${i + 1}`).join(',')},$14)`, [...args, JSON.stringify([PDF])])
    args[7] = id('9', 902)
    const second = await failure(db.query(`select public.gridex_queue_customer_contract_signature_command_v3(${args.map((_, i) => `$${i + 1}`).join(',')})`, args))
    await db.exec('rollback')
    expect(second).toContain('sales_channel_offer_document_required')
  })

  it.each([
    ['no attachment', []],
    ['an object', { filename: 'a.pdf' }],
    ['a file that is not a PDF', [{ ...PDF, content: Buffer.from('<html>').toString('base64') }]],
    ['another content type', [{ ...PDF, contentType: 'text/html' }]],
    ['a path as the name', [{ ...PDF, filename: '../a.pdf' }]],
    ['a list with a string', ['%PDF-']],
  ])('refuses %s', async (_name, attachments) => {
    await register(CONSUMER, PHONE)
    expect(await failure(command('v4', CONSUMER, attachments))).toContain('sales_channel_offer_document_invalid')
  })

  it('an sms alone is not a durable confirmation to a consumer', async () => {
    const uploaded = { ...PHONE, offer_sent_at: '2026-12-01T10:00:00Z', offer_sent_method: 'sms', invalidity_notice_confirmed: true, withdrawal_information_confirmed: true, customer_signed_on: '2026-12-02' }
    const refused = await failure(register(CONSUMER, uploaded, 'uploaded_agreement'))
    expect(salesChannelErrorFrom({ message: refused })).toMatchObject({ key: 'offer_form_not_durable', field: 'sales_offer_sent_method' })
    expect(await failure(register(CONSUMER, { ...uploaded, offer_sent_method: 'letter' }, 'uploaded_agreement'))).toBe('accepted')
  })

  it('companies are not covered by the rule', async () => {
    await register(BUSINESS, PHONE)
    await db.exec('delete from public.legal_bundle_version_documents')
    expect(await failure(command('v3', BUSINESS))).toBe('accepted')
  })
})

describe('withdrawal information before the signature', () => {
  const REMOTE = { sales_channel: 'distance_customer_initiative' }
  it.each([
    ['the form is missing', { sql: "module_key = 'other'" }],
    ['the company changed the text', { sql: 'tenant_customized = true' }],
    ['a value is unresolved', { sql: `unresolved_variables = '{company_address}'` }],
    ['a contact detail is empty', { sql: `rendered_body = 'Till: Bolag 1, , kund@example.invalid'` }],
    ['an earlier, incomplete text is used', { sql: 'legal_template_version_id = gen_random_uuid()' }],
  ])('no link when %s', async (_name, change) => {
    await publish(change)
    await register(CONSUMER, REMOTE)
    const refused = await failure(command('v3', CONSUMER))
    expect(refused).toContain('sales_channel_withdrawal_information_incomplete')
    expect(salesChannelErrorFrom({ message: refused })).toBeInstanceOf(SalesChannelError)
  })

  it('the complete standard texts are accepted, and a sole trader has the same protection', async () => {
    await register(CONSUMER, REMOTE)
    await register(SOLE, REMOTE)
    expect(await failure(command('v3', CONSUMER))).toBe('accepted')
    expect(await failure(command('v3', SOLE))).toBe('accepted')
    await publish({ sql: 'tenant_customized = true' })
    expect(await failure(command('v3', SOLE))).toContain('withdrawal_information_incomplete')
  })

  it('another company\'s texts never count', async () => {
    await register(CONSUMER, REMOTE)
    await db.query('update public.customer_contracts set legal_bundle_version_id = $2 where id = $1', [CONTRACT[CONSUMER], BUNDLE_B])
    expect(await failure(command('v3', CONSUMER))).toContain('withdrawal_information_incomplete')
  })

  it('a link sent through the API needs them too; a direct website order and a company customer are not changed', async () => {
    await db.exec('delete from public.legal_bundle_version_documents')
    const request = (channel: string, customer: string) => db.query(`insert into public.customer_contract_signature_requests(company_id, customer_id, customer_contract_id, channel, recipient_email, token_hash, expires_at)
      values ($1,$2,$3,$4,'kund@example.invalid', gen_random_uuid()::text, now() + interval '1 day')`, [A, customer, CONTRACT[customer], channel])
    expect(await failure(request('website', CONSUMER))).toBe('accepted')
    await q(`select set_config('gridex.signature_api_contract', $1, false)`, [`${A}:${CONTRACT[CONSUMER]}`])
    for (const channel of ['website', 'partner_api']) expect(await failure(request(channel, CONSUMER))).toContain('withdrawal_information_incomplete')
    expect(await failure(request('partner_api', BUSINESS))).toBe('accepted')
    await publish()
    expect(await failure(request('partner_api', CONSUMER))).toBe('accepted')
    await q(`select set_config('gridex.signature_api_contract', '', false)`)
  })

  it('a contract made in the company\'s premises has no withdrawal right', async () => {
    await db.exec('delete from public.legal_bundle_version_documents')
    await register(CONSUMER, { sales_channel: 'company_premises' })
    expect(await failure(command('v3', CONSUMER))).toBe('accepted')
  })
})

it('only the server runs the new functions, with a locked search path', async () => {
  const rows = await q(`select p.proname, p.prosecdef, p.proconfig::text as config, has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated, has_function_privilege('service_role', p.oid, 'execute') as service
    from pg_proc p where p.proname in ('gridex_queue_customer_contract_signature_command_v4', 'gridex_contract_withdrawal_information_complete_v1', 'gridex_signature_request_offer_guard_v1')`)
  expect(rows).toHaveLength(3)
  for (const row of rows) expect(row).toMatchObject({ prosecdef: true, anon: false, authenticated: false, config: expect.stringContaining('search_path=pg_catalog') })
  await register(CONSUMER, PHONE)
  expect(await failure(command('v4', CONSUMER, [PDF], undefined, A, 'authenticated'))).toMatch(/permission denied/)
})
