// Två likadana provbolag, A och B, över hela schemat. Varje tabell som hör till ett bolag får en
// rad per bolag. Främmande nycklar pekar alltid på det egna bolagets rad, så att A:s och B:s rader
// bara skiljer sig åt i id och märkta texter. Alla värden är syntetiska.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'

export type Side = 'A' | 'B'
export type Row = Record<string, unknown>
export type RowOverrides = Record<string, (side: Side, graph: SeedGraph) => Row>
type Column = { name: string; type: string; notnull: boolean; hasDefault: boolean; randomUuid: boolean; generated: boolean; enumFirst: string | null }
type Table = { name: string; columns: Column[]; primary: string[] }
type ForeignKey = { source: string; columns: string[]; target: string; targets: string[] }

/** Ett fast uuid för ett namn. Första tecknet visar bolaget: a… för A och b… för B. */
export function fixedId(side: Side, name: string): string {
  const hex = createHash('sha256').update(name).digest('hex')
  return `${side.toLowerCase()}${hex.slice(0, 7)}-${hex.slice(7, 11)}-4${hex.slice(12, 15)}-8${hex.slice(16, 19)}-${hex.slice(20, 32)}`
}
export const COMPANY = { A: fixedId('A', 'public.companies'), B: fixedId('B', 'public.companies') } as const
/** Bolagets handläggare. */
export const MEMBER = { A: fixedId('A', 'auth.users'), B: fixedId('B', 'auth.users') } as const
/** Ytterligare en handläggare per bolag, för beslut som kräver en annan person än den som registrerade. */
export const COLLEAGUE = { A: fixedId('A', 'colleague'), B: fixedId('B', 'colleague') } as const
/** Plattformens administratör hör inte till något bolag. */
export const PLATFORM_ADMIN = 'c0000000-0000-4000-8000-000000000001'
export const MARK = { A: 'ALFA', B: 'BETA' } as const

const USER_COLUMN = /(^|_)(user_id|actor_id|actor_user_id)$|^(created|updated|approved|registered|decided|requested|uploaded|resolved|assigned|recorded|submitted)_by(_user_id)?$|^(assigned_to|user_id|owner_user_id)$/
const LEAVE_EMPTY = /revoked|cancel|withdrawn|supersed|merged|deleted|archived|ended|closed|reject|replaced|expired|void|resolved|disabled|previous|parent|original_|correct|consumed|completed|finished|released|failed|corrects|replaces|error/

export class SeedGraph {
  readonly rows = new Map<string, Record<Side, Row>>()
  /** Kontroller som inte gäller provraderna. De läggs tillbaka och gäller allt som funktionerna skriver. */
  readonly relaxed: string[] = []
  readonly skipped: string[] = []
  value(table: string, side: Side, column = 'id') { return this.rows.get(table.includes('.') ? table : `public.${table}`)?.[side]?.[column] }
  id(table: string, side: Side) {
    const value = this.value(table, side)
    if (typeof value !== 'string') throw new Error(`Provraden ${table} saknas för bolag ${side}`)
    return value
  }
}

async function readTables(db: PGlite) {
  const tables = new Map<string, Table>()
  const rows = (await db.query<{ rel: string; name: string; type: string; notnull: boolean; has_default: boolean; random_uuid: boolean; generated: boolean; enum_first: string | null; pk: boolean }>(`
    select n.nspname||'.'||c.relname as rel, a.attname as name, format_type(coalesce(nullif(t.typbasetype,0),a.atttypid),null) as type, a.attnotnull as notnull,
      a.atthasdef as has_default, (a.attgenerated<>'' or a.attidentity='a') as generated,
      (a.atttypid = 'uuid'::regtype and exists (select from pg_attrdef d where d.adrelid=a.attrelid and d.adnum=a.attnum
        and pg_get_expr(d.adbin,d.adrelid)='gen_random_uuid()')) as random_uuid,
      (select e.enumlabel from pg_enum e where e.enumtypid=a.atttypid order by e.enumsortorder limit 1) as enum_first,
      exists(select 1 from pg_constraint k where k.conrelid=c.oid and k.contype='p' and a.attnum=any(k.conkey)) as pk
    from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
    join pg_type t on t.oid=a.atttypid
    where c.relkind='r' and (n.nspname='public' or n.nspname like 'gridex\\_%') order by c.oid,a.attnum`)).rows
  for (const row of rows) {
    const table = tables.get(row.rel) ?? { name: row.rel, columns: [], primary: [] }
    table.columns.push({ name: row.name, type: row.type, notnull: row.notnull, hasDefault: row.has_default, randomUuid: row.random_uuid, generated: row.generated, enumFirst: row.enum_first })
    if (row.pk) table.primary.push(row.name)
    tables.set(row.rel, table)
  }
  const keys = (await db.query<{ source: string; target: string; columns: string[]; targets: string[] }>(`
    select sn.nspname||'.'||s.relname as source, tn.nspname||'.'||t.relname as target,
      (select array_agg(a.attname::text order by o) from unnest(k.conkey) with ordinality u(num,o) join pg_attribute a on a.attrelid=k.conrelid and a.attnum=u.num) as columns,
      (select array_agg(a.attname::text order by o) from unnest(k.confkey) with ordinality u(num,o) join pg_attribute a on a.attrelid=k.confrelid and a.attnum=u.num) as targets
    from pg_constraint k join pg_class s on s.oid=k.conrelid join pg_namespace sn on sn.oid=s.relnamespace
    join pg_class t on t.oid=k.confrelid join pg_namespace tn on tn.oid=t.relnamespace where k.contype='f'`)).rows as ForeignKey[]
  const allowed = new Map<string, string[]>()
  for (const row of (await db.query<{ rel: string; def: string }>(`select n.nspname||'.'||c.relname as rel, pg_get_constraintdef(k.oid) as def
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where k.contype='c'`)).rows) {
    const list = /^CHECK \(\((?:\((\w+) IS NULL\) OR \()?\(?"?(\w+)"?(?:\)::text)? = ANY \(\(?ARRAY\[(.*?)\]/.exec(row.def)
    if (list) allowed.set(`${row.rel}.${list[2]}`, [...list[3].matchAll(/'((?:[^']|'')*)'/g)].map(match => match[1]))
  }
  return { tables, keys, allowed }
}

const PREFERRED = ['active', 'approved', 'open', 'valid', 'test', 'inbound', 'electricity', 'consumption', 'supplier', 'verified', 'signed', 'issued', 'pending', 'ready']
function plain(column: Column, table: string, side: Side, allowed: Map<string, string[]>): unknown {
  const choices = allowed.get(`${table}.${column.name}`)
  if (choices?.length) return PREFERRED.find(value => choices.includes(value)) ?? choices[0]
  if (column.enumFirst) return column.enumFirst
  const type = column.type
  if (type === 'uuid') return fixedId(side, `${table}.${column.name}`)
  if (type.endsWith('[]')) return []
  if (type === 'jsonb' || type === 'json') return '{}'
  if (type === 'boolean') return !LEAVE_EMPTY.test(column.name)
  if (type === 'date') return /_to$|_until$|end/.test(column.name) ? '2030-12-31' : '2026-12-01'
  if (type.startsWith('timestamp')) return /_to$|_until$|end|expires/.test(column.name) ? '2030-12-31T00:00:00Z' : '2026-12-01T00:00:00Z'
  if (/^(integer|bigint|smallint|numeric|double precision|real)/.test(type)) return 1
  if (type === 'bytea') return Buffer.from(`${MARK[side]}`)
  if (type.endsWith('multirange')) return '{}'
  if (type.endsWith('range')) return 'empty'
  if (type === 'xid8' || type === 'oid') return '1'
  if (type === 'pg_snapshot') return '1:1:'
  const short = /^character(?: varying)?\((\d+)\)/.exec(type)
  if (short && Number(short[1]) < 20) return `${side}${'0'.repeat(20)}`.slice(0, Number(short[1]))
  if (/sha256|_hash$|fingerprint|digest/.test(column.name)) return createHash('sha256').update(`${side}${table}${column.name}`).digest('hex')
  if (column.name === 'environment') return 'test'
  if (/month$/.test(column.name)) return '2026-12'
  return `${MARK[side]}-${table.split('.')[1]}-${column.name}`
}

/** Id-kolumner utan främmande nyckel pekar ändå på bolagets egen rad, som i verklig data. */
const NAMED: Record<string, string> = {
  customer_id: 'customers', metering_point_id: 'metering_points', point_id: 'metering_points', site_id: 'customer_sites', customer_site_id: 'customer_sites',
  contract_id: 'customer_contracts', customer_contract_id: 'customer_contracts', supply_period_id: 'customer_supply_periods', period_id: 'customer_supply_periods',
  message_id: 'ediel_messages', source_message_id: 'ediel_messages', ediel_message_id: 'ediel_messages', source_id: 'ediel_messages',
  mailbox_id: 'ediel_mailboxes', mail_id: 'inbound_email_messages', inbound_email_message_id: 'inbound_email_messages', grid_owner_id: 'grid_owners',
  switch_id: 'supplier_switch_requests', switch_request_id: 'supplier_switch_requests', permission_id: 'metering_permissions', assignment_id: 'ediel_service_assignments',
  billing_underlay_id: 'billing_underlays', underlay_id: 'billing_underlays', task_id: 'customer_operation_tasks', relation_id: 'tenant_counterparty_relations',
}

/** Lägger en rad per bolag i varje tabell som direkt eller genom en nyckel hör till ett bolag. */
export async function seedTwoCompanyGraph(db: PGlite, overrides: RowOverrides): Promise<SeedGraph> {
  const graph = new SeedGraph()
  const { tables, keys, allowed } = await readTables(db)
  const owned = new Set([...tables.values()].filter(table => table.columns.some(column => /(^|_)company_id$/.test(column.name))).map(table => table.name))
  owned.add('public.companies')
  for (let grew = true; grew;) {
    grew = false
    for (const key of keys) if (!owned.has(key.source) && owned.has(key.target) && tables.has(key.source)) { owned.add(key.source); grew = true }
  }
  for (const name of Object.keys(overrides)) {
    if (!tables.has(name)) throw new Error(`Provdata för en tabell som inte finns: ${name}`)
    owned.add(name)
  }
  const keysOf = Map.groupBy(keys, key => key.source)
  const building = new Set<string>()
  const build = (name: string): Record<Side, Row> => {
    const ready = graph.rows.get(name)
    if (ready) return ready
    building.add(name)
    const table = tables.get(name)!
    const pair = { A: {} as Row, B: {} as Row }
    for (const side of ['A', 'B'] as const) {
      const row = pair[side]
      for (const column of table.columns) {
        if (column.name === 'id' && column.type === 'uuid') row.id = name === 'public.companies' ? COMPANY[side] : fixedId(side, name)
        else if (/(^|_)company_id$/.test(column.name) && column.type === 'uuid') row[column.name] = COMPANY[side]
      }
    }
    graph.rows.set(name, pair)
    for (const key of keysOf.get(name) ?? []) {
      if (key.target === name) continue
      for (const [index, column] of key.columns.entries()) {
        const definition = table.columns.find(item => item.name === column)!
        if (definition.generated || column === 'company_id' || column === 'id' && key.targets[index] !== 'id') continue
        if (!definition.notnull && LEAVE_EMPTY.test(column)) continue
        if (key.target === 'auth.users') { for (const side of ['A', 'B'] as const) pair[side][column] ??= MEMBER[side]; continue }
        if (!owned.has(key.target) || building.has(key.target) && !graph.rows.get(key.target)?.A[key.targets[index]]) continue
        const target = build(key.target)
        for (const side of ['A', 'B'] as const) if (target[side][key.targets[index]] !== undefined) pair[side][column] ??= target[side][key.targets[index]]
      }
    }
    for (const side of ['A', 'B'] as const) {
      const row = pair[side]
      for (const column of table.columns) {
        if (column.generated || row[column.name] !== undefined) continue
        if (column.type === 'uuid' && NAMED[column.name] && (column.notnull || !LEAVE_EMPTY.test(column.name) && !column.hasDefault)) { row[column.name] = fixedId(side, `public.${NAMED[column.name]}`); continue }
        if (column.type === 'uuid' && USER_COLUMN.test(column.name) && (column.notnull || !LEAVE_EMPTY.test(column.name))) { row[column.name] = MEMBER[side]; continue }
        // Även t.ex. operation_id måste bära rätt bolagsmarkör. Ett slumpat
        // värde för A kan börja på b och förväxlas med data från B.
        if (column.randomUuid) { row[column.name] = fixedId(side, `${name}.${column.name}`); continue }
        if (column.hasDefault || !column.notnull && !table.primary.includes(column.name)) {
          // Sådant som skulle röja bolag B om det kom ut hos A märks även när kolumnen är frivillig.
          if (!column.hasDefault && column.type === 'text' && /^(name|title|description|note|notes|email|first_name|last_name)$/.test(column.name)) row[column.name] = `${MARK[side]}-${column.name}`
          continue
        }
        row[column.name] = plain(column, name, side, allowed)
      }
      Object.assign(row, overrides[name]?.(side, graph) ?? {})
    }
    building.delete(name)
    return pair
  }
  for (const name of owned) build(name)

  await db.exec('set session_replication_role = replica')
  for (const [name, pair] of graph.rows) {
    const restore: { name: string; def: string }[] = []
    for (const side of ['A', 'B'] as const) {
      const row = pair[side]
      const columns = Object.keys(row).filter(column => row[column] !== undefined)
      const types = new Map(tables.get(name)!.columns.map(column => [column.name, column.type]))
      const values = columns.map(column => {
        const value = row[column]
        return value !== null && typeof value === 'object' && !Buffer.isBuffer(value) && types.get(column)!.startsWith('json') ? JSON.stringify(value) : value
      })
      const sql = `insert into ${name}(${columns.map(column => `"${column}"`).join(',')}) values (${columns.map((_, index) => `$${index + 1}`).join(',')}) returning *`
      for (let attempt = 0; ; attempt += 1) {
        try { pair[side] = (await db.query<Row>(sql, values)).rows[0]; break } catch (error) {
          const failure = error as { code?: string; constraint?: string; message: string }
          if (failure.code !== '23514' || !failure.constraint || attempt > 40) {
            if (overrides[name]) throw new Error(`Provraden ${name}: ${failure.message}`)
            graph.skipped.push(`${name}: ${failure.message}`)
            graph.rows.delete(name)
            break
          }
          const def = (await db.query<{ def: string }>(`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid=$1::regclass and conname=$2`, [name, failure.constraint])).rows[0].def
          await db.exec(`alter table ${name} drop constraint "${failure.constraint}"`)
          restore.push({ name: failure.constraint, def })
        }
      }
      if (!graph.rows.has(name)) { await db.query(`delete from ${name}`); break }
    }
    for (const constraint of restore) {
      await db.exec(`alter table ${name} add constraint "${constraint.name}" ${constraint.def.replace(/ NOT VALID$/, '')} not valid`)
      graph.relaxed.push(`${name}.${constraint.name}`)
    }
  }
  await db.exec('set session_replication_role = origin')
  return graph
}
