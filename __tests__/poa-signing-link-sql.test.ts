// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
// Runs the actual forward migration 20261219190000 in PostgreSQL (PGlite), over
// table columns from supabase/schema.sql and the real acceptance-parties freeze
// (20261219130000) and ended-state guard (20261219110000). Proves the token,
// supersede, refusal, idempotency, tenant and audit rules of the separate
// fullmakt signing link. Not hosted RLS, storage or production qualification.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

type Row = Record<string, unknown>
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8')
const schema = read('supabase/schema.sql')
const migration = read('supabase/migrations/20261219190000_poa_signing_links.sql')
const freeze = read('supabase/migrations/20261219130000_freeze_poa_acceptance_parties.sql')
const ended = read('supabase/migrations/20261219110000_poa_ended_state_and_signed_evidence_guard.sql')

const tables = ['companies', 'customers', 'customer_sites', 'metering_points', 'customer_contracts', 'legal_bundle_versions',
  'legal_bundle_version_documents', 'powers_of_attorney', 'power_of_attorney_scopes', 'customer_authorization_documents',
  'authorization_scopes', 'audit_logs']

const id = (prefix: string, n: number) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id('a', 1), B = id('b', 1), ACTOR = id('e', 1), ACTOR_B = id('e', 2)
const CONSUMER = id('c', 1), BUSINESS = id('c', 2), SOLE = id('c', 3), CUSTOMER_B = id('c', 9)
const SITE = id('d', 1), SITE_BIZ = id('d', 2), SITE_SOLE = id('d', 3), SITE_B = id('d', 9)
const METER = id('f', 1)
const CONTRACT = id('1', 1), CONTRACT_BIZ = id('1', 2), CONTRACT_SOLE = id('1', 3), CONTRACT_UNSIGNED = id('1', 4), CONTRACT_B = id('1', 9)
const BUNDLE = id('2', 1), DOC = id('3', 1), BUNDLE_B = id('2', 9), DOC_B = id('3', 9)
const POA_TITLE = 'Fullmakt'
const POA_BODY = 'Kunden ger fullmaktshavaren rätt att byta elleverantör och hämta anläggningsuppgifter.'
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const docHash = sha(`${POA_TITLE}\n${POA_BODY}`)

let db: PGlite
let tokenCounter = 0
const newTokenHash = () => sha(`token-${++tokenCounter}`)

async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}
async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T> {
  const rows = await q<T>(sql, params)
  expect(rows).toHaveLength(1)
  return rows[0]
}
async function rpc(name: string, args: unknown[]): Promise<Row> {
  const placeholders = args.map((_, index) => `$${index + 1}`).join(', ')
  const row = await one<{ result: Row }>(`select public.${name}(${placeholders}) as result`, args)
  return row.result
}
async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('expected the database call to fail')
}

async function createLink(input: { company?: string; customer?: string; contract?: string; token?: string; email?: string | null;
  representative?: Row | null; hours?: number } = {}) {
  return rpc('gridex_create_poa_signing_link_v1', [input.company ?? A, input.customer ?? CONSUMER, input.contract ?? CONTRACT,
    ACTOR, input.token ?? newTokenHash(), input.email ?? null,
    input.representative === undefined ? null : JSON.stringify(input.representative), input.hours ?? 168])
}
const accept = (token: string, terms: unknown, ip: string | null = '203.0.113.7') =>
  rpc('gridex_accept_poa_signing_link_v1', [token, terms, ip, 'iphash', 'Vitest UA'])
const open = (token: string) => rpc('gridex_open_poa_signing_link_v1', [token])
const audits = (action: string) => q(`select * from public.audit_logs where action = $1 order by created_at, id`, [action])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create schema auth; create schema storage;
    create table storage.buckets(id text, public boolean); create table storage.objects(bucket_id text, name text);
    create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;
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
    alter table public.audit_logs alter column actor_type set not null, alter column request_id set not null,
      alter column correlation_id set not null, alter column resource_type set not null, alter column resource_id set not null;`)
  await db.exec(ended)
  await db.exec(freeze)
  await db.exec(migration)
  await db.query(`select set_config('test.role', 'service_role', false)`)

  await db.query(`insert into public.companies(id, name, legal_name, org_number, is_active, lifecycle_status)
    values ($1, 'Alpha El', 'Alpha El AB', '5599999984', true, 'active'), ($2, 'Beta El', 'Beta El AB', '5599999976', true, 'active')`, [A, B])
  await db.query(`insert into public.customers(id, company_id, customer_type, full_name, company_name, personal_number, org_number, email, customer_number)
    values ($1, $4, 'private', 'Synthetic Consumer', null, '199001011234', null, 'consumer@example.invalid', 'K-1'),
           ($2, $4, 'business', null, 'Synthetic Business AB', null, '5566778899', 'billing@business.example.invalid', 'K-2'),
           ($3, $4, 'business', 'Synthetic Owner', 'Owner Firma', null, '199002021234', 'owner@example.invalid', 'K-3'),
           ($5, $6, 'private', 'Other Tenant Customer', null, '198801011234', null, 'other@example.invalid', 'K-9')`,
  [CONSUMER, BUSINESS, SOLE, A, CUSTOMER_B, B])
  await db.query(`insert into public.customer_sites(id, company_id, customer_id, street, postal_code, city, facility_id)
    values ($1, $5, $2, 'Approved Street 1', '11122', 'Stockholm', '735999000000000017'),
           ($3, $5, $4, 'Business Road 2', '22233', 'Malmö', '735999000000000024'),
           ($6, $5, $7, 'Owner Lane 3', '33344', 'Umeå', '735999000000000031'),
           ($8, $9, $10, 'Other Street 9', '99999', 'Kiruna', '735999000000000099')`,
  [SITE, CONSUMER, SITE_BIZ, BUSINESS, A, SITE_SOLE, SOLE, SITE_B, B, CUSTOMER_B])
  await db.query(`insert into public.metering_points(id, company_id, customer_id, customer_site_id, metering_point_id)
    values ($1, $2, $3, $4, '735999000000000017')`, [METER, A, CONSUMER, SITE])
  for (const [bundle, doc, company] of [[BUNDLE, DOC, A], [BUNDLE_B, DOC_B, B]]) {
    await db.query(`insert into public.legal_bundle_versions(id, company_id, status, locked_at, rendered_snapshot, content_sha256)
      values ($1, $2, 'published', now(), '{"schema":"gridex_legal_bundle_v5"}', 'x')`, [bundle, company])
    await db.query(`insert into public.legal_bundle_version_documents(id, legal_bundle_version_id, module_key, title, rendered_body,
      content_sha256, template_version, unresolved_variables) values ($1, $2, 'power_of_attorney', $3, $4, $5, 'v1', '{}')`,
    [doc, bundle, POA_TITLE, POA_BODY, docHash])
  }
  await db.query(`insert into public.customer_contracts(id, company_id, customer_id, customer_site_id, status, signed_at, contract_name, contract_number, legal_bundle_version_id)
    values ($1, $6, $2, $3, 'signed', now() - interval '2 days', 'Rörligt elavtal', 'A-1', $7),
           ($4, $6, $5, $8, 'signed', now() - interval '2 days', 'Företagsavtal', 'A-2', $7),
           ($9, $6, $10, $11, 'active', now() - interval '2 days', 'Firmaavtal', 'A-3', $7),
           ($12, $6, $2, $3, 'pending_signature', null, 'Osignerat', 'A-4', $7),
           ($13, $14, $15, $16, 'signed', now() - interval '2 days', 'Beta avtal', 'B-1', $17)`,
  [CONTRACT, CONSUMER, SITE, CONTRACT_BIZ, BUSINESS, A, BUNDLE, SITE_BIZ, CONTRACT_SOLE, SOLE, SITE_SOLE, CONTRACT_UNSIGNED,
    CONTRACT_B, B, CUSTOMER_B, SITE_B, BUNDLE_B])
})
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.query(`select set_config('test.role', 'service_role', false)`)
  await db.exec(`delete from public.power_of_attorney_scopes; delete from public.authorization_scopes;
    delete from public.customer_authorization_documents; update public.power_of_attorney_signing_links set superseded_by_link_id = null;
    delete from public.power_of_attorney_signing_links; delete from public.powers_of_attorney; delete from public.audit_logs;
    delete from storage.objects; delete from storage.buckets;
    update public.customer_sites set street = 'Approved Street 1' where street like 'Approved%' or street like 'Moved%';`)
})

describe('creating a fullmakt signing link', () => {
  it('freezes the fullmakt text with holder, customer, facility, metering point, purpose and 12 month validity', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    const terms = link.terms as Row
    expect(link).toMatchObject({ status: 'pending', signer_kind: 'customer', recipient_email: 'consumer@example.invalid',
      customer_site_id: SITE, metering_point_id: METER, customer_contract_id: CONTRACT })
    expect(terms).toMatchObject({
      holder: { company_id: A, name: 'Alpha El AB', organization_number: '5599999984' },
      executor: null,
      customer: { customer_id: CONSUMER, name: 'Synthetic Consumer', identity: '199001011234' },
      facility: { site_id: SITE, facility_id: '735999000000000017', street: 'Approved Street 1', city: 'Stockholm' },
      metering_point: { id: METER, metering_point_id: '735999000000000017' },
      scopes: ['supplier_switch', 'facility_information_lookup'],
      validity: { months: 12, starts: 'on_acceptance' }, signing_method: 'email_link',
      legal_text: { id: DOC, title: POA_TITLE, body: POA_BODY, content_sha256: docHash },
      signer: { kind: 'customer', name: 'Synthetic Consumer', role: 'customer' },
    })
    expect(String(terms.purpose)).toMatch(/Byte av elleverantör/)
    // Only the hash of the token is stored.
    const stored = await one(`select token_hash, terms_sha256 from public.power_of_attorney_signing_links where id = $1`, [link.link_id])
    expect(stored.token_hash).toBe(token)
    expect(stored.terms_sha256).toBe(link.terms_sha256)
    expect(await audits('power_of_attorney_signing_link_created')).toEqual([
      expect.objectContaining({ company_id: A, actor_user_id: ACTOR, entity_id: link.link_id, new_status: 'pending' }),
    ])
  })

  it('is refused for another company, an unsigned contract, a bad token and a caller that is not the service role', async () => {
    expect(await failure(createLink({ company: B }))).toBe('poa_signing_link_contract_scope_invalid')
    expect(await failure(createLink({ company: A, customer: CUSTOMER_B, contract: CONTRACT_B }))).toBe('poa_signing_link_contract_scope_invalid')
    expect(await failure(createLink({ contract: CONTRACT_UNSIGNED }))).toBe('poa_signing_link_contract_not_signed')
    expect(await failure(createLink({ token: 'not-a-hash' }))).toBe('poa_signing_link_token_invalid')
    await db.query(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(createLink())).toBe('poa_signing_link_service_role_required')
    await db.query(`select set_config('test.role', 'service_role', false)`)
    expect(await q(`select id from public.power_of_attorney_signing_links`)).toEqual([])
  })

  it('is refused while the customer already has a valid fullmakt for the site', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    expect(await accept(token, link.terms_sha256)).toMatchObject({ ok: true })
    expect(await failure(createLink())).toBe('poa_signing_link_valid_poa_exists')
  })

  it('a second link supersedes the first, and the first is refused afterwards', async () => {
    const first = newTokenHash(), second = newTokenHash()
    const firstLink = await createLink({ token: first })
    const secondLink = await createLink({ token: second })
    expect(secondLink.superseded_link_id).toBe(firstLink.link_id)
    expect(await one(`select status, superseded_by_link_id from public.power_of_attorney_signing_links where id = $1`, [firstLink.link_id]))
      .toEqual({ status: 'superseded', superseded_by_link_id: secondLink.link_id })
    expect(await audits('power_of_attorney_signing_link_superseded')).toHaveLength(1)
    expect(await open(first)).toMatchObject({ ok: false, code: 'superseded' })
    expect(await accept(first, firstLink.terms_sha256)).toMatchObject({ ok: false, code: 'superseded' })
    expect(await q(`select id from public.powers_of_attorney`)).toEqual([])
    expect((await audits('power_of_attorney_signing_link_refused')).map((row) => (row.metadata as Row).reason)).toEqual(['superseded', 'superseded'])
    expect(await open(second)).toMatchObject({ ok: true, status: 'pending' })
  })
})

describe('opening and accepting the link', () => {
  it('records the first opening once', async () => {
    const token = newTokenHash()
    await createLink({ token })
    expect(await open(token)).toMatchObject({ ok: true, status: 'pending', terms: expect.objectContaining({ contract_number: 'A-1' }) })
    await open(token)
    expect(await audits('power_of_attorney_signing_link_opened')).toHaveLength(1)
    expect((await one(`select opened_at from public.power_of_attorney_signing_links`)).opened_at).not.toBeNull()
    expect(await open(sha('unknown'))).toEqual({ ok: false, code: 'not_found' })
  })

  it('creates one signed fullmakt bound to company, customer, site, metering point and contract, valid 12 months', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    const result = await accept(token, link.terms_sha256)
    expect(result).toMatchObject({ ok: true, already_accepted: false, status: 'accepted' })
    const poa = await one(`select * from public.powers_of_attorney where id = $1`, [result.power_of_attorney_id])
    expect(poa).toMatchObject({ company_id: A, customer_id: CONSUMER, customer_site_id: SITE, site_id: SITE, metering_point_id: METER,
      customer_contract_id: CONTRACT, contract_id: CONTRACT, status: 'signed', source: 'ops_poa_signing_link', method: 'email_link',
      signer_name: 'Synthetic Consumer', signer_identity_number: '199001011234', accepted_ip: '203.0.113.7',
      legal_bundle_version_document_id: DOC, signed_scope_snapshot: ['supplier_switch', 'facility_information_lookup'] })
    const validFrom = new Date(poa.valid_from as string), validTo = new Date(poa.valid_to as string)
    const expectedTo = new Date(validFrom); expectedTo.setMonth(expectedTo.getMonth() + 12); expectedTo.setDate(expectedTo.getDate() - 1)
    expect(validTo.toISOString().slice(0, 10)).toBe(expectedTo.toISOString().slice(0, 10))
    expect(poa.evidence_payload).toMatchObject({ source: 'ops_poa_signing_link', signing_link_id: link.link_id, signing_method: 'email_link',
      bankid: false, ip_address: '203.0.113.7', ip_address_source: 'signer_reported', terms_sha256: link.terms_sha256,
      verification_reference: expect.stringMatching(/^poa_verification_/),
      // The database froze the parties at acceptance; they match the shown terms.
      acceptance_parties: expect.objectContaining({ captured_by: 'database_trigger', holder: (link.terms as Row).holder }) })
    expect(poa.fullmakt_snapshot).toMatchObject({ customer: { name: 'Synthetic Consumer', identity: '199001011234' },
      legal_text: { body: POA_BODY }, signing_link_id: link.link_id })
    expect(poa.expires_at).not.toBeNull()
    expect(await q(`select scope_type from public.power_of_attorney_scopes where power_of_attorney_id = $1 order by scope_type`, [poa.id]))
      .toEqual([{ scope_type: 'facility_information_lookup' }, { scope_type: 'supplier_switch' }])
    expect(await audits('power_of_attorney_signing_link_accepted')).toEqual([
      expect.objectContaining({ entity_id: link.link_id, previous_status: 'pending', new_status: 'accepted', actor_type: 'system' }),
    ])
  })

  it('is idempotent: a double submit gives one fullmakt', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    const first = await accept(token, link.terms_sha256)
    const second = await accept(token, link.terms_sha256)
    expect(second).toMatchObject({ ok: true, already_accepted: true, power_of_attorney_id: first.power_of_attorney_id })
    expect(await q(`select id from public.powers_of_attorney`)).toHaveLength(1)
    expect(await audits('power_of_attorney_signing_link_accepted')).toHaveLength(1)
  })

  it('refuses other terms than those shown, a missing signer IP, an expired and a revoked link', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    expect(await accept(token, sha('other terms'))).toMatchObject({ ok: false, code: 'terms_mismatch' })
    expect(await accept(token, link.terms_sha256, null)).toMatchObject({ ok: false, code: 'signer_ip_required' })
    await db.query(`update public.power_of_attorney_signing_links set expires_at = now() - interval '1 minute' where id = $1`, [link.link_id])
    expect(await accept(token, link.terms_sha256)).toMatchObject({ ok: false, code: 'expired' })
    expect(await open(token)).toMatchObject({ ok: false, code: 'expired' })

    const revokedToken = newTokenHash()
    const revoked = await createLink({ token: revokedToken })
    expect(await failure(rpc('gridex_revoke_poa_signing_link_v1', [B, revoked.link_id, ACTOR_B, 'fel bolag']))).toBe('poa_signing_link_scope_invalid')
    expect(await rpc('gridex_revoke_poa_signing_link_v1', [A, revoked.link_id, ACTOR, 'Fel mottagare'])).toMatchObject({ status: 'revoked' })
    expect(await accept(revokedToken, revoked.terms_sha256)).toMatchObject({ ok: false, code: 'revoked' })
    expect(await q(`select id from public.powers_of_attorney`)).toEqual([])
    expect((await audits('power_of_attorney_signing_link_refused')).map((row) => (row.metadata as Row).reason))
      .toEqual(['terms_mismatch', 'signer_ip_required', 'expired', 'expired', 'revoked'])
    expect(await audits('power_of_attorney_signing_link_revoked')).toEqual([expect.objectContaining({ actor_user_id: ACTOR, company_id: A })])
  })

  it('refuses when the facility in the registry no longer matches what the customer was shown', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    await db.query(`update public.customer_sites set street = 'Moved Street 5' where id = $1`, [SITE])
    expect(await accept(token, link.terms_sha256)).toMatchObject({ ok: false, code: 'terms_changed' })
  })

  it('a token of company A never acts for company B', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    await accept(token, link.terms_sha256)
    const poa = await one(`select company_id from public.powers_of_attorney`)
    expect(poa.company_id).toBe(A)
    expect(await failure(rpc('gridex_record_poa_signing_link_delivery_v1', [B, link.link_id, ACTOR_B, 'sent', null, null])))
      .toBe('poa_signing_link_scope_invalid')
    expect(await q(`select id from public.powers_of_attorney where company_id = $1`, [B])).toEqual([])
  })

  it('a revoked fullmakt stays revoked and a new link can then be started', async () => {
    const token = newTokenHash()
    const link = await createLink({ token })
    const accepted = await accept(token, link.terms_sha256)
    await db.query(`update public.powers_of_attorney set status = 'revoked' where id = $1`, [accepted.power_of_attorney_id])
    expect(await failure(db.query(`update public.powers_of_attorney set status = 'signed' where id = $1`, [accepted.power_of_attorney_id])))
      .toBe('power_of_attorney_ended')
    expect(await createLink()).toMatchObject({ status: 'pending' })
  })
})

describe('business customers', () => {
  const representative = { name: 'Rita Representant', role: 'firmatecknare', email: 'Rita@Business.example.invalid', personal_number: '198505051234' }

  it('requires an authorised representative and sends the link directly to that person', async () => {
    expect(await failure(createLink({ customer: BUSINESS, contract: CONTRACT_BIZ }))).toBe('poa_signing_link_representative_required')
    expect(await failure(createLink({ customer: BUSINESS, contract: CONTRACT_BIZ, representative: { ...representative, role: 'cleaner' } })))
      .toBe('poa_signing_link_representative_required')
    expect(await failure(createLink({ customer: BUSINESS, contract: CONTRACT_BIZ, representative, email: 'billing@business.example.invalid' })))
      .toBe('poa_signing_link_recipient_must_be_representative')
    expect(await failure(createLink({ customer: BUSINESS, contract: CONTRACT_BIZ, representative: { ...representative, personal_number: '12' } })))
      .toBe('poa_signing_link_representative_identity_invalid')
    const link = await createLink({ customer: BUSINESS, contract: CONTRACT_BIZ, representative })
    expect(link).toMatchObject({ signer_kind: 'authorized_representative', recipient_email: 'rita@business.example.invalid' })
    expect((link.terms as Row).signer).toEqual(expect.objectContaining({ kind: 'authorized_representative', name: 'Rita Representant',
      role: 'firmatecknare', role_label: 'Firmatecknare', identity_masked: '19850505-****', signs_for: 'Synthetic Business AB',
      signs_for_organization_number: '5566778899' }))
    // The frozen terms never carry the full personnummer.
    expect(JSON.stringify(link.terms)).not.toContain('198505051234')
  })

  it('stores the signer identity and role in the evidence and states who signed for the company', async () => {
    const token = newTokenHash()
    const link = await createLink({ customer: BUSINESS, contract: CONTRACT_BIZ, representative, token })
    const result = await accept(token, link.terms_sha256)
    const poa = await one(`select * from public.powers_of_attorney where id = $1`, [result.power_of_attorney_id])
    expect(poa).toMatchObject({ signer_name: 'Rita Representant, firmatecknare', signer_identity_number: '198505051234', method: 'email_link',
      customer_site_id: SITE_BIZ, metering_point_id: null })
    expect(poa.evidence_payload).toMatchObject({ signer_kind: 'authorized_representative', signer_role: 'firmatecknare',
      signer_role_label: 'Firmatecknare', signer_identity_masked: '19850505-****', recipient_email: 'rita@business.example.invalid' })
    expect(poa.fullmakt_snapshot).toMatchObject({ customer: { name: 'Synthetic Business AB', identity: '5566778899' },
      signer: { name: 'Rita Representant, firmatecknare', signs_for: 'Synthetic Business AB' } })
  })

  it('treats a sole trader like a consumer: the owner signs and no representative is taken', async () => {
    expect(await failure(createLink({ customer: SOLE, contract: CONTRACT_SOLE, representative })))
      .toBe('poa_signing_link_representative_not_applicable')
    const token = newTokenHash()
    const link = await createLink({ customer: SOLE, contract: CONTRACT_SOLE, token })
    expect(link).toMatchObject({ signer_kind: 'customer', recipient_email: 'owner@example.invalid' })
    expect((link.terms as Row)).toMatchObject({ sole_trader: true, signer: { role: 'sole_trader_owner', name: 'Synthetic Owner' } })
    const result = await accept(token, link.terms_sha256)
    expect(await one(`select signer_name, signer_identity_number from public.powers_of_attorney where id = $1`, [result.power_of_attorney_id]))
      .toEqual({ signer_name: 'Synthetic Owner', signer_identity_number: '199002021234' })
  })
})

describe('archive completion and table access', () => {
  async function archived() {
    const token = newTokenHash()
    const link = await createLink({ token })
    const { power_of_attorney_id: poaId } = await accept(token, link.terms_sha256) as { power_of_attorney_id: string }
    const pdfSha = sha('pdf'), evidenceSha = sha('evidence')
    const filePath = `companies/${A}/customers/${CONSUMER}/powers-of-attorney/${poaId}/fullmakt-${pdfSha}.pdf`
    await db.query(`update public.powers_of_attorney set document_path = $2, metadata = metadata || $3::jsonb where id = $1`,
      [poaId, filePath, JSON.stringify({ document_archive: { path: filePath, storage_bucket: 'customer-documents', sha256: pdfSha, evidence_sha256: evidenceSha } })])
    await db.query(`insert into storage.buckets values ('customer-documents', false)`)
    await db.query(`insert into storage.objects values ('customer-documents', $1)`, [filePath])
    return { poaId, pdfSha, evidenceSha, filePath, link }
  }

  it('registers the authorization document and scope for the verified private PDF, once', async () => {
    const { poaId, pdfSha, evidenceSha, filePath } = await archived()
    const args = [A, CONSUMER, poaId, filePath, pdfSha, evidenceSha, 1234]
    expect(await failure(rpc('gridex_complete_poa_signing_link_archive_v1', [B, ...args.slice(1)]))).toBe('poa_signing_link_archive_scope_invalid')
    expect(await failure(rpc('gridex_complete_poa_signing_link_archive_v1', [A, CONSUMER, poaId, filePath, sha('other'), evidenceSha, 1234])))
      .toBe('poa_signing_link_archive_pdf_invalid')
    const done = await rpc('gridex_complete_poa_signing_link_archive_v1', args)
    expect(done).toMatchObject({ power_of_attorney_id: poaId, replayed: false })
    expect(await one(`select company_id, customer_id, customer_contract_id, file_path, file_checksum, status from public.customer_authorization_documents`))
      .toEqual({ company_id: A, customer_id: CONSUMER, customer_contract_id: CONTRACT, file_path: filePath, file_checksum: pdfSha, status: 'active' })
    expect(await one(`select scope_type, covers_metering_data, metadata->>'powerOfAttorneyId' as poa from public.authorization_scopes`))
      .toEqual({ scope_type: 'supplier_switch_data', covers_metering_data: true, poa: poaId })
    expect(await one(`select document_id, metadata->>'poa_signing_link_archive_pending' as pending from public.powers_of_attorney`))
      .toEqual({ document_id: done.document_id, pending: 'false' })
    expect(await rpc('gridex_complete_poa_signing_link_archive_v1', args)).toMatchObject({ document_id: done.document_id, replayed: true })
    expect(await q(`select id from public.customer_authorization_documents`)).toHaveLength(1)
    expect(await audits('power_of_attorney_signing_link_archived')).toHaveLength(1)
  })

  it('keeps the link table service-role only with RLS enabled', async () => {
    expect(await one(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'public.power_of_attorney_signing_links'::regclass`))
      .toEqual({ relrowsecurity: true, relforcerowsecurity: true })
    for (const role of ['anon', 'authenticated']) {
      expect(await one(`select has_table_privilege($1, 'public.power_of_attorney_signing_links', 'select') as allowed`, [role]))
        .toEqual({ allowed: false })
      expect(await one(`select has_function_privilege($1, 'public.gridex_accept_poa_signing_link_v1(text,text,text,text,text)', 'execute') as allowed`, [role]))
        .toEqual({ allowed: false })
    }
    expect(await one(`select has_table_privilege('service_role', 'public.power_of_attorney_signing_links', 'select') as allowed`)).toEqual({ allowed: true })
  })
})
