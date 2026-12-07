// ediel-defect: G2-SE2-SAND, D4-ID-FORMAT, D2-FULLMAKT-WEBBPASTAENDE
// Behaviour tests for supabase/migrations/20261208560000_swedish_identity_normalisation_and_web_poa_provisioning.sql
// against the complete GEN export. The migration text runs verbatim.
//  - gridex_normalize_swedish_identity returns exactly what normalizeSwedishIdentityNumber returns
//    for the same input and Stockholm date (one table, both implementations). Both are format
//    only: a wrong check digit is normalised, and TypeScript reports it as checksumValid false.
//  - Each replaced Ediel function differs from the GEN capture only in its identity expression.
//  - gridex_commit_customer_application_provisioning accepts a website fullmakt awaiting
//    verification, and an authorization scope of such a fullmakt stays draft.
// All identity numbers are synthetic.
import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { normalizeSwedishIdentityNumber } from '@/lib/validation/customerFields'
import { resolveSwedishProdatCustomerIdentity } from '@/lib/ediel/prodat/customerIdentity'

const MIGRATION = readFileSync('supabase/migrations/20261208560000_swedish_identity_normalisation_and_web_poa_provisioning.sql', 'utf8')

const id = (n: number) => `5e100000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const COMPANY = id(1), CUSTOMER = id(2), SITE = id(3), POINT = id(4), CONTRACT = id(5), APPLICATION = id(6)
let seq = 1000
const uuid = () => id(++seq)

async function seed(db: PGlite, table: string, values: Record<string, unknown>) {
  const [schema, name] = table.split('.')
  const cols = new Map((await db.query<{ attname: string; type: string; required: boolean }>(`
    select a.attname, format_type(a.atttypid, a.atttypmod) as type,
      a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = '' as required
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped`, [schema, name])).rows
    .map((row) => [row.attname, row]))
  const row: Record<string, unknown> = {}
  for (const [col, meta] of cols) {
    if (!meta.required) continue
    const t = meta.type
    row[col] = t.endsWith('[]') ? '{}' : t === 'uuid' ? uuid() : /^(integer|bigint|smallint|numeric)/.test(t) ? 0
      : t === 'boolean' ? false : t.startsWith('timestamp') ? '2026-11-01T00:00:00Z' : t === 'date' ? '2026-11-01'
        : t === 'jsonb' ? {} : 'fixture'
  }
  Object.assign(row, values)
  const names = Object.keys(row)
  for (const n of names) if (!cols.has(n)) throw new Error(`${table}.${n} missing`)
  await db.query(`insert into ${table} (${names.map((n) => `"${n}"`).join(', ')}) values (${names
    .map((n, i) => `$${i + 1}::${cols.get(n)!.type}`).join(', ')})`,
  names.map((n) => (row[n] !== null && typeof row[n] === 'object' ? JSON.stringify(row[n]) : row[n])))
}

// The functions whose stored-identity expression the migration replaces (sent and compared NAD+UD identity).
const IDENTITY_SITES = [
  'public.ediel_bind_switch_original_before_method_v1', 'public.ediel_bind_switch_correction_before_method_v1',
  'gridex_bilateral_prodat.bind_switch_h_v1', 'gridex_bilateral_prodat.confirm_h_start_v1',
  'gridex_bilateral_prodat.confirm_h_start_mixed_v1', 'gridex_received_sources.normal_switch_confirm_v1',
  'gridex_received_sources.normal_switch_confirm_mixed_v1', 'gridex_received_sources.normal_switch_scope_effect_v1',
  'gridex_bilateral_prodat.confirm_closure_end_v1', 'gridex_bilateral_prodat.confirm_h_end_v1',
  'gridex_received_sources.apply_supply_before_legal_context_v1',
  'gridex_supply_rescission.confirm_end_v1', 'gridex_bilateral_prodat.closure_scope_v1',
  'gridex_bilateral_prodat.outbound_capability_v1', 'gridex_regulated_supply.scope_v1', 'gridex_supply_rescission.scope_v1',
  'gridex_received_sources.z02_address_source_basis_v1',
  'public.gridex_gate_inbound_z02_required_payload',
]
const SPECIAL_SITES = ['public.gridex_commit_customer_application_provisioning', 'gridex_customer_masterdata.basis_v1']
// Pinned by GEN-capture regressions (z04c, z05c, Z02 generated facility id); left for a coordinated change.
const UNCHANGED_SITES = ['gridex_received_sources.other_supply_scope_effect_v1', 'gridex_received_sources.gridex_apply_exact_z02_core_before_current_source_v1']
const RAW_IDENTITY = /coalesce\(nullif\(btrim\((\w+)\.org_number\),\s*''\),\s*nullif\(btrim\(\1\.personal_number\),\s*''\)\)/g
const NORMALISED = (alias: string) =>
  `public.gridex_swedish_legal_identity_v1(${alias}.org_number,${alias}.personal_number,(statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)`

const DATES = ['2026-12-07', '2026-12-08', '2000-03-01', '2099-06-15']
// Valid format and date, wrong check digit: normalised, checksumValid false. 199001011234 is the
// identity of the locked native fixtures.
const WRONG_CHECK_DIGIT: Array<[string, 'person' | 'organization', string]> = [
  ['811218-9875', 'person', '198112189875'], ['198112189875', 'person', '198112189875'],
  ['199001011234', 'person', '199001011234'], ['19900101-1234', 'person', '199001011234'],
  ['900101+1234', 'person', '189001011234'], ['701063-2392', 'person', '197010632392'],
  ['556036-0794', 'organization', '5560360794'], ['16556036-0794', 'organization', '5560360794'],
  ['19900101-1234', 'organization', '9001011234'],
]
const VALUES = [
  '8112189876', '811218-9876', '811218+9876', '198112189876', '19811218-9876', ' 811218 9876 ', ' 811218-9876 ',
  '811318-9876', '810230-9876', '811200-9876', '810018-9876', '208112189876', '168112189876', '188112189876',
  '261231-1239', '261231+1239', '261201-1235', '261201+1235', '261208-1238', '202612081238', '202612071239',
  '000229-1235', '000229+1235', '190002291235', '200002291235',
  '701063-2391', '197010632391', '0101012383', '010101-2383',
  '5560360793', '556036-0793', '165560360793', '16556036-0793', '556036-0794', '175560360793',
  'abc8112189876', 'synthetic-identity', '12345', '', '   ', '+',
  // Only digits, '-', '+' and spaces (space, NBSP, tab), starting and ending with a digit.
  '81121a8-9876', '8112189876xyz', '+8112189876', '-8112189876', '8112189876-', '811218/9876', '811218.9876',
  '811218\u00A09876', '811218\t9876', '811218\u20039876', '16556036-0793x', '556036_0793',
  ...WRONG_CHECK_DIGIT.map(([value]) => value),
]

describe('20261208560000 Swedish identity normalisation and website POA provisioning', () => {
  let db: PGlite
  const before = new Map<string, { src: string; security: unknown }>()
  let legacyProvisioning: string

  const sqlNormalise = async (value: string, kind: string, today: string) =>
    (await db.query<{ v: string | null }>(`select public.gridex_normalize_swedish_identity($1, $2, $3::date) as v`, [value, kind, today])).rows[0].v
  const functionState = async (name: string) => (await db.query<{ src: string; secdef: boolean; config: string[] | null; acl: string | null; owner: string }>(
    `select p.prosrc as src, p.prosecdef as secdef, p.proconfig as config, p.proacl::text as acl, pg_get_userbyid(p.proowner) as owner
       from pg_proc p where p.oid = '${name}'::regproc`)).rows[0]

  async function withGraph<T>(poa: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
    await db.exec('begin')
    try {
      await db.exec('set local session_replication_role = replica')
      await seed(db, 'public.companies', { id: COMPANY, name: 'S1-E provisioning' })
      await seed(db, 'public.customers', { id: CUSTOMER, company_id: COMPANY, customer_type: 'private', personal_number: '198112189876' })
      await seed(db, 'public.customer_sites', { id: SITE, company_id: COMPANY, customer_id: CUSTOMER })
      await seed(db, 'public.metering_points', { id: POINT, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE })
      await seed(db, 'public.customer_contracts', { id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE })
      await seed(db, 'public.website_customer_applications', { id: APPLICATION, company_id: COMPANY, customer_id: CUSTOMER,
        external_customer_id: 'synthetic-5e1', customer_site_id: SITE, metering_point_id: POINT, contract_id: CONTRACT })
      await seed(db, 'public.powers_of_attorney', { company_id: COMPANY, customer_id: CUSTOMER, site_id: SITE, customer_site_id: SITE,
        contract_id: CONTRACT, scope: 'supplier_switch', source: 'website_api', accepted_at: '2026-12-01T10:00:00Z', valid_from: '2026-12-01', ...poa })
      await db.exec('set local session_replication_role = origin')
      return await run()
    } finally {
      await db.exec('rollback')
    }
  }
  const commit = (poaId: string) => db.query<{ state: string; workflow_id: string; continuation_job_id: string }>(
    `select * from public.gridex_commit_customer_application_provisioning($1, $2, $3, $4, $5, $6, $7, $8, 'pending_review', '{}'::jsonb)`,
    [COMPANY, APPLICATION, CUSTOMER, SITE, POINT, CONTRACT, poaId, uuid()])

  beforeAll(async () => {
    db = await createFullCanonicalDatabase()
    // Production registers every correction-process producer table; the ALWAYS capture trigger requires it.
    await db.exec(`insert into gridex_correction_process.epochs(table_name)
      select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
      where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
    await db.exec(`insert into gridex_ediel_retention.process_class_catalog values ('correction_process_fact_body', 'facts', 'fixture')`)
    // Production retention catalog row for domain_events (the workflow commit emits events there).
    await db.exec(`insert into gridex_ediel_retention.record_class_catalog values ('portal_domain_event_history', 'domain_events',
      'ediel.retention.portal_history', 'redact_portal_domain_event_personal', '{"actor_user_id": null, "payload": {}}')`)
    for (const name of [...IDENTITY_SITES, ...SPECIAL_SITES, ...UNCHANGED_SITES]) {
      const state = await functionState(name)
      before.set(name, { src: state.src, security: { secdef: state.secdef, config: state.config, acl: state.acl, owner: state.owner } })
    }
    // The defect before the migration: the website fullmakt awaiting verification fails provisioning.
    const pendingPoa = uuid()
    legacyProvisioning = await withGraph({ id: pendingPoa, status: 'pending_verification' },
      () => commit(pendingPoa).then(() => 'committed', (error: Error) => error.message))
    await db.exec(MIGRATION)
  }, 600_000)

  it('reproduces the provisioning refusal of a pending fullmakt before the migration', () => {
    expect(legacyProvisioning).toBe('power_of_attorney_not_active')
  })

  it('gives exactly the TypeScript normalisation for every case, kind and Stockholm date', async () => {
    const mismatches: string[] = []
    for (const today of DATES) {
      for (const kind of ['person', 'organization'] as const) {
        for (const value of VALUES) {
          const ts = normalizeSwedishIdentityNumber(value, kind, new Date(`${today}T12:00:00Z`))?.value ?? null
          const sql = await sqlNormalise(value, kind, today)
          if (ts !== sql) mismatches.push(`${today} ${kind} ${JSON.stringify(value)}: ts=${ts} sql=${sql}`)
        }
      }
    }
    expect(mismatches).toEqual([])
    // Spot values, so the table cannot pass on two equal wrong answers.
    expect(await sqlNormalise('811218-9876', 'person', '2026-12-07')).toBe('198112189876')
    expect(await sqlNormalise('261231+1239', 'person', '2026-12-07')).toBe('192612311239')
    expect(await sqlNormalise('19811218-9876', 'organization', '2026-12-07')).toBe('8112189876')
    expect(await sqlNormalise('16556036-0793', 'organization', '2026-12-07')).toBe('5560360793')
    expect(await sqlNormalise('208112189876', 'person', '2026-12-07')).toBeNull()
    expect(await sqlNormalise('810230-9876', 'person', '2026-12-07')).toBeNull()
    for (const value of ['81121a8-9876', '8112189876xyz', '+8112189876']) {
      expect(await sqlNormalise(value, 'person', '2026-12-07')).toBeNull()
      expect(await sqlNormalise(value, 'organization', '2026-12-07')).toBeNull()
    }
    expect(await sqlNormalise('811218\u00A09876', 'person', '2026-12-07')).toBe('198112189876')
  })

  it('normalises a valid format with a wrong check digit in both, and TypeScript reports the check digit', async () => {
    for (const [value, kind, expected] of WRONG_CHECK_DIGIT) {
      const ts = normalizeSwedishIdentityNumber(value, kind, new Date('2026-12-07T12:00:00Z'))
      expect({ value, kind, ts }).toEqual({ value, kind, ts: expect.objectContaining({ value: expected, checksumValid: false }) })
      expect({ value, kind, sql: await sqlNormalise(value, kind, '2026-12-07') }).toEqual({ value, kind, sql: expected })
    }
    expect(normalizeSwedishIdentityNumber('811218-9876', 'person', new Date('2026-12-07T12:00:00Z'))?.checksumValid).toBe(true)
  })

  it('applies the PRODAT qualifier rule like resolveSwedishProdatCustomerIdentity', async () => {
    const cases: Array<[string | null, string | null]> = [
      ['556036-0793', '811218-9876'], [null, '811218-9876'], ['', '19811218-9876'], ['19811218-9876', null],
      ['556036-0794', '811218-9876'], [null, '811218-9875'], [null, '199001011234'], ['556036-07940', '811218-9876'],
      [null, '811318-9876'], [null, null],
    ]
    for (const [org, personal] of cases) {
      const sql = (await db.query<{ v: string | null }>(`select public.gridex_swedish_legal_identity_v1($1, $2, $3::date) as v`,
        [org, personal, new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Stockholm' })])).rows[0].v
      let ts: string | null
      try { ts = resolveSwedishProdatCustomerIdentity({ org_number: org, personal_number: personal }).id } catch { ts = null }
      expect({ org, personal, sql }).toEqual({ org, personal, sql: ts })
    }
  })

  it('changes each replaced Ediel function only in its identity expression', async () => {
    for (const name of IDENTITY_SITES) {
      const original = before.get(name)!
      const after = await functionState(name)
      const expected = original.src.replace(RAW_IDENTITY, (_match, alias: string) => NORMALISED(alias))
      expect(expected, name).not.toBe(original.src)
      expect(after.src, name).toBe(expected)
      expect({ secdef: after.secdef, config: after.config, acl: after.acl, owner: after.owner }, name).toEqual(original.security)
    }
    for (const name of UNCHANGED_SITES) expect((await functionState(name)).src, name).toBe(before.get(name)!.src)
    for (const name of SPECIAL_SITES) {
      const after = await functionState(name)
      expect({ secdef: after.secdef, config: after.config, acl: after.acl, owner: after.owner }, name).toEqual(before.get(name)!.security)
    }
    const basis = (await functionState('gridex_customer_masterdata.basis_v1')).src
    expect(basis.replace(/ -- The projected identity[^\n]*\n -- An invalid value[^\n]*\n IF identity IS NOT NULL THEN identity:=jsonb_set\(identity,'\{id\}',coalesce\(to_jsonb\(public\.gridex_normalize_swedish_identity\([^\n]*\n/, ''))
      .toBe(before.get('gridex_customer_masterdata.basis_v1')!.src)
  })

  it('keeps the new functions IMMUTABLE with a locked search_path and service-role-only execute', async () => {
    for (const fn of ['public.gridex_normalize_swedish_identity(text,text,date)', 'public.gridex_swedish_legal_identity_v1(text,text,date)']) {
      const row = (await db.query(`select p.provolatile, p.prosecdef, p.proconfig,
          has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
          has_function_privilege('service_role', p.oid, 'execute') as service_role from pg_proc p where p.oid = '${fn}'::regprocedure`)).rows[0]
      expect(row).toEqual({ provolatile: 'i', prosecdef: false, proconfig: ['search_path=pg_catalog, pg_temp'], anon: false, authenticated: false, service_role: true })
    }
  })

  describe('website fullmakt awaiting verification', () => {
    it('binds the application workflow and queues the continuation', async () => {
      const poaId = uuid()
      const result = await withGraph({ id: poaId, status: 'pending_verification' }, async () => {
        const row = (await commit(poaId)).rows[0]
        const job = (await db.query<{ status: string; payload: Record<string, unknown> }>(
          `select status, payload from public.customer_operation_jobs where id = $1`, [row.continuation_job_id])).rows[0]
        return { state: row.state, job: job.status, poa: job.payload.power_of_attorney_id }
      })
      expect(result).toEqual({ state: 'pending_review', job: 'queued', poa: poaId })
    })

    it.each([
      ['revoked', { status: 'revoked', revoked_at: '2026-12-05T10:00:00Z' }],
      ['draft', { status: 'draft' }],
    ])('still refuses a %s fullmakt', async (_name, extra) => {
      const poaId = uuid()
      await withGraph({ id: poaId, ...extra }, async () => {
        await expect(commit(poaId)).rejects.toThrow('power_of_attorney_not_active')
      })
    })

    it('keeps an authorization scope of a pending fullmakt in draft, and an active one for a signed fullmakt', async () => {
      const statusFor = async (poaStatus: string) => {
        const poaId = uuid(), documentId = uuid(), scopeId = uuid()
        return withGraph({ id: poaId, status: poaStatus }, async () => {
          await db.exec('set local session_replication_role = replica')
          await seed(db, 'public.customer_authorization_documents', { id: documentId, company_id: COMPANY, customer_id: CUSTOMER,
            site_id: SITE, power_of_attorney_id: poaId, document_type: 'power_of_attorney', status: 'uploaded' })
          await db.exec('set local session_replication_role = origin')
          await seed(db, 'public.authorization_scopes', { id: scopeId, company_id: COMPANY, customer_id: CUSTOMER,
            authorization_document_id: documentId, scope_type: 'signed_customer_authorization', status: 'active' })
          const inserted = (await db.query<{ status: string }>(`select status from public.authorization_scopes where id = $1`, [scopeId])).rows[0].status
          await db.query(`update public.authorization_scopes set status = 'active' where id = $1`, [scopeId])
          const updated = (await db.query<{ status: string }>(`select status from public.authorization_scopes where id = $1`, [scopeId])).rows[0].status
          return { inserted, updated }
        })
      }
      expect(await statusFor('pending_verification')).toEqual({ inserted: 'draft', updated: 'draft' })
      expect(await statusFor('signed')).toEqual({ inserted: 'active', updated: 'active' })
    })
  })
})
