/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST test port backed by PGlite */
// Owner decision 2026-12-19: a fullmakt a partner uploads through the partner API
// gives the same rights as every other fullmakt. A switch covers the supplier
// switch, grid-owner data (customer and facility data, anläggnings-id) and the
// current supplier's contract; a declared facility lookup adds metering data.
//
// The real partner handlers (simple POST /customer/{id}/site/{id}/powerofattorney,
// simple POST /contract, core POST /powers-of-attorney and /contracts) write
// through a PostgREST port into PostgreSQL (PGlite) with the real triggers:
// the forward migration 20261219570000 (scope list as declared by the partner),
// the validity trigger 20261219420000, the immutability rule and the
// authorization-scope insert check 20261219520000. The partner contract
// registration runs the exact fullmakt INSERT of gridex_create_partner_contract_v1
// (20261203080000) inside a bounded fixture. Staff verification runs the real
// getSignedPowerOfAttorneyCoverage and ensureAuthorizationScopeFromPowerOfAttorney.
// Two companies. Not hosted RLS or production qualification.
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { minimalPdf } from './helpers/minimalPdf'

type Row = Record<string, any>
const A = 'a0000000-0000-4000-8000-000000000001'
const B = 'b0000000-0000-4000-8000-000000000001'
const CUSTOMER = { [A]: 'c0000000-0000-4000-8000-00000000000a', [B]: 'c0000000-0000-4000-8000-00000000000b' } as Record<string, string>
const SITE = { [A]: 'd0000000-0000-4000-8000-00000000000a', [B]: 'd0000000-0000-4000-8000-00000000000b' } as Record<string, string>
const CLIENT = { [A]: 'e0000000-0000-4000-8000-00000000000a', [B]: 'e0000000-0000-4000-8000-00000000000b' } as Record<string, string>

const h = vi.hoisted(() => ({ db: null as any, company: '', ledger: new Map<string, Row>(), uploads: 0 }))

/** Each value as a SQL parameter: objects and arrays as jsonb text. */
const param = (value: unknown) => value !== null && typeof value === 'object' ? JSON.stringify(value) : value

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: CLIENT[h.company], company_id: h.company,
    metadata: { partner_default_offer_reference: 'offer-synthetic' } } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/integrations/publicWebhookTransport', () => ({ assertPublicWebhookTarget: vi.fn() }))
vi.mock('@/lib/supabase/service', () => {
  const PGLITE_TABLES = new Set(['powers_of_attorney', 'authorization_scopes'])
  function from(table: string) {
    const filters: Array<[string, string, unknown]> = []
    let op: 'select' | 'insert' | 'update' = 'select'
    let values: Row | null = null
    let limit: number | null = null
    const order: string[] = []
    const where = (params: unknown[]) => filters.map(([kind, key, value]) => {
      if (kind === 'is') return `t.${key} is null`
      params.push(kind === 'in' ? (value as unknown[]).map(String) : value)
      return kind === 'in' ? `t.${key}::text = any($${params.length}::text[])` : `t.${key}::text = $${params.length}::text`
    })
    async function run(): Promise<{ data: any; error: any }> {
      if (!PGLITE_TABLES.has(table)) return local()
      const params: unknown[] = []
      try {
        if (op === 'insert') {
          const names = Object.keys(values!)
          const sql = `insert into public.${table} as t (${names.join(', ')}) values (${names.map((name) => {
            params.push(param(values![name])); return `$${params.length}`
          }).join(', ')}) returning to_jsonb(t) as row`
          return { data: (await h.db.query(sql, params)).rows.map((r: Row) => r.row), error: null }
        }
        if (op === 'update') {
          const sets = Object.keys(values!).map((name) => { params.push(param(values![name])); return `${name} = $${params.length}` })
          const sql = `update public.${table} as t set ${sets.join(', ')} where ${where(params).join(' and ') || 'true'} returning to_jsonb(t) as row`
          return { data: (await h.db.query(sql, params)).rows.map((r: Row) => r.row), error: null }
        }
        const conditions = where(params)
        const sql = `select to_jsonb(t) as row from public.${table} t ${conditions.length ? `where ${conditions.join(' and ')}` : ''}
          ${order.length ? `order by ${order.join(', ')}` : ''} ${limit ? `limit ${limit}` : ''}`
        return { data: (await h.db.query(sql, params)).rows.map((r: Row) => r.row), error: null }
      } catch (error) {
        return { data: null, error: { code: (error as any).code ?? 'P0001', message: (error as Error).message } }
      }
    }
    async function local(): Promise<{ data: any; error: any }> {
      const eq = (key: string) => filters.find(([kind, name]) => kind === 'eq' && name === key)?.[2]
      // Only the calling company owns its customer and site.
      if (table === 'customers') {
        const company = eq('company_id')
        if (!company || !CUSTOMER[company as string] || (eq('customer_reference') && eq('customer_reference') !== `customer_${company}`)) return { data: null, error: null }
        return { data: { id: CUSTOMER[company as string], company_id: company, customer_reference: `customer_${company}`, customer_type: 'private',
          first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234', customer_number: 'K-1' }, error: null }
      }
      if (table === 'customer_sites') {
        const company = eq('company_id')
        if (!company || !SITE[company as string] || eq('facility_reference') !== `site_${company}`) return { data: null, error: null }
        return { data: { id: SITE[company as string], company_id: company, customer_id: CUSTOMER[company as string], facility_reference: `site_${company}` }, error: null }
      }
      if (table === 'customer_portal_write_idempotency') {
        const key = `${eq('company_id') ?? values?.company_id}:${eq('idempotency_key') ?? values?.idempotency_key}`
        if (op === 'insert') {
          if (h.ledger.has(key)) return { data: null, error: { code: '23505' } }
          h.ledger.set(key, { ...values, id: `ledger_${h.ledger.size + 1}` })
          return { data: h.ledger.get(key), error: null }
        }
        const ledger = [...h.ledger.values()].find((row) => filters.every(([kind, name, value]) => kind !== 'eq' || row[name] === value))
        if (op === 'update' && ledger) Object.assign(ledger, values)
        return { data: ledger ?? null, error: null }
      }
      throw new Error(`Unexpected table: ${table}`)
    }
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push(['eq', key, value]); return q },
      in: (key: string, value: unknown[]) => { filters.push(['in', key, value]); return q },
      is: (key: string, value: unknown) => { filters.push(['is', key, value]); return q },
      order: (key: string, options?: { ascending?: boolean }) => { order.push(`t.${key} ${options?.ascending === false ? 'desc' : 'asc'}`); return q },
      limit: (value: number) => { limit = value; return q },
      insert: (value: Row) => { op = 'insert'; values = value; return q },
      update: (value: Row) => { op = 'update'; values = value; return q },
      async maybeSingle() {
        const result = await run()
        return Array.isArray(result.data) ? { data: result.data[0] ?? null, error: result.error } : result
      },
      single: () => q.maybeSingle(),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => run().then(resolve, reject),
    }
    return q
  }
  async function rpc(name: string, args: Row) {
    if (name === 'gridex_resolve_partner_api_offer_v1') return { data: { energy_direction: 'consumption' }, error: null }
    if (!['gridex_create_partner_contract_v1', 'gridex_create_partner_contract_with_poa_validity_v1', 'gridex_create_partner_contract_with_poa_scope_v1'].includes(name)) {
      throw new Error(`Unexpected rpc: ${name}`)
    }
    const withValidity = name !== 'gridex_create_partner_contract_v1'
    try {
      await h.db.exec(`select set_config('test.role', 'service_role', false)`)
      const rows = (await h.db.query(`select public.${name}($1, $2, $3${withValidity ? ', $4' : ''}) as result`,
        [args.p_company_id, args.p_api_client_id, JSON.stringify(args.p_payload), ...(withValidity ? [args.p_poa_validity == null ? null : JSON.stringify(args.p_poa_validity)] : [])])).rows
      return { data: rows[0].result, error: null }
    } catch (error) {
      return { data: null, error: { code: (error as any).code ?? 'P0001', message: (error as Error).message } }
    }
  }
  return { supabaseService: { from, rpc, storage: { from: () => ({
    upload: async () => { h.uploads += 1; return { error: null } },
    remove: async () => ({ error: null }),
    download: async () => ({ data: null, error: { status: 404 } }),
  }) } } }
})

const { handleSimplePartnerApi } = await import('@/lib/partner-api/simple')
const { handlePartnerApi } = await import('@/lib/partner-api/core')
const { getSignedPowerOfAttorneyCoverage, ensureAuthorizationScopeFromPowerOfAttorney } = await import('@/lib/operations/powerOfAttorneyWorkflow')
const { partnerPoaPurposes, PARTNER_DECLARED_SCOPE_NOTE, isPartnerDeclaredPoaScope } = await import('@/lib/partner-api/poaScope')
const { POA_PURPOSE_LABELS, poaCoverageFromScopes, poaPurposeLabels, storedPoaScopes } = await import('@/lib/customers/poaPurposes')
const { partnerOpenApi } = await import('@/lib/partner-api/openApi')

const read = (file: string) => fs.readFileSync(file, 'utf8')
const schema = read('supabase/schema.sql')
const MIGRATION = read('supabase/migrations/20261219570000_partner_poa_scope_snapshot.sql')
const MOVE_OUT_MIGRATION = read('supabase/migrations/20261219590000_move_out_poa_information_rights.sql')
const PARTNER_CONTRACT = read('supabase/migrations/20261203080000_partner_contract_auto_renew_term.sql')
const sliceBetween = (text: string, start: string, end: string) => {
  const from = text.indexOf(start)
  expect(from, start).toBeGreaterThan(-1)
  return text.slice(from, text.indexOf(end, from) + end.length)
}
const SWITCH = ['supplier_switch']
const LOOKUP = ['supplier_switch', 'facility_information_lookup']
const flagsOf = (coverage: { coversGridOwnerData: boolean; coversCurrentSupplierContract: boolean; coversMeteringData: boolean }) =>
  ({ grid: coverage.coversGridOwnerData, contract: coverage.coversCurrentSupplierContract, metering: coverage.coversMeteringData })
const FULL = { grid: true, contract: true, metering: false }
const FULL_WITH_METERING = { grid: true, contract: true, metering: true }

let db: PGlite
const q = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows
async function failure(promise: Promise<unknown>): Promise<string> {
  try { await promise } catch (error) { return (error as Error).message }
  throw new Error('expected the database call to fail')
}

beforeAll(async () => {
  db = new PGlite()
  h.db = db
  await db.exec(`create schema auth; create role anon; create role authenticated; create role service_role;
    create function auth.role() returns text language sql as $$select current_setting('test.role', true)$$;`)
  const columns = (table: string) => schema.match(new RegExp(`CREATE TABLE public\\.${table} \\([\\s\\S]*?\\n\\);`))![0]
    .split('\n').slice(1, -1).filter((line) => /^    [a-z_][a-z0-9_]* /.test(line)).map((line) => {
      let column = line.trim().replace(/,$/, '').replace(/ NOT NULL/g, '')
      if (column.includes(' GENERATED ALWAYS AS')) column = column.slice(0, column.indexOf(' GENERATED ALWAYS AS'))
      if (/DEFAULT public\./.test(column)) column = column.slice(0, column.indexOf(' DEFAULT'))
      if (column.startsWith('id uuid')) column = 'id uuid primary key default gen_random_uuid()'
      return column
    })
  await db.exec(`create table public.powers_of_attorney (${columns('powers_of_attorney').join(', ')});
    alter table public.powers_of_attorney alter column power_of_attorney_reference set default 'poa_' || replace(gen_random_uuid()::text, '-', '');
    create table public.authorization_scopes (${columns('authorization_scopes').join(', ')});`)
  // Immutable scope list (schema) and the authorization-scope rules (20260720110000 update rule, 20261219520000 insert check).
  await db.exec(sliceBetween(schema, 'CREATE FUNCTION public.gridex_protect_signed_poa_scope()', '\n$$;'))
  await db.exec(`create trigger powers_of_attorney_signed_scope_immutable_tg before update of signed_scope_snapshot, legal_snapshot_id
    on public.powers_of_attorney for each row execute function public.gridex_protect_signed_poa_scope()`)
  await db.exec(sliceBetween(schema, 'CREATE FUNCTION public.gridex_protect_authorization_scope_coverage()', '\n$$;'))
  await db.exec(`create trigger authorization_scopes_no_widen_tg before update of covers_grid_owner_data, covers_current_supplier_contract,
    covers_metering_data, signed_scope_snapshot on public.authorization_scopes for each row execute function public.gridex_protect_authorization_scope_coverage()`)
  await db.exec(read('supabase/migrations/20261219520000_authorization_scope_insert_matches_signed_scopes.sql'))
  // The validity trigger and contract wrapper of 20261219420000 with their real validity functions.
  const choice = read('supabase/migrations/20261219260000_poa_validity_choice.sql')
  await db.exec(sliceBetween(schema, 'CREATE FUNCTION public.gridex_poa_validity_end_v1(', '\n$$;'))
  await db.exec(sliceBetween(choice, 'create function public.gridex_poa_validity_choice_v1(', 'end $$;'))
  await db.exec(sliceBetween(choice, 'create function public.gridex_poa_validity_resolve_v1(', 'end $$;'))
  // The real partner contract function (its body is what 20261219570000 pins).
  await db.exec(sliceBetween(PARTNER_CONTRACT, 'CREATE OR REPLACE FUNCTION public.gridex_create_partner_contract_v1(', '\n$$;'))
  await db.exec(read('supabase/migrations/20261219420000_poa_api_validity_choice.sql'))
  await db.exec(MIGRATION)
  // Owner decision 2026-12-19: a move-out fullmakt gives the same information rights (20261219590000).
  await db.exec(MOVE_OUT_MIGRATION)
  // Bounded fixture: the registration's own fullmakt INSERT, verbatim, with fixed customer/site/contract.
  const poaInsert = sliceBetween(PARTNER_CONTRACT, '    insert into public.powers_of_attorney(', 'into v_poa_id, v_poa_reference;')
  await db.exec(`create or replace function public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb)
    returns jsonb language plpgsql as $fixture$
    declare
      v_poa jsonb := coalesce(p_payload->'power_of_attorney', '{}'::jsonb);
      v_customer_id uuid := case p_company_id when '${A}' then '${CUSTOMER[A]}'::uuid else '${CUSTOMER[B]}'::uuid end;
      v_site_id uuid := case p_company_id when '${A}' then '${SITE[A]}'::uuid else '${SITE[B]}'::uuid end;
      v_contract_id uuid := gen_random_uuid();
      v_customer_number text := 'K-1';
      v_external_customer_id text := null;
      v_now timestamptz := now();
      v_poa_id uuid;
      v_poa_reference text;
    begin
      if jsonb_typeof(p_payload->'power_of_attorney') = 'object' and coalesce((v_poa->>'accepted')::boolean, false) then
${poaInsert}
      end if;
      return jsonb_strip_nulls(jsonb_build_object('contract_reference', 'contract_' || replace(v_contract_id::text, '-', ''),
        'customer', jsonb_build_object('customer_reference', 'customer_' || p_company_id), 'site', jsonb_build_object('site_reference', 'site_' || p_company_id),
        'power_of_attorney', case when v_poa_reference is null then null else jsonb_build_object('power_of_attorney_reference', v_poa_reference) end));
    end $fixture$`)
})
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  h.ledger.clear(); h.uploads = 0
  await db.exec(`select set_config('test.role', 'service_role', false); delete from public.authorization_scopes; delete from public.powers_of_attorney;`)
})

const pdf = () => minimalPdf().toString('base64')
let keyCounter = 0
const nextKey = () => `synthetic-partner-poa-${String(++keyCounter).padStart(4, '0')}`
function post(company: string, path: string[], body: Row, handler: 'simple' | 'core') {
  h.company = company
  const request = new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': nextKey() }, body: JSON.stringify(body) })
  return handler === 'simple' ? handleSimplePartnerApi(request, 'POST', path) : handlePartnerApi(request, 'POST', path)
}
const simplePoa = (company: string, extra: Row = {}) => post(company, ['customer', `customer_${company}`, 'site', `site_${company}`, 'powerofattorney'],
  { poa_type: 'WEB', transaction_type: 'SWITCH', file_base64: pdf(), file_extension: 'pdf', ...extra }, 'simple')
const corePoa = (company: string, extra: Row = {}) => post(company, ['powers-of-attorney'], { customer_reference: `customer_${company}`,
  site_reference: `site_${company}`, accepted: true, signer_name: 'Synthetic Person', evidence_reference: 'partner-evidence-1',
  poa_type: 'web', transaction_type: 'SWITCH', file_base64: pdf(), file_extension: 'pdf', ...extra }, 'core')
const simpleContract = (company: string, poa: Row = {}) => post(company, ['contract'], {
  customer: { customer_type: 'PRIVATE', soc_id: '199001011234', first_name: 'Synthetic', last_name: 'Person', email: 'synthetic@example.invalid' },
  site: { address: 'Synthetic address 1', zip_code: '12345', city: 'Synthetic city' },
  power_of_attorney: { poa_type: 'WEB', transaction_type: 'SWITCH', file_base64: pdf(), file_extension: 'pdf', ...poa } }, 'simple')
const coreContract = (company: string, poa: Row = {}) => post(company, ['contracts'], {
  offer_reference: 'offer-synthetic', external_customer_id: `ext_${company}`, customer: { type: 'private', first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234', email: 'synthetic@example.invalid' },
  site: { electricity_type: 'consumption', address: { street: 'Synthetic address 1', postal_code: '12345', city: 'Synthetic city' } },
  power_of_attorney: { accepted: true, signer_name: 'Synthetic Person', evidence_reference: 'partner-evidence-2', poa_type: 'web',
    transaction_type: 'SWITCH', file_base64: pdf(), file_extension: 'pdf', ...poa } }, 'core')

const storedPoas = (company: string) => q(`select id, company_id, customer_id, scope, signed_scope_snapshot, scope_summary, evidence_payload, fullmakt_snapshot,
  document_hash from public.powers_of_attorney where company_id = $1 order by created_at, id`, [company])

/** What staff verification does with a signed fullmakt: derive coverage, create the authorization scope (520000 applies). */
async function staffVerify(company: string, poa: Row) {
  const signed = await getSignedPowerOfAttorneyCoverage({ companyId: company, customerId: poa.customer_id, powerOfAttorneyId: poa.id })
  if (!signed) return null
  const scopeId = await ensureAuthorizationScopeFromPowerOfAttorney({ companyId: company, customerId: poa.customer_id, powerOfAttorneyId: poa.id,
    authorizationDocumentId: null, coverage: signed.coverage, signedScopes: signed.signedScopes, evidenceNote: 'Partnerfullmakt verifierad.' })
  const scope = (await q(`select company_id, covers_grid_owner_data as grid, covers_current_supplier_contract as contract, covers_metering_data as metering,
    signed_scope_snapshot from public.authorization_scopes where id = $1`, [scopeId]))[0]
  return { coverage: flagsOf(signed.coverage), scope }
}

describe('partner fullmakt gives the same rights as every other fullmakt', () => {
  it.each([
    ['simple upload', simplePoa], ['core upload', corePoa],
  ] as const)('%s: a switch covers the switch, grid-owner data and the current contract, in both companies', async (_name, create) => {
    for (const company of [A, B]) {
      const response = (await create(company))!
      expect(response.status).toBe(201)
      const body = await response.json()
      const purposes = body.purposes ?? body.data.purposes
      expect(purposes).toEqual(partnerPoaPurposes(SWITCH))
      expect(purposes.map((purpose: Row) => purpose.code)).toEqual(['supplier_switch', 'grid_owner_data', 'current_supplier_contract'])
      expect(purposes.map((purpose: Row) => purpose.text)).toEqual([POA_PURPOSE_LABELS.supplier_switch, POA_PURPOSE_LABELS.grid_owner_data,
        POA_PURPOSE_LABELS.current_supplier_contract])
      const [poa] = await storedPoas(company)
      expect(poa).toMatchObject({ company_id: company, customer_id: CUSTOMER[company], scope: 'supplier_switch', signed_scope_snapshot: SWITCH,
        scope_summary: { scopes: SWITCH, source: 'partner_uploaded_document', scope_basis: 'partner_declared', declared_by: 'partner_api' },
        fullmakt_snapshot: {} })
      // Honest evidence: the partner's declaration for its own uploaded document, not Gridex's signed text.
      expect(poa.evidence_payload.scope_declaration).toEqual({ schema: 'gridex_partner_poa_scope_declaration_v1', declared_by: 'partner_api',
        source: 'partner_uploaded_document', gridex_signed_text: false, document_sha256: poa.document_hash, facility_information_lookup: false, scopes: SWITCH })
      expect(await staffVerify(company, poa)).toEqual({ coverage: FULL, scope: { company_id: company, ...FULL, signed_scope_snapshot: SWITCH } })
    }
  })

  it.each([
    ['simple upload', simplePoa], ['core upload', corePoa],
  ] as const)('%s: a declared facility lookup adds metering data', async (_name, create) => {
    for (const company of [A, B]) {
      const response = (await create(company, { facility_information_lookup: true }))!
      expect(response.status).toBe(201)
      const body = await response.json()
      expect((body.purposes ?? body.data.purposes).map((purpose: Row) => purpose.code))
        .toEqual(['supplier_switch', 'grid_owner_data', 'current_supplier_contract', 'metering_data'])
      const [poa] = await storedPoas(company)
      expect(poa.signed_scope_snapshot).toEqual(LOOKUP)
      expect(poa.evidence_payload.scope_declaration).toMatchObject({ facility_information_lookup: true, scopes: LOOKUP })
      expect(poaPurposeLabels(storedPoaScopes(poa))).toContain(POA_PURPOSE_LABELS.metering_data)
      expect(await staffVerify(company, poa)).toEqual({ coverage: FULL_WITH_METERING, scope: { company_id: company, ...FULL_WITH_METERING, signed_scope_snapshot: [...LOOKUP].sort() } })
    }
  })

  it.each([
    ['simple contract', simpleContract], ['core contract', coreContract],
  ] as const)('%s: the registration fullmakt gets the same list, with and without facility lookup', async (_name, create) => {
    for (const [company, lookup] of [[A, false], [B, true]] as const) {
      const response = (await create(company, lookup ? { facility_information_lookup: true } : {}))!
      const body = await response.json()
      if (response.status !== 201) throw new Error(JSON.stringify(body))
      const created = body.power_of_attorney ?? body.data.power_of_attorney
      expect(created.purposes).toEqual(partnerPoaPurposes(lookup ? LOOKUP : SWITCH))
      const [poa] = await storedPoas(company)
      expect(poa).toMatchObject({ scope: 'supplier_switch', signed_scope_snapshot: lookup ? LOOKUP : SWITCH,
        scope_summary: { scope_basis: 'partner_declared' } })
      expect(await staffVerify(company, poa)).toMatchObject({ coverage: lookup ? FULL_WITH_METERING : FULL })
    }
    // The transaction-local declaration does not leak into a later fullmakt.
    expect((await q(`select current_setting('gridex.partner_poa_facility_lookup', true) as value`))[0].value || null).toBeNull()
  })

  it('refuses a facility lookup that is not a boolean and an unknown core transaction type before any upload', async () => {
    for (const create of [simplePoa, corePoa]) {
      const response = (await create(A, { facility_information_lookup: 'yes' }))!
      expect(response.status).toBe(422)
      expect((await response.json()).error.code).toBe('poa_facility_lookup_invalid')
    }
    const unknown = (await corePoa(A, { transaction_type: 'MOVE_IN' }))!
    expect(unknown.status).toBe(422)
    expect((await unknown.json()).error.code).toBe('transaction_type_invalid')
    expect(h.uploads).toBe(0)
    expect(await storedPoas(A)).toEqual([])
  })
})

describe('the database keeps the partner list honest (20261219570000)', () => {
  const insertPartner = (company: string, extra: Row) => {
    const columns: Row = { company_id: company, customer_id: CUSTOMER[company], source: 'partner_api', status: 'signed', scope: 'supplier_switch',
      accepted_at: new Date().toISOString(), signed_at: new Date().toISOString(), evidence_payload: { transaction_type: 'SWITCH' }, ...extra }
    const names = Object.keys(columns)
    return q(`insert into public.powers_of_attorney (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})
      returning signed_scope_snapshot, scope_summary`, names.map((name) => param(columns[name])))
  }

  it('refuses a partner row that claims more or other rights than the decision gives, in either company', async () => {
    for (const company of [A, B]) {
      for (const snapshot of [['supplier_switch', 'metering_data'], ['supplier_switch', 'grid_owner_data', 'current_supplier_contract', 'metering_data'], ['facility_information_lookup']]) {
        expect(await failure(insertPartner(company, { signed_scope_snapshot: snapshot }))).toBe('partner_poa_scope_snapshot_mismatch')
      }
      // A list with facility lookup but no declaration of it.
      expect(await failure(insertPartner(company, { signed_scope_snapshot: LOOKUP }))).toBe('partner_poa_scope_snapshot_mismatch')
      expect(await failure(insertPartner(company, { scope: 'move_out', signed_scope_snapshot: SWITCH, evidence_payload: { transaction_type: 'MOVE_OUT' } })))
        .toBe('partner_poa_scope_snapshot_mismatch')
      expect(await failure(insertPartner(company, { evidence_payload: { transaction_type: 'MOVE_OUT' } }))).toBe('partner_poa_move_out_scope_mismatch')
      expect(await failure(insertPartner(company, { scope: 'move_out', evidence_payload: { transaction_type: 'SWITCH' } }))).toBe('partner_poa_switch_scope_mismatch')
      expect(await failure(insertPartner(company, { scope: 'move_out', signed_scope_snapshot: ['move_out', 'metering_data'], evidence_payload: { transaction_type: 'MOVE_OUT' } })))
        .toBe('partner_poa_scope_snapshot_mismatch')
      // Any other scope still gets no list, and no facility lookup.
      expect(await failure(insertPartner(company, { scope: 'move_in', evidence_payload: { transaction_type: 'MOVE_IN', scope_declaration: { facility_information_lookup: true } } })))
        .toBe('partner_poa_facility_lookup_requires_switch')
      expect(await failure(insertPartner(company, { evidence_payload: { transaction_type: 'SWITCH', scope_declaration: { facility_information_lookup: 'true' } } })))
        .toBe('partner_poa_scope_declaration_invalid')
    }
    expect(await q('select count(*)::int as n from public.powers_of_attorney')).toEqual([{ n: 0 }])
  })

  it('freezes the list: it cannot be changed afterwards, also not by the other company', async () => {
    await insertPartner(A, {})
    for (const company of [A, B]) {
      expect(await failure(q(`update public.powers_of_attorney set signed_scope_snapshot = $2::jsonb where company_id = $1 or company_id <> $1`,
        [company, JSON.stringify(LOOKUP)]))).toContain('immutable')
    }
    expect((await storedPoas(A))[0].signed_scope_snapshot).toEqual(SWITCH)
  })

  it('leaves fullmakter of other sources alone', async () => {
    expect(await insertPartner(A, { source: 'admin_upload', signed_scope_snapshot: ['metering_data'] }))
      .toEqual([{ signed_scope_snapshot: ['metering_data'], scope_summary: {} }])
  })

  it('stops when the partner contract function it pins has changed, and is idempotent', async () => {
    const fixture = (await q(`select pg_get_functiondef('public.gridex_create_partner_contract_v1(uuid,uuid,jsonb)'::regprocedure) as def`))[0].def
    await db.exec(sliceBetween(PARTNER_CONTRACT, 'CREATE OR REPLACE FUNCTION public.gridex_create_partner_contract_v1(', '\n$$;'))
    await db.exec(MIGRATION)
    await db.exec(`create or replace function public.gridex_create_partner_contract_v1(p_company_id uuid, p_api_client_id uuid, p_payload jsonb)
      returns jsonb language plpgsql as $$begin return '{}'::jsonb; end$$`)
    expect(await failure(db.exec(MIGRATION))).toBe('partner_contract_poa_insert_preimage_changed')
    await db.exec('rollback')
    await db.exec(fixture)
    // The re-run of 20261219570000 put its own trigger body back; the move-out migration accepts it and replaces it again.
    await db.exec(MOVE_OUT_MIGRATION)
  })

  it('the contract wrapper is service-role only and not executable by anon or authenticated', async () => {
    await db.exec(`select set_config('test.role', 'authenticated', false)`)
    expect(await failure(q(`select public.gridex_create_partner_contract_with_poa_scope_v1($1, $2, '{}'::jsonb, null)`, [A, CLIENT[A]])))
      .toBe('partner_api_service_role_required')
    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['gridex_create_partner_contract_with_poa_scope_v1(uuid,uuid,jsonb,jsonb)', 'gridex_partner_poa_scope_snapshot_v1()']) {
        expect((await q(`select has_function_privilege($1, $2, 'execute') as allowed`, [role, `public.${fn}`]))).toEqual([{ allowed: false }])
      }
    }
  })
})

// Owner decision 2026-12-19 (20261219590000): a move-out fullmakt gives the same
// information rights as a switch: grid-owner data (incl. anläggnings-id) and the
// current supplier's contract (incl. binding, notice end and when the customer can
// move); a stated facility lookup adds metering data. It never gives switch rights.
describe('a move-out fullmakt gives information rights, never switch rights (20261219590000)', () => {
  const MOVE = ['move_out']
  const MOVE_LOOKUP = ['move_out', 'facility_information_lookup']
  const MOVE_CODES = ['move_out', 'grid_owner_data', 'current_supplier_contract']

  it.each([
    ['simple upload', simplePoa], ['core upload', corePoa],
  ] as const)('%s: a move-out gets grid-owner data and the current contract, with facility lookup also metering data, in both companies', async (_name, create) => {
    for (const [company, lookup] of [[A, false], [B, true], [A, true], [B, false]] as const) {
      await db.exec('delete from public.authorization_scopes; delete from public.powers_of_attorney;')
      const response = (await create(company, { transaction_type: 'MOVE_OUT', ...(lookup ? { facility_information_lookup: true } : {}) }))!
      const body = await response.json()
      if (response.status !== 201) throw new Error(JSON.stringify(body))
      const purposes = body.purposes ?? body.data.purposes
      expect(purposes).toEqual(partnerPoaPurposes(lookup ? MOVE_LOOKUP : MOVE))
      expect(purposes.map((purpose: Row) => purpose.code)).toEqual(lookup ? [...MOVE_CODES, 'metering_data'] : MOVE_CODES)
      expect(purposes.map((purpose: Row) => purpose.code)).not.toContain('supplier_switch')
      const [poa] = await storedPoas(company)
      expect(poa).toMatchObject({ company_id: company, scope: 'move_out', signed_scope_snapshot: lookup ? MOVE_LOOKUP : MOVE,
        scope_summary: { scopes: lookup ? MOVE_LOOKUP : MOVE, scope_basis: 'partner_declared', declared_by: 'partner_api' } })
      expect(poa.evidence_payload).toMatchObject({ transaction_type: 'MOVE_OUT', scope_declaration: { facility_information_lookup: lookup,
        gridex_signed_text: false, document_sha256: poa.document_hash, scopes: lookup ? MOVE_LOOKUP : MOVE } })
      expect(await staffVerify(company, poa)).toEqual({ coverage: lookup ? FULL_WITH_METERING : FULL,
        scope: { company_id: company, ...(lookup ? FULL_WITH_METERING : FULL), signed_scope_snapshot: [...(lookup ? MOVE_LOOKUP : MOVE)].sort() } })
      // The other company has nothing and cannot verify it.
      const other = company === A ? B : A
      expect(await storedPoas(other)).toEqual([])
      expect(await getSignedPowerOfAttorneyCoverage({ companyId: other, customerId: poa.customer_id, powerOfAttorneyId: poa.id })).toBeNull()
    }
  })

  it.each([
    ['simple contract', simpleContract], ['core contract', coreContract],
  ] as const)('%s: the registration fullmakt for a move-out gets the move-out list and its rights', async (_name, create) => {
    for (const [company, lookup] of [[A, true], [B, false]] as const) {
      const response = (await create(company, { transaction_type: 'MOVE_OUT', ...(lookup ? { facility_information_lookup: true } : {}) }))!
      const body = await response.json()
      if (response.status !== 201) throw new Error(JSON.stringify(body))
      expect((body.power_of_attorney ?? body.data.power_of_attorney).purposes).toEqual(partnerPoaPurposes(lookup ? MOVE_LOOKUP : MOVE))
      const [poa] = await storedPoas(company)
      expect(poa).toMatchObject({ scope: 'move_out', signed_scope_snapshot: lookup ? MOVE_LOOKUP : MOVE })
      expect(await staffVerify(company, poa)).toMatchObject({ coverage: lookup ? FULL_WITH_METERING : FULL })
    }
    expect((await q(`select current_setting('gridex.partner_poa_facility_lookup', true) as value`))[0].value || null).toBeNull()
  })

  it.each(['partner_api', 'website', 'admin_manual', 'manual_pdf_upload', 'customer_portal_sync', 'ops_online_signature', 'poa_signing_link'])(
    'source %s: a move-out list gives grid-owner data and the current contract, facility lookup adds metering data', async (source) => {
      for (const [company, list] of [[A, MOVE], [B, MOVE_LOOKUP]] as const) {
        const columns: Row = { company_id: company, customer_id: CUSTOMER[company], source, status: 'signed', scope: 'move_out',
          accepted_at: new Date().toISOString(), signed_at: new Date().toISOString(), signed_scope_snapshot: list,
          evidence_payload: { transaction_type: 'MOVE_OUT', ...(source === 'partner_api' && list.length > 1 ? { scope_declaration: { facility_information_lookup: true } } : {}) } }
        const names = Object.keys(columns)
        const [poa] = await q(`insert into public.powers_of_attorney (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})
          returning id, customer_id, scope, signed_scope_snapshot`, names.map((name) => param(columns[name])))
        expect(poa.signed_scope_snapshot).toEqual(list)
        const verified = await staffVerify(company, poa)
        expect(verified?.coverage).toEqual(list.length > 1 ? FULL_WITH_METERING : FULL)
        expect(verified?.scope).toMatchObject({ company_id: company, ...(list.length > 1 ? FULL_WITH_METERING : FULL) })
      }
      expect(await q('select company_id, count(*)::int as n from public.authorization_scopes group by company_id order by company_id'))
        .toEqual([{ company_id: A, n: 1 }, { company_id: B, n: 1 }])
    })

  it('the Z03 gate never accepts a move-out fullmakt, in either company; the switch fullmakt still passes', async () => {
    await db.exec(`create table if not exists public.customer_contracts (id uuid primary key, company_id uuid, customer_id uuid, site_id uuid,
        customer_site_id uuid, metering_point_id uuid);
      create table if not exists public.metering_points (id uuid primary key, company_id uuid, customer_id uuid, site_id uuid, customer_site_id uuid);
      delete from public.customer_contracts;`)
    await db.exec(sliceBetween(schema, 'CREATE FUNCTION public.gridex_supplier_switch_power_of_attorney_v1(', '\n$$;'))
    for (const company of [A, B]) {
      const contract = company === A ? 'f0000000-0000-4000-8000-00000000000a' : 'f0000000-0000-4000-8000-00000000000b'
      await q(`insert into public.customer_contracts values ($1, $2, $3, $4, $4, null)`, [contract, company, CUSTOMER[company], SITE[company]])
      const insert = (scope: string, transaction: string, list: string[]) => q(`insert into public.powers_of_attorney (company_id, customer_id, site_id,
          customer_site_id, contract_id, customer_contract_id, source, status, scope, accepted_at, signed_at, signed_scope_snapshot, evidence_payload)
        values ($1, $2, $3, $3, $4, $4, 'partner_api', 'signed', $5, now() - interval '1 minute', now() - interval '1 minute', $6::jsonb, $7::jsonb)
        returning id`, [company, CUSTOMER[company], SITE[company], contract, scope, JSON.stringify(list), JSON.stringify({ transaction_type: transaction,
          scope_declaration: { facility_information_lookup: list.includes('facility_information_lookup') } })])
      const gate = async () => (await q(`select public.gridex_supplier_switch_power_of_attorney_v1($1, $2) as id`, [company, contract]))[0].id
      await insert('move_out', 'MOVE_OUT', MOVE_LOOKUP)
      expect(await gate()).toBeNull()
      const [switchPoa] = await insert('supplier_switch', 'SWITCH', SWITCH)
      expect(await gate()).toBe(switchPoa.id)
      // A newer move-out does not stand in for the switch either: the gate only reads switch rows.
      await insert('move_out', 'MOVE_OUT', MOVE)
      expect(await gate()).toBe(switchPoa.id)
      // The other company's contract is not reachable with this company.
      expect((await q(`select public.gridex_supplier_switch_power_of_attorney_v1($1, $2) as id`, [company === A ? B : A, contract]))[0].id).toBeNull()
    }
  })
})

describe('the coverage rule is the same in TypeScript, the insert check and the update rule (20261219520000, 20261219590000)', () => {
  const LISTS = [['supplier_switch'], ['move_out'], ['move_out', 'facility_information_lookup'], ['supplier_switch', 'facility_information_lookup'],
    ['facility_information_lookup'], ['grid_owner_data'], ['current_supplier_contract'], ['metering_data'], ['move_out', 'metering_data'],
    ['supplier_switch', 'move_out'], ['other_scope']]
  const flips = (flags: { grid: boolean; contract: boolean; metering: boolean }) => (['grid', 'contract', 'metering'] as const)
    .map((key) => ({ ...flags, [key]: !flags[key] }))
  const insertScope = (company: string, list: string[], flags: { grid: boolean; contract: boolean; metering: boolean }) =>
    q(`insert into public.authorization_scopes(company_id, customer_id, scope_type, status, covers_grid_owner_data, covers_current_supplier_contract,
      covers_metering_data, signed_scope_snapshot) values ($1, $2, 'supplier_switch_data', 'active', $3, $4, $5, $6::jsonb) returning id`,
    [company, CUSTOMER[company], flags.grid, flags.contract, flags.metering, JSON.stringify(list)])

  it('a new scope row is accepted with exactly the TypeScript coverage and refused with any other, in both companies', async () => {
    for (const company of [A, B]) {
      for (const list of LISTS) {
        const flags = flagsOf(poaCoverageFromScopes(list))
        for (const wrong of flips(flags)) {
          expect(await failure(insertScope(company, list, wrong))).toBe('authorization_scope_coverage_must_match_signed_scopes')
        }
        await insertScope(company, list, flags)
      }
    }
    expect(await q('select company_id, count(*)::int as n from public.authorization_scopes group by company_id order by company_id'))
      .toEqual([{ company_id: A, n: LISTS.length }, { company_id: B, n: LISTS.length }])
  })

  it('a legacy row gets its first list only with exactly that coverage, and never widens afterwards', async () => {
    for (const list of LISTS) {
      const flags = flagsOf(poaCoverageFromScopes(list))
      const [row] = await insertScope(A, [], { grid: false, contract: false, metering: false })
      const set = (values: { grid: boolean; contract: boolean; metering: boolean }) => q(`update public.authorization_scopes set covers_grid_owner_data = $2,
        covers_current_supplier_contract = $3, covers_metering_data = $4, signed_scope_snapshot = $5::jsonb where id = $1`,
      [row.id, values.grid, values.contract, values.metering, JSON.stringify(list)])
      for (const wrong of flips(flags)) expect(await failure(set(wrong))).toContain('must match signed scope snapshot')
      await set(flags)
    }
    const [moveOut] = await q(`select id from public.authorization_scopes where signed_scope_snapshot = '["move_out"]'::jsonb`)
    expect(await failure(q(`update public.authorization_scopes set covers_metering_data = true where id = $1`, [moveOut.id]))).toContain('cannot be widened')
  })

  it('stops when a function it replaces has changed, and is idempotent', async () => {
    await db.exec(MOVE_OUT_MIGRATION)
    const original = (await q(`select pg_get_functiondef('public.gridex_authorization_scope_insert_coverage_v1()'::regprocedure) as def`))[0].def
    await db.exec(`create or replace function public.gridex_authorization_scope_insert_coverage_v1() returns trigger language plpgsql as $$begin return new; end$$`)
    expect(await failure(db.exec(MOVE_OUT_MIGRATION))).toContain('move_out_poa_rights_preimage_changed')
    await db.exec('rollback')
    await db.exec(original)
    await db.exec(MOVE_OUT_MIGRATION)
    for (const role of ['anon', 'authenticated']) {
      for (const fn of ['gridex_authorization_scope_insert_coverage_v1()', 'gridex_partner_poa_scope_snapshot_v1()']) {
        expect(await q(`select has_function_privilege($1, $2, 'execute') as allowed`, [role, `public.${fn}`])).toEqual([{ allowed: false }])
      }
    }
  })
})

describe('authorization scopes for partner fullmakter (20261219520000 still applies)', () => {
  const insertScope = (company: string, scopes: string[], flags: { grid: boolean; contract: boolean; metering: boolean }) =>
    q(`insert into public.authorization_scopes(company_id, customer_id, scope_type, status, covers_grid_owner_data, covers_current_supplier_contract,
      covers_metering_data, signed_scope_snapshot) values ($1, $2, 'supplier_switch_data', 'active', $3, $4, $5, $6::jsonb)`,
    [company, CUSTOMER[company], flags.grid, flags.contract, flags.metering, JSON.stringify(scopes)])

  it('refuses a scope row whose flags differ from the partner list, in either company', async () => {
    for (const company of [A, B]) {
      expect(await failure(insertScope(company, SWITCH, FULL_WITH_METERING))).toBe('authorization_scope_coverage_must_match_signed_scopes')
      expect(await failure(insertScope(company, SWITCH, { grid: true, contract: false, metering: false }))).toBe('authorization_scope_coverage_must_match_signed_scopes')
      expect(await failure(insertScope(company, LOOKUP, FULL))).toBe('authorization_scope_coverage_must_match_signed_scopes')
      await insertScope(company, SWITCH, FULL)
      await insertScope(company, LOOKUP, FULL_WITH_METERING)
    }
    expect(await q('select company_id, count(*)::int as n from public.authorization_scopes group by company_id order by company_id'))
      .toEqual([{ company_id: A, n: 2 }, { company_id: B, n: 2 }])
  })
})

describe('tenant isolation', () => {
  it('another company cannot read, verify or use a partner fullmakt of the first company', async () => {
    expect((await simplePoa(A, { facility_information_lookup: true }))!.status).toBe(201)
    const [poa] = await storedPoas(A)
    // Company B's partner does not reach company A's customer or site.
    h.company = B
    const foreign = (await handleSimplePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/customer/customer_${A}/site/site_${A}/powerofattorney?include_document=false`),
      'GET', ['customer', `customer_${A}`, 'site', `site_${A}`, 'powerofattorney']))!
    expect(foreign.status).toBe(404)
    expect(JSON.stringify(await foreign.json())).not.toContain('purposes')
    const foreignUpload = (await post(B, ['customer', `customer_${A}`, 'site', `site_${A}`, 'powerofattorney'],
      { poa_type: 'WEB', transaction_type: 'SWITCH', file_base64: pdf(), file_extension: 'pdf' }, 'simple'))!
    expect(foreignUpload.status).toBe(404)
    // Company B's staff verification derives nothing from it and creates no scope.
    expect(await getSignedPowerOfAttorneyCoverage({ companyId: B, customerId: poa.customer_id, powerOfAttorneyId: poa.id })).toBeNull()
    expect(await getSignedPowerOfAttorneyCoverage({ companyId: B, customerId: CUSTOMER[B], powerOfAttorneyId: poa.id })).toBeNull()
    expect(await q('select count(*)::int as n from public.authorization_scopes')).toEqual([{ n: 0 }])
    expect(await q('select company_id, count(*)::int as n from public.powers_of_attorney group by company_id')).toEqual([{ company_id: A, n: 1 }])
    // Company A's own read shows the purposes.
    h.company = A
    const own = (await handleSimplePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/customer/customer_${A}/site/site_${A}/powerofattorney?include_document=false`),
      'GET', ['customer', `customer_${A}`, 'site', `site_${A}`, 'powerofattorney']))!
    expect(own.status).toBe(200)
    expect((await own.json()).purposes).toEqual(partnerPoaPurposes(LOOKUP))
  })
})

describe('documentation and register', () => {
  it('the partner OpenAPI describes what a partner fullmakt covers with the shared purpose wording', () => {
    const schemas = (partnerOpenApi as any).components.schemas
    expect(schemas.PowerOfAttorneyInput.properties.facility_information_lookup).toMatchObject({ type: 'boolean', default: false })
    expect(schemas.PowerOfAttorneyInput.required).not.toContain('facility_information_lookup')
    expect(schemas.PowerOfAttorneyPurpose.properties.code.enum).toEqual(['supplier_switch', 'move_out', 'grid_owner_data', 'current_supplier_contract', 'metering_data'])
    expect(schemas.PowerOfAttorneyInput.properties.facility_information_lookup.description).not.toContain('poa_facility_lookup_requires_switch')
    for (const name of ['PowerOfAttorneyCreated', 'PowerOfAttorney']) {
      expect(schemas[name].properties.purposes).toEqual({ $ref: '#/components/schemas/PowerOfAttorneyPurposes' })
    }
    const post = (partnerOpenApi as any).paths['/customer/{customer_id}/site/{site_id}/powerofattorney'].post
    for (const phrase of ['supplier switch', 'grid owner', 'anläggnings-id', 'current supplier', 'notice end', 'metering data', 'not Gridex',
      'MOVE_OUT', 'when the customer can move', 'never covers the supplier switch']) {
      expect(post.description).toContain(phrase)
    }
  })

  it('the stored row tells the register its purposes and that the partner declared them (page: partner-poa-register.test.ts)', async () => {
    expect((await simplePoa(A))!.status).toBe(201)
    const [poa] = await storedPoas(A)
    expect(isPartnerDeclaredPoaScope(poa)).toBe(true)
    expect(poaPurposeLabels(storedPoaScopes(poa))).toEqual([POA_PURPOSE_LABELS.supplier_switch, POA_PURPOSE_LABELS.grid_owner_data,
      POA_PURPOSE_LABELS.current_supplier_contract])
    expect(PARTNER_DECLARED_SCOPE_NOTE).toContain('partnerns uppladdade dokument')
    expect(isPartnerDeclaredPoaScope({ scope_summary: { scopes: SWITCH } })).toBe(false)
  })
})
