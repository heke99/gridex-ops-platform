// Bygger de verkliga tabellerna ur supabase/schema.sql i PGlite och lägger, när det begärs, på
// produktionens spärrar så som de lästes i katalogen 2026-12-21. Den verkliga migreringen
// 20261222050000 körs sedan oförändrad ovanpå. Klienten är en liten PostgREST-lik adapter, så
// att de verkliga skrivvägarna i lib/ kör riktig SQL mot spärrarna.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { canonicalSchema, functionDdl, readMigration, tableDdl } from './canonicalPgliteSchema'

export const ALIGNMENT = readMigration('20261222050000_prod_value_constraints_alignment.sql')

/** Produktionens spärr mot två levande utskick för samma ärende, i den form som migreringen lämnar. Den saknas i schema.sql. */
export const OUTBOUND_BUSINESS_EVENT_INDEX = [...ALIGNMENT.matchAll(/\$q\$(CREATE UNIQUE INDEX outbound_requests_canonical_business_event_uidx [\s\S]*?)\$q\$/g)].at(-1)![1]

const REQUEUE = readMigration('20270120665001_ediel_requeue_keeps_origin.sql')
const requeuePart = (from: string, to: string) => {
  const start = REQUEUE.indexOf(from), end = REQUEUE.indexOf(to, start)
  if (start < 0 || end < 0) throw new Error(`requeue_migration_part_missing: ${from}`)
  return REQUEUE.slice(start, end)
}
/** Mejlsteget frågar databasen om en nekande CONTRL ska vänta efter en ny sändning. Frågan kommer oförändrad ur 665001. */
export const CONTRL_HOLD = [
  'create schema if not exists gridex_ediel_transport;',
  // Tabellens främmande nycklar kräver bolagstabellen och en unik nyckel på meddelandet, som provets avgränsade schema saknar.
  'create table if not exists public.companies(id uuid primary key);',
  'create unique index if not exists same_file_requeues_target on public.ediel_messages(id);',
  requeuePart('CREATE TABLE gridex_ediel_transport.same_file_requeues_v1', '-- Motparten saknar filen, och e-postservern'),
  requeuePart('CREATE FUNCTION public.gridex_hold_contrl_after_resend_v1', '-- Den fysiska CONTRL-filen avgör.'),
].join('\n')

type ProductionForm = {
  /** production: avläst 2026-12-21. main: definitionen före migreringen, null när spärren saknas. */
  checks: { table: string; name: string; production: string; main: string | null }[]
  indexes: string[]
  canonicalIndexes: string[]
  functions: string[]
  triggers: string[]
  /** Nycklar och villkor som bara finns i driften, avlästa 2026-12-24. De saknas i schema.sql och i staging. */
  constraints: { table: string; name: string; definition: string }[]
}
export const productionForm = JSON.parse(
  readFileSync(new URL('../fixtures/r443-production-form.json', import.meta.url), 'utf8'),
) as ProductionForm

/** Lägger på driftens egna nycklar och villkor. Rader som redan finns prövas inte om `existing` är falskt. */
export const addProductionConstraints = (existing = true, except: string[] = []) => productionForm.constraints.filter(({ name }) => !except.includes(name)).map(({ table, name, definition }) =>
  `alter table ${table} add constraint "${name}" ${definition}${existing ? '' : ' not valid'};`).join('\n')
export const dropProductionConstraints = () => productionForm.constraints.map(({ table, name }) =>
  `alter table ${table} drop constraint if exists "${name}";`).join('\n')

/** Kunden och de anläggningar med mätpunkt som provens rader pekar på. Driftens nycklar kräver att de finns. */
export const seedCustomerSite = ({ company, customer, places }: { company: string; customer: string; places: [site: string, point: string][] }) => [
  `insert into public.customers(id, company_id) values ('${customer}', '${company}');`,
  ...places.map(([site, point], n) => `insert into public.customer_sites(id, company_id, customer_id, site_name) values ('${site}', '${company}', '${customer}', 'Syntetisk anläggning');
    insert into public.metering_points(id, company_id, customer_id, site_id, metering_point_id) values ('${point}', '${company}', '${customer}', '${site}', '73599900000000000${n + 1}');`),
].join('\n')

const PATCHED_FUNCTIONS = [
  'gridex_received_sources.assess_recovery_source_v1',
  'public.ediel_consume_prodat_retry_authorization_v1',
  'public.ediel_project_accepted_source_state_v1',
  'public.gridex_escalate_overdue_z01_responses',
  'public.ediel_originate_requested_change_before_scope_fence_v1',
  'public.gridex_import_billing_underlays_v1',
]
/** De SQL-skrivare som proven anropar på riktigt. */
export const WRITER_FUNCTIONS = [
  'public.gridex_apply_negative_ack_to_latest_send_v1',
  'public.gridex_apply_positive_ack_to_latest_send_v1',
  'public.gridex_create_grid_owner_data_request_v1',
  'public.gridex_mark_termination_grid_notice_overdue_v1',
  'gridex_billing_source.gridex_store_billing_underlay_before_source_v2',
]

/** Tabeller utan ändrade spärrar som skrivvägarna läser eller skriver. */
const READ_TABLES = ['public.customers', 'public.ediel_manual_review_items', 'public.ediel_ack_sla_events',
  'public.billing_underlay_items', 'public.billing_underlay_events', 'public.billing_import_batches', 'public.billing_import_rows']

/** En schemafångst efter migreringen har redan slutformen av funktionerna och vyn. */
export const RECAPTURED = canonicalSchema.includes('billing_underlays_live_period_excl')

function viewDdl(name: string): string {
  const start = canonicalSchema.indexOf(`CREATE VIEW ${name} `)
  return canonicalSchema.slice(start, canonicalSchema.indexOf(';', start) + 1)
}

/** En senare schemafångst har redan slutformen; provet lägger själv på utgångsläget. */
async function dropAlignedChecks(db: PGlite) {
  await db.exec(productionForm.checks.map((check) => `alter table ${check.table} drop constraint if exists "${check.name}";`).join('\n'))
}

export async function bootConstraintDatabase(form: 'production' | 'main'): Promise<PGlite> {
  const db = new PGlite({ extensions: { btree_gist } })
  await db.exec(`
    set check_function_bodies = off;
    do $r$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $r$;
    create schema extensions; create schema auth; create schema gridex_received_sources; create schema gridex_billing_source;
    create extension btree_gist with schema extensions;
    create function auth.role() returns text language sql stable as $f$ select 'service_role'::text $f$;`)
  for (const type of canonicalSchema.matchAll(/^CREATE TYPE public\.\S+ AS ENUM \([\s\S]*?\);$/gm)) await db.exec(type[0])
  const referenced = form === 'production' ? productionForm.constraints.flatMap(({ definition }) => [...definition.matchAll(/REFERENCES (\w+)\(/g)].map((match) => `public.${match[1]}`)) : []
  const tables = [...new Set([...productionForm.checks.map((check) => check.table), ...READ_TABLES, ...referenced])]
  const ddl = tables.map(tableDdl)
  // Genererade kolumner och spärrar anropar egna funktioner.
  for (const name of new Set(ddl.flatMap((sql) => [...sql.matchAll(/\b(public\.\w+)\(/g)].map((match) => match[1])))) await db.exec(functionDdl(name))
  for (const sql of ddl) await db.exec(sql)
  for (const name of [...PATCHED_FUNCTIONS, ...WRITER_FUNCTIONS]) await db.exec(functionDdl(name))
  await db.exec(viewDdl('public.ediel_message_ack_state_v'))
  await dropAlignedChecks(db)
  await db.exec(productionForm.checks.filter((check) => check[form]).map((check) =>
    `alter table ${check.table} add constraint "${check.name}" ${check[form]};`).join('\n'))
  // Produktionens dubblett är äldre än mains index och prövas därför först.
  for (const name of productionForm.canonicalIndexes) {
    await db.exec(canonicalSchema.match(new RegExp(`^CREATE UNIQUE INDEX ${name} ON .*;$`, 'm'))![0])
  }
  if (form === 'production') {
    for (const sql of [...productionForm.indexes, ...productionForm.functions, ...productionForm.triggers]) await db.exec(`${sql};`)
    // Nycklarna med bolag pekar på ett unikt index, inte på ett villkor.
    for (const index of canonicalSchema.matchAll(/^CREATE UNIQUE INDEX \S+ ON (public\.\S+) USING btree \(company_id, id\);$/gm)) if (referenced.includes(index[1])) await db.exec(index[0])
    // De villkor som också står bland spärrarna ovan ligger redan på.
    await db.exec(addProductionConstraints(true, productionForm.checks.map((check) => check.name)))
  }
  return db
}

type Failure = { code: string; message: string }
type Result = { data: unknown; error: Failure | null; count: number | null }
const failure = (error: unknown): Failure => {
  const e = error as { code?: string; message?: string }
  return { code: e.code ?? 'XX000', message: e.message ?? String(error) }
}

/** supabase-js-form över PGlite: insert, update, select, filter och rpc. Okänd grammatik kastar. */
export function pgliteSupabase(db: () => PGlite) {
  const types = new Map<string, Record<string, string>>()
  const columnTypes = async (table: string) => {
    if (!types.has(table)) {
      const rows = (await db().query<{ n: string; t: string }>(
        `select attname n, format_type(atttypid, atttypmod) t from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`,
        [`public.${table}`])).rows
      types.set(table, Object.fromEntries(rows.map((row) => [row.n, row.t])))
    }
    return types.get(table)!
  }

  const from = (table: string) => {
    let op: 'select' | 'insert' | 'update' = 'select'
    let onConflict = ''
    let values: unknown = null
    let returning = false
    let head = false
    let counted = false
    let one: 'single' | 'maybe' | null = null
    let limit = ''
    let order = ''
    const params: unknown[] = []
    const where: ((columns: Record<string, string>) => string)[] = []
    const bind = (value: unknown) => { params.push(value === null || value === undefined ? null : String(value)); return `$${params.length}::text` }
    const compare = (column: string, sign: string, value: unknown) => (columns: Record<string, string>) => {
      if (!columns[column]) throw Object.assign(new Error(`column ${table}.${column} does not exist`), { code: '42703' })
      return `"${column}" ${sign} (${bind(value)})::${columns[column]}`
    }
    const term = (text: string) => {
      const [column, operator, ...rest] = text.split('.')
      const value = rest.join('.')
      if (operator === 'is' && value === 'null') return () => `"${column}" is null`
      if (operator === 'eq') return compare(column, '=', value)
      if (operator === 'neq') return compare(column, '<>', value)
      throw new Error(`unsupported or() term ${text}`)
    }
    const listed = (column: string, list: readonly unknown[], negate: boolean) => (columns: Record<string, string>) =>
      list.length ? `"${column}" ${negate ? 'not in' : 'in'} (${list.map((value) => `(${bind(value)})::${columns[column]}`).join(',')})` : String(negate)

    const run = async (): Promise<Result> => {
      try {
        const columns = await columnTypes(table)
        const filter = () => (where.length ? ` where ${where.map((part) => part(columns)).join(' and ')}` : '')
        if (op === 'insert') {
          const rows = (Array.isArray(values) ? values : [values]) as Record<string, unknown>[]
          const keys = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => row[key] !== undefined)))]
          for (const key of keys) if (!columns[key]) throw Object.assign(new Error(`column ${key} missing on ${table}`), { code: 'PGRST204' })
          const list = keys.map((key) => `"${key}"`).join(',')
          const data = (await db().query(
            `insert into public.${table} (${list}) select ${list} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)${onConflict} returning *`,
            [JSON.stringify(rows)])).rows
          return shape(data)
        }
        if (op === 'update') {
          const row = values as Record<string, unknown>
          const keys = Object.keys(row).filter((key) => row[key] !== undefined)
          for (const key of keys) if (!columns[key]) throw Object.assign(new Error(`column ${key} missing on ${table}`), { code: 'PGRST204' })
          params.push(JSON.stringify(row))
          const data = (await db().query(
            `update public.${table} set ${keys.map((key) => `"${key}" = (select "${key}" from jsonb_populate_record(null::public.${table}, $1::jsonb))`).join(', ')}${filter()} returning *`,
            params)).rows
          return shape(data)
        }
        const data = (await db().query(`select * from public.${table}${filter()}${order}${limit}`, params)).rows
        return counted && head ? { data: null, error: null, count: data.length } : shape(data, true)
      } catch (error) {
        return { data: null, error: failure(error), count: null }
      }
    }
    const shape = (rows: unknown[], read = false): Result => {
      const data = JSON.parse(JSON.stringify(rows)) as unknown[]
      if (one && data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' }, count: null }
      if (one === 'single' && data.length === 0) return { data: null, error: { code: 'PGRST116', message: 'no rows' }, count: null }
      return { data: read || returning ? (one ? data[0] ?? null : data) : null, error: null, count: null }
    }
    const query: Record<string, unknown> & PromiseLike<Result> = {
      select: (_columns?: string, options?: { count?: string; head?: boolean }) => { returning = true; counted = Boolean(options?.count); head = Boolean(options?.head); return query },
      insert: (row: unknown) => { op = 'insert'; values = row; return query },
      upsert: (row: unknown, options: { ignoreDuplicates?: boolean }) => {
        if (!options.ignoreDuplicates) throw new Error('unsupported upsert')
        op = 'insert'; values = row; onConflict = ' on conflict do nothing'; return query
      },
      update: (row: unknown) => { op = 'update'; values = row; return query },
      eq: (column: string, value: unknown) => { where.push(compare(column, '=', value)); return query },
      neq: (column: string, value: unknown) => { where.push(compare(column, '<>', value)); return query },
      is: (column: string, value: null) => { where.push(() => `"${column}" is ${value === null ? 'null' : 'not null'}`); return query },
      in: (column: string, list: readonly unknown[]) => { where.push(listed(column, list, false)); return query },
      not: (column: string, operator: string, value: string) => {
        if (operator !== 'in') throw new Error(`unsupported not.${operator}`)
        where.push(listed(column, JSON.parse(`[${value.slice(1, -1)}]`) as unknown[], true)); return query
      },
      or: (text: string) => { where.push((columns) => `(${text.split(',').map((part) => term(part)(columns)).join(' or ')})`); return query },
      contains: (column: string, value: unknown) => { where.push(() => { params.push(JSON.stringify(value)); return `"${column}" @> $${params.length}::jsonb` }); return query },
      order: (column: string, options?: { ascending?: boolean }) => { order = ` order by "${column}" ${options?.ascending === false ? 'desc' : 'asc'}`; return query },
      limit: (count: number) => { limit = ` limit ${count}`; return query },
      single: () => { one = 'single'; return query },
      maybeSingle: () => { one = 'maybe'; return query },
      then: (resolve, reject) => run().then(resolve, reject),
    }
    return query
  }

  const rpc = async (name: string, args: Record<string, unknown>) => {
    try {
      const signature = (await db().query<{ names: string[]; types: string[] }>(
        `select proargnames as names, proargtypes::regtype[]::text[] as types from pg_proc where pronamespace = 'public'::regnamespace and proname = $1`, [name])).rows[0]
      const keys = Object.keys(args)
      const values = keys.map((key) => {
        const value = args[key]
        return value !== null && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : value ?? null
      })
      const call = keys.map((key, i) => `${key} => $${i + 1}::${signature.types[signature.names.indexOf(key)]}`).join(', ')
      const rows = (await db().query<{ result: unknown }>(`select public.${name}(${call}) as result`, values)).rows
      return { data: rows[0]?.result ?? null, error: null }
    } catch (error) {
      return { data: null, error: failure(error) }
    }
  }
  return { from, rpc }
}
