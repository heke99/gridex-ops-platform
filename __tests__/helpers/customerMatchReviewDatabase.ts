// PGlite harness for the customer match review flow. It installs the real SQL
// from the captured schema (supabase/schema.sql) and the migrations under test:
// the canonical onboarding wrappers and core (legacy core + the CAS migration,
// qualified the same way as public-intake-create-only-sql.test.ts), the existing
// review case resolver and its validation trigger, the decision function from
// 20261231120000, and the real table DDL of every table the flow writes.
//
// `createServiceClient` is a minimal PostgREST-shaped adapter over that database
// for the Supabase service client: the application code under test (intake,
// match review lib, server action, audit helper) runs unchanged and its queries
// and RPCs execute against the real SQL. Synthetic ids, no personal data.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

type Row = Record<string, unknown>
type Result = { data: unknown; error: { code: string; message: string; details?: string } | null }

const migrationDirectory = path.join(process.cwd(), 'supabase', 'migrations')
export const DECISION_MIGRATION = '20261231120000_customer_match_review_decision.sql'

// Helpers used by generated columns and defaults: created before the tables.
const HELPER_FUNCTIONS = [
  'gridex_new_external_tenant_reference', 'gridex_new_public_resource_reference', 'gridex_normalize_org_number',
  'gridex_normalize_personal_number', 'gridex_normalize_email', 'gridex_normalize_phone', 'gridex_normalize_facility_id',
  'gridex_normalize_metering_point_id', 'gridex_update_jsonb_row', 'gridex_insert_jsonb_row', 'gridex_normalize_audit_context_v1',
  // customers.legal_identity_key (20261211000200) and its normalisation.
  'gridex_normalize_swedish_identity', 'gridex_swedish_legal_identity_v1', 'gridex_customer_legal_identity_key_v1',
]

// Flow functions declare %ROWTYPE variables: created after the tables.
const FLOW_FUNCTIONS = [
  'gridex_validate_customer_match_review_case', 'gridex_resolve_customer_match_review_case',
  'canonical_onboard_customer_graph', 'gridex_onboard_customer_graph', 'gridex_onboard_customer_graph_quote_commit_v2',
]

const TABLES = [
  'companies', 'customer_onboarding_operations', 'customer_match_review_cases', 'customers', 'customer_contacts',
  'customer_addresses', 'customer_sites', 'metering_points', 'customer_onboarding_applications', 'customer_operation_tasks',
  'customer_info_requests', 'domain_events', 'event_outbox', 'audit_logs', 'external_contract_intakes', 'website_contract_quotes',
]

const INDEXES = [
  'event_outbox_unique_named_destination_idx', 'ux_customers_company_personal_number', 'ux_customers_company_org_number',
  'customers_company_legal_identity_uidx',
  'customer_onboarding_applications_operation_uidx', 'customer_info_requests_company_automation_key_uidx',
  'ux_customer_sites_company_facility', 'ux_metering_points_company_meter_id', 'external_contract_intakes_company_idempotency_uidx',
]

function capture(schema: string, pattern: RegExp, label: string): string {
  const found = schema.match(pattern)
  assert.ok(found, `Missing real SQL ${label}`)
  return found[0]
}

function fixtureSql(schema: string): string {
  const statements: string[] = [`CREATE SCHEMA IF NOT EXISTS extensions;
CREATE FUNCTION extensions.gen_random_bytes(n int) RETURNS bytea LANGUAGE sql VOLATILE AS
 $$ SELECT substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
 $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;`]
  const fn = (name: string) => capture(schema, new RegExp(String.raw`CREATE FUNCTION public\.${name}\(.*?\n(\$[^\n]*?\$);`, 's'), `function ${name}`)
  for (const name of HELPER_FUNCTIONS) statements.push(fn(name))
  for (const name of TABLES) statements.push(capture(schema, new RegExp(String.raw`CREATE TABLE public\.${name} \(.*?\n\);`, 's'), `table ${name}`))
  for (const name of FLOW_FUNCTIONS) statements.push(fn(name))
  for (const name of INDEXES) statements.push(capture(schema, new RegExp(String.raw`CREATE UNIQUE INDEX ${name} .*?;`), `index ${name}`))
  statements.push(capture(schema, /CREATE TRIGGER audit_logs_normalize_context_v1 .*?;/, 'audit trigger'))
  statements.push(capture(schema, /CREATE TRIGGER customer_match_review_cases_validate_tg .*?;/, 'review case trigger'))
  statements.push(capture(schema, /CREATE TRIGGER customers_legal_identity_key_tg .*?;/, 'legal identity key trigger'))
  statements.push('ALTER TABLE public.customer_match_review_cases ADD UNIQUE (onboarding_operation_id);')
  return statements.join('\n\n')
}

// The CAS migration only replaces a qualified predecessor body (same qualification
// as public-intake-create-only-sql.test.ts and ediel-inbound-existing-graph-cas-sql).
function qualifiedLegacyCoreDefinition(schema: string): string {
  const captured = capture(schema, /CREATE FUNCTION public\.gridex_onboard_customer_graph_core\(p_command jsonb\)[\s\S]*?\n\$\$;/, 'onboarding core')
  const capturedBody = /AS \$\$([\s\S]*)\$\$;/.exec(captured)?.[1]
  assert.ok(capturedBody)
  const original = fs.readFileSync(path.join(migrationDirectory, '20260720110000_canonical_customer_onboarding_transaction.sql'), 'utf8')
  const originalBody = /create or replace function public\.gridex_onboard_customer_graph\([\s\S]*?\bas \$\$([\s\S]*?)\$\$;/i.exec(original)?.[1]
  assert.ok(originalBody)
  const repair = fs.readFileSync(path.join(migrationDirectory, '20260727010000_contract_flow_integrity_completion.sql'), 'utf8')
  const literal = (name: string) => {
    const found = repair.match(new RegExp(String.raw`${name} text:=\$needle\$([\s\S]*?)\$needle\$;`))
    assert.ok(found, `Missing canonical onboarding repair ${name}`)
    return found[1]
  }
  let legacy = originalBody
  for (const [before, after] of [[literal('v_delivery_candidates'), ''], [literal('v_selected_guard'), literal('v_selected_guard_replacement')]]) {
    assert.equal(legacy.split(before).length, 2, 'Historical repair must match exactly once')
    legacy = legacy.replace(before, () => after)
  }
  assert.equal(createHash('sha256').update(legacy).digest('hex'), '1610d0a87a9eeae06e593b9465cc675a63abb403092241ce76dc5c2dc2db637f', 'Legacy core fixture hash changed')
  return captured.replace(capturedBody, () => legacy).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
}

// R19: the real register and the real questions about it. The actor's permission is a stand-in: nobody
// holds it here (protected-customer-invoice-files-and-decisions.e2e.test.ts has the real one).
async function installProtectedCustomers(db: PGlite, schema: string) {
  const fn = (owner: string, name: string) => capture(schema, new RegExp(String.raw`CREATE FUNCTION ${owner}\.${name}\(.*?\$\$;\n`, 's'), `function ${owner}.${name}`)
  await db.exec([`CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid'; CREATE SCHEMA gridex_protected_customers;`,
    capture(schema, /CREATE TABLE public\.customer_protected_identities \([\s\S]*?\n\);/, 'table customer_protected_identities'),
    `CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean LANGUAGE sql AS 'SELECT false';`,
    fn('gridex_protected_customers', 'person_v1'), fn('gridex_protected_customers', 'is_protected_v1'),
    fn('public', 'gridex_protected_identity_audit_v1'), fn('public', 'gridex_protected_customer_access_v1')].join('\n\n'))
}

export async function createMatchReviewDatabase(options: { withDecisionMigration?: boolean; laterMigrations?: string[] } = {}): Promise<PGlite> {
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const db = new PGlite()
  await db.exec('CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;')
  await db.exec(fixtureSql(schema))
  await db.exec(qualifiedLegacyCoreDefinition(schema))
  await db.exec(fs.readFileSync(path.join(migrationDirectory, '20261023232109_ediel_inbound_existing_graph_cas.sql'), 'utf8'))
  // Test-only stand-in for customers_assign_customer_number, whose company number
  // series is not under test here. The core requires a number on create.
  await db.exec(`CREATE SEQUENCE test_customer_number_seq;
CREATE FUNCTION test_assign_customer_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF nullif(btrim(NEW.customer_number), '') IS NULL THEN NEW.customer_number := 'T-' || nextval('test_customer_number_seq'); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_customers_assign_customer_number BEFORE INSERT ON public.customers FOR EACH ROW EXECUTE FUNCTION test_assign_customer_number();`)
  if (options.withDecisionMigration !== false) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, DECISION_MIGRATION), 'utf8'))
  }
  for (const file of options.laterMigrations ?? []) {
    await db.exec(fs.readFileSync(path.join(migrationDirectory, file), 'utf8'))
  }
  await installProtectedCustomers(db, schema)
  // Every call below runs as PostgREST would for the service client.
  await db.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false)`)
  return db
}

/** A valid Swedish facility id (GS1 check digit) for a sequence number. */
export function syntheticFacilityId(sequence: number): string {
  const body = `73599900${String(1000 + sequence).padStart(9, '0')}`
  const sum = [...body].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return `${body}${(10 - (sum % 10)) % 10}`
}

/** A valid Swedish personnummer (Luhn check digit) for a birth date (YYYYMMDD) and serial. */
export function syntheticPersonnummer(date: string, serial: string): string {
  const digits = `${date.slice(2)}${serial}`
  const sum = [...digits].reduce((total, digit, index) => {
    const product = Number(digit) * (index % 2 === 0 ? 2 : 1)
    return total + (product > 9 ? product - 9 : product)
  }, 0)
  return `${date}-${serial}${(10 - (sum % 10)) % 10}`
}

/** The published offer the public intake resolves; served outside the database. */
export function syntheticOfferView(offerId: string): StaticTables {
  return {
    canonical_public_contract_offers_v: () => ({
      data: {
        source_contract_offer_id: offerId, contract_product_id: 'p-1', contract_product_version_id: 'pv-1',
        contract_publication_version_id: 'pub-1', legal_bundle_version_id: 'lb-1', canonical_offer_reference: 'OFFER-1',
        public_name: 'Rörligt', contract_type: 'variable', energy_direction: 'consumption', canonical_pricing_snapshot: {},
        valid_from: null, valid_to: null, publication_status: 'published', is_public: true, website_enabled: true, website_cta_enabled: true,
      },
      error: null,
    }),
  }
}

// ---------------------------------------------------------------------------
// PostgREST-shaped service client over the PGlite database.
// ---------------------------------------------------------------------------

function quoteIdent(name: string): string {
  assert.match(name, /^[a-z_][a-z0-9_]*$/, `unsupported identifier ${name}`)
  return `"${name}"`
}

function selectExpression(columns: string): string {
  const parts: string[] = []
  const fields: string[] = []
  for (const raw of columns.split(',').map((item) => item.trim()).filter(Boolean)) {
    if (raw === '*') { parts.push('to_jsonb(t)'); continue }
    const match = /^(?:([a-z_][a-z0-9_]*):)?([a-z_][a-z0-9_]*)((?:->>?[a-z_][a-z0-9_]*)*)$/.exec(raw)
    assert.ok(match, `unsupported select item ${raw}`)
    const [, alias, column, pathPart] = match
    const segments = [...pathPart.matchAll(/(->>?)([a-z_][a-z0-9_]*)/g)]
    const expression = `t.${quoteIdent(column)}${segments.map(([, arrow, key]) => `${arrow}'${key}'`).join('')}`
    fields.push(`'${alias ?? segments.at(-1)?.[2] ?? column}', ${expression}`)
  }
  if (fields.length) parts.push(`jsonb_build_object(${fields.join(', ')})`)
  return parts.join(' || ') || `'{}'::jsonb`
}

type Filter = { sql: string; value?: unknown }

class Query implements PromiseLike<Result> {
  private mode: 'select' | 'insert' | 'update' | 'upsert' = 'select'
  private conflict = ''
  private columns = '*'
  private returning = false
  private values: Row | Row[] = {}
  private filters: Filter[] = []
  private orders: string[] = []
  private max: number | null = null

  constructor(private readonly db: PGlite, private readonly table: string, private readonly log: ServiceLog) {}

  select(columns = '*') { if (this.mode !== 'select') this.returning = true; this.columns = columns; return this }
  insert(values: Row | Row[]) { this.mode = 'insert'; this.values = values; return this }
  update(values: Row) { this.mode = 'update'; this.values = values; return this }
  upsert(values: Row, options: { onConflict: string }) { this.mode = 'upsert'; this.values = values; this.conflict = options.onConflict; return this }
  not(column: string, operator: string, value: null) { assert.deepEqual([operator, value], ['is', null]); this.filters.push({ sql: `t.${quoteIdent(column)} IS NOT NULL` }); return this }
  eq(column: string, value: unknown) {
    const [, name, key] = /^([a-z_]+)(?:->>([a-z_]+))?$/.exec(column)!
    this.filters.push({ sql: `(t.${quoteIdent(name)}${key ? `->>'${key}'` : ''})::text = $?::text`, value: String(value) })
    return this
  }
  in(column: string, values: unknown[]) {
    this.filters.push({ sql: `t.${quoteIdent(column)}::text = ANY(ARRAY(SELECT jsonb_array_elements_text($?::jsonb)))`, value: JSON.stringify(values.map(String)) })
    return this
  }
  /** PostgREST or() of plain equalities. */
  or(expression: string) {
    const parts = expression.split(',').map((part) => /^([a-z_]+)\.eq\.([0-9A-Za-z-]+)$/.exec(part))
    assert.ok(parts.every(Boolean), `unsupported or() ${expression}`)
    this.filters.push({ sql: `(${parts.map((part) => `t.${quoteIdent(part![1])}::text = '${part![2]}'`).join(' OR ')})` })
    return this
  }
  lt(column: string, value: string) { this.filters.push({ sql: `t.${quoteIdent(column)} < $?`, value }); return this }
  is(column: string, value: null) { assert.equal(value, null); this.filters.push({ sql: `t.${quoteIdent(column)} IS NULL` }); return this }
  order(column: string, options: { ascending?: boolean } = {}) { this.orders.push(`t.${quoteIdent(column)} ${options.ascending === false ? 'DESC' : 'ASC'}`); return this }
  limit(count: number) { this.max = count; return this }
  async maybeSingle(): Promise<Result> {
    const result = await this.run()
    if (result.error) return result
    const rows = result.data as Row[]
    if (rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
    return { data: rows[0] ?? null, error: null }
  }
  async single(): Promise<Result> {
    const result = await this.maybeSingle()
    if (!result.error && result.data === null) return { data: null, error: { code: 'PGRST116', message: 'no rows' } }
    return result
  }
  then<A = Result, B = never>(resolve?: ((value: Result) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(resolve, reject)
  }

  private where(params: unknown[]): string {
    if (!this.filters.length) return ''
    return ` WHERE ${this.filters.map((filter) => {
      if (filter.value === undefined) return filter.sql
      params.push(filter.value)
      return filter.sql.replace('$?', `$${params.length}`)
    }).join(' AND ')}`
  }

  private async run(): Promise<Result> {
    const table = `public.${quoteIdent(this.table)}`
    this.log.calls.push({ table: this.table, mode: this.mode, values: this.values })
    try {
      if (this.mode === 'insert') {
        const rows = Array.isArray(this.values) ? this.values : [this.values]
        const inserted: Row[] = []
        for (const row of rows) {
          const result = await this.db.query<{ row: Row }>(`SELECT public.gridex_insert_jsonb_row('${table}'::regclass, $1::jsonb) AS row`, [JSON.stringify(row)])
          inserted.push(result.rows[0].row)
        }
        return { data: this.returning ? inserted.map((row) => project(row, this.columns)) : null, error: null }
      }
      const params: unknown[] = []
      if (this.mode === 'upsert') {
        const columns = Object.keys(this.values).map(quoteIdent)
        const result = await this.db.query<{ row: Row }>(
          `INSERT INTO ${table} AS t (${columns.join(', ')}) SELECT ${columns.map((column) => `x.${column}`).join(', ')} FROM jsonb_populate_record(null::${table}, $1::jsonb) x
           ON CONFLICT (${this.conflict.split(',').map((column) => quoteIdent(column.trim())).join(', ')}) DO UPDATE SET ${columns.map((column) => `${column} = excluded.${column}`).join(', ')} RETURNING to_jsonb(t) AS row`, [JSON.stringify(this.values)])
        return { data: this.returning ? result.rows.map(({ row }) => project(row, this.columns)) : null, error: null }
      }
      if (this.mode === 'update') {
        params.push(JSON.stringify(this.values))
        const assignments = Object.keys(this.values).map((key) => `${quoteIdent(key)} = x.${quoteIdent(key)}`).join(', ')
        const result = await this.db.query<{ row: Row }>(
          `UPDATE ${table} t SET ${assignments} FROM jsonb_populate_record(null::${table}, $1::jsonb) x${this.where(params)} RETURNING to_jsonb(t) AS row`, params)
        return { data: this.returning ? result.rows.map(({ row }) => project(row, this.columns)) : null, error: null }
      }
      const sql = `SELECT ${selectExpression(this.columns)} AS row FROM ${table} t${this.where(params)}${this.orders.length ? ` ORDER BY ${this.orders.join(', ')}` : ''}${this.max ? ` LIMIT ${Number(this.max)}` : ''}`
      const result = await this.db.query<{ row: Row }>(sql, params)
      return { data: result.rows.map(({ row }) => row), error: null }
    } catch (error) {
      const record = error as { code?: string; message?: string; detail?: string }
      return { data: null, error: { code: record.code ?? 'XX000', message: record.message ?? String(error), details: record.detail } }
    }
  }
}

function project(row: Row, columns: string): Row {
  if (columns.trim() === '*' || !columns.trim()) return row
  return Object.fromEntries(columns.split(',').map((column) => column.trim()).filter(Boolean).map((column) => [column, row[column]]))
}

export type ServiceLog = {
  calls: Array<{ table: string; mode: string; values: unknown }>
  rpcs: Array<{ name: string; args: Row }>
  usageEvents: Row[]
}

/** Tables served outside the database (views and telemetry the flow only touches in passing). */
export type StaticTables = Record<string, (log: ServiceLog, values: unknown) => Result>

export function createServiceClient(db: PGlite, staticTables: StaticTables = {}) {
  const log: ServiceLog = { calls: [], rpcs: [], usageEvents: [] }
  const tables: StaticTables = {
    platform_usage_events: (target, values) => { target.usageEvents.push(values as Row); return { data: null, error: null } },
    platform_usage_event_failures: () => ({ data: null, error: null }),
    ...staticTables,
  }
  const staticQuery = (name: string) => {
    let values: unknown = null
    const query: Record<string, unknown> = {}
    const result = () => Promise.resolve(tables[name](log, values))
    for (const method of ['select', 'eq', 'in', 'is', 'order', 'limit']) query[method] = () => query
    query.insert = (value: unknown) => { values = value; return query }
    query.update = (value: unknown) => { values = value; return query }
    query.maybeSingle = result
    query.single = result
    query.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) => result().then(resolve, reject)
    return query
  }
  const client = {
    from: (table: string) => (table in tables ? staticQuery(table) : new Query(db, table, log)),
    rpc: async (name: string, args: Row = {}): Promise<Result> => {
      log.rpcs.push({ name, args })
      const keys = Object.keys(args)
      const params = keys.map((key) => {
        const value = args[key]
        // The Data API casts a list of ids to uuid[]; other objects are jsonb.
        if (name === 'gridex_unproven_portal_site_ids_v1' && Array.isArray(value)) return `{${value.join(',')}}`
        return value !== null && typeof value === 'object' ? JSON.stringify(value) : value
      })
      try {
        const result = await db.query<{ result: unknown }>(
          `SELECT public.${quoteIdent(name)}(${keys.map((key, index) => `${quoteIdent(key)} => $${index + 1}`).join(', ')}) AS result`, params)
        return { data: result.rows[0]?.result ?? null, error: null }
      } catch (error) {
        const record = error as { code?: string; message?: string; detail?: string }
        return { data: null, error: { code: record.code ?? 'XX000', message: record.message ?? String(error), details: record.detail } }
      }
    },
  }
  return { client, log }
}
