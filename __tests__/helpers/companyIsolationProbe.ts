// Provar en databasfunktion som bolag A med id från bolag B. Varje anrop rullas tillbaka
// innan nästa görs. Utfallet är felkod, feltext, svar och alla rader som ändrats.
import type { PGlite } from '@electric-sql/pglite'
import { COLLEAGUE, COMPANY, MARK, MEMBER, PLATFORM_ADMIN, type Row, type SeedGraph, type Side } from './twoCompanySeedGraph'

export const UNKNOWN_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
export const SESSION = { A: 'a5e55105-0000-4000-8000-000000000001', B: 'b5e55105-0000-4000-8000-000000000001' } as const
export const COMPANY_ARGUMENT = /^(p_company_id|p_company|c|p_provider_company_id|p_outbox_company_id)$/
export const ACTOR_ARGUMENT = /^(p_actor|p_actor_user_id|p_actor_id|p_confirmed_by|p_writer)$/
export type Role = 'authenticated' | 'service_role'
/** Ett id eller en nyckel ur en provrad. Provet byter en i taget mot B:s värde och mot ett okänt värde. */
export type Pick = (table: string, column?: string) => unknown
export type Case = {
  as?: Role
  /** Vem som anges som handläggare när funktionen tar emot en sådan. */
  actor?: 'member' | 'colleague' | 'platform'
  args?: (pick: Pick, graph: SeedGraph) => Row
  /** Läget före anropet, lika för alla körningar av fallet. */
  prepare?: (graph: SeedGraph) => string
}
export type Signature = { name: string; names: string[]; types: string[]; returnsSet: boolean; authenticated: boolean; service: boolean }
export type Outcome = { error: string | null; result: string; writes: string[]; touchedB: string[]; leaked: boolean }

export function outcomeKey(outcome: Outcome) { return JSON.stringify([outcome.error, outcome.result, outcome.writes]) }
export function isEmpty(outcome: Outcome) {
  return outcome.writes.length === 0 && (outcome.error !== null || /^\{("[^"]+": ?\[\](, ?)?)+\}$/.test(outcome.result) || /"(?:applied|ok)": false/.test(outcome.result) || /^(null|false|0|\[\]|\{\}|\[null\]|""|\[(\{("[^"]+":(null|0|false),?)+\},?)*\])$/.test(outcome.result))
}

export class IsolationProbe {
  private baseline = new Map<string, string[]>()
  private prepared = new Map<string, string[]>()
  private constructor(private db: PGlite, private graph: SeedGraph, private seedIds: Set<string>) {}

  static async create(db: PGlite, graph: SeedGraph) {
    const ids = new Set<string>([UNKNOWN_ID, PLATFORM_ADMIN, ...Object.values(COMPANY), ...Object.values(MEMBER), ...Object.values(COLLEAGUE)])
    for (const pair of graph.rows.values()) for (const side of ['A', 'B'] as const) {
      for (const id of JSON.stringify(pair[side]).match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) ?? []) ids.add(id)
    }
    await db.exec('alter role service_role with bypassrls')
    return new IsolationProbe(db, graph, ids)
  }

  private normalize(text: string, probed: string[]) {
    let normalized = text
    for (const value of probed) if (value.length > 3) normalized = normalized.replaceAll(value, '<prövat>')
    return normalized
      .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, id => this.seedIds.has(id) ? id : '<nytt id>')
      .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d(?::?\d\d)?)?/g, '<tid>')
      .replace(/\b[0-9a-f]{64}\b/g, '<kontrollsumma>')
      .replace(/"(xid|xact|transaction_id|created_xid|txid)": ?"?\d+"?/g, '"$1":<tx>')
  }

  private async rowsOf(table: string) {
    return (await this.db.query<{ row: string }>(`select to_jsonb(t)::text as row from ${table} t order by 1`)).rows.map(item => item.row)
  }

  async signatures(names: readonly string[]): Promise<Signature[]> {
    return (await this.db.query<Signature>(`select proname as name, coalesce(proargnames,'{}')::text[] as names, proargtypes::regtype[]::text[] as types,
      proretset as "returnsSet", has_function_privilege('authenticated',oid,'execute') as authenticated, has_function_privilege('service_role',oid,'execute') as service
      from pg_proc where pronamespace='public'::regnamespace and prokind='f' and prorettype not in ('trigger'::regtype,'event_trigger'::regtype)
        and (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('service_role',oid,'execute'))
        and proname=any($1::text[]) order by proname, oid::regprocedure::text`, [[...names]])).rows
      .map(row => ({ ...row, names: row.names.slice(0, row.types.length) }))
  }

  /** Ett anrop som bolag A. */
  async call(signature: Signature, role: Role, args: Row, probed: unknown[]): Promise<Outcome> {
    const keys = Object.keys(args)
    const type = (key: string) => {
      const index = signature.names.indexOf(key)
      if (index < 0) throw new Error(`${signature.name} har inget argument ${key}`)
      return signature.types[index]
    }
    const values = keys.map(key => {
      const value = args[key]
      if (type(key) === 'bytea' && value instanceof Uint8Array) return value
      return value !== null && typeof value === 'object' && !type(key).endsWith('[]') ? JSON.stringify(value) : value ?? null
    })
    const expression = keys.map((key, index) => /^[a-z_]+$/.test(type(key)) && this.graph.rows.has(`public.${type(key)}`)
      ? `${key} => jsonb_populate_record(null::public.${type(key)}, $${index + 1}::text::jsonb)`
      : `${key} => $${index + 1}::${type(key)}`).join(', ')
    const known = probed.map(String)
    const claims = role === 'service_role' ? { role } : { role, sub: MEMBER.A, aud: 'authenticated', aal: 'aal2', session_id: SESSION.A }
    const outcome: Outcome = { error: null, result: 'null', writes: [], touchedB: [], leaked: false }
    let raw = ''
    await this.db.exec('savepoint prov')
    try {
      // nextval rullas inte tillbaka av provets savepoint. Börja på samma
      // lediga journalnummer så även radens id kan jämföras oförändrat.
      await this.db.exec(`select setval('gridex_correction_process.facts_id_seq', coalesce(max(id), 0) + 1, false)
        from gridex_correction_process.facts`)
      const before = await this.counters()
      await this.db.query(`select set_config('request.jwt.claims',$1,true),set_config('row_security','on',true)`, [JSON.stringify(claims)])
      await this.db.exec(`set local role ${role}`)
      const rows = (await this.db.query<{ result: string | null }>(signature.returnsSet
        ? `select coalesce(jsonb_agg(to_jsonb(r)),'[]')::text as result from public.${signature.name}(${expression}) r`
        : `select to_jsonb(public.${signature.name}(${expression}))::text as result`, values)).rows
      raw = rows[0]?.result ?? 'null'
      outcome.result = this.normalize(raw, known)
      await this.db.exec('reset role')
      for (const [table, count] of await this.counters()) {
        if (before.get(table) === count) continue
        const old = this.prepared.get(table) ?? this.baselineOf(table)
        const rowsNow = await this.rowsOf(table)
        const oldSet = new Set(old), newSet = new Set(rowsNow)
        for (const [mark, row] of [...old.filter(row => !newSet.has(row)).map(row => ['-', row]), ...rowsNow.filter(row => !oldSet.has(row)).map(row => ['+', row])]) {
          const own = this.belongsToB(row, known)
          if (own) outcome.touchedB.push(`${mark}${table}`)
          outcome.writes.push(`${mark}${table} ${this.normalize(row, known)}`)
          if (mark === '+') raw += row
        }
      }
      outcome.writes.sort()
    } catch (error) {
      const failure = error as { code?: string; message?: string; detail?: string; hint?: string }
      raw = `${failure.message} ${failure.detail ?? ''} ${failure.hint ?? ''}`
      outcome.error = this.normalize(`${failure.code ?? 'XX000'} ${raw}`, known)
      outcome.writes = []; outcome.touchedB = []; outcome.result = 'null'
    } finally {
      await this.db.exec('rollback to savepoint prov')
    }
    const visible = known.reduce((text, value) => value.length > 3 ? text.replaceAll(value, '') : text, raw)
    outcome.leaked = visible.includes(MARK.B) || visible.includes(COMPANY.B) || [...visible.matchAll(/\bb[0-9a-f]{7}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)].some(([id]) => this.seedIds.has(id))
    return outcome
  }

  private belongsToB(row: string, probed: string[]) {
    const parsed = JSON.parse(row) as Row
    if ('company_id' in parsed && parsed.company_id !== null) return parsed.company_id === COMPANY.B
    return !probed.includes(COMPANY.B) && row.includes(MARK.B) || Object.values(parsed).some(value => value === COMPANY.B)
      || typeof parsed.id === 'string' && parsed.id.startsWith('b') && this.seedIds.has(parsed.id)
  }

  private baselineOf(table: string) {
    const found = this.baseline.get(table)
    if (!found) throw new Error(`Utgångsläget för ${table} saknas`)
    return found
  }
  async captureBaseline() {
    const tables = (await this.db.query<{ name: string }>(`select n.nspname||'.'||c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where c.relkind='r' and (n.nspname='public' or n.nspname in ('auth','storage','vault') or n.nspname like 'gridex\\_%')`)).rows
    for (const { name } of tables) this.baseline.set(name, await this.rowsOf(name))
  }

  private async counters() {
    return new Map((await this.db.query<{ name: string; count: string }>(`select schemaname||'.'||relname as name, (n_tup_ins+n_tup_upd+n_tup_del)::text as count
      from pg_stat_xact_all_tables where n_tup_ins+n_tup_upd+n_tup_del>0 and schemaname not like 'pg\\_%'`)).rows.map(row => [row.name, row.count]))
  }

  /** A:s vanliga handläggare anger bolag B och B:s egna id. Gäller även funktioner som plattformens administratör får köra. */
  private async otherCompany(signature: Signature, entry: Case, role: Role, chosen: { args: Row; values: unknown[] }) {
    const company = signature.names.find(name => COMPANY_ARGUMENT.test(name))
    const hasActor = role === 'authenticated' || signature.names.some(name => ACTOR_ARGUMENT.test(name))
    if (!company || !hasActor) return null
    const actor = entry.actor === 'platform' ? signature.names.filter(name => ACTOR_ARGUMENT.test(name)).map(name => [name, MEMBER.A]) : []
    return this.call(signature, role, { ...chosen.args, ...Object.fromEntries(actor), [company]: COMPANY.B }, [...chosen.values, COMPANY.B])
  }

  /** Kör fallet med A:s egna id, med B:s id och med ett okänt id, ett byte i taget och alla på en gång. */
  async probe(signature: Signature, entry: Case, build: (pick: Pick, graph: SeedGraph) => Row, role: Role) {
    await this.db.exec('begin')
    try {
      if (entry.prepare) {
        await this.db.exec(`set local session_replication_role = replica; ${entry.prepare(this.graph)}; set local session_replication_role = origin`)
        for (const [table] of await this.counters()) this.prepared.set(table, await this.rowsOf(table))
      }
      return await this.runs(signature, entry, build, role)
    } finally {
      this.prepared.clear()
      await this.db.exec('rollback')
    }
  }

  private async runs(signature: Signature, entry: Case, build: (pick: Pick, graph: SeedGraph) => Row, role: Role) {
    const collect = (choose: (index: number) => Side | 'unknown') => {
      const labels: string[] = [], values: unknown[] = []
      const args = build((table, column = 'id') => {
        const index = labels.length
        const side = choose(index)
        const own = this.graph.value(table, 'A', column)
        if (own === undefined || own === null) throw new Error(`Provraden ${table}.${column} saknas`)
        const label = `${table}.${column}`, earlier = labels.filter(item => item.startsWith(label)).length
        labels.push(earlier ? `${label} (${earlier + 1})` : label)
        const value = side === 'unknown' ? unknownLike(own) : this.graph.value(table, side, column)
        if (side !== 'A') values.push(value)
        return value
      }, this.graph)
      return { args, labels, values }
    }
    const run = async (choose: (index: number) => Side | 'unknown') => {
      const { args, values } = collect(choose)
      return this.call(signature, role, args, values)
    }
    const { labels } = collect(() => 'A')
    const own = await this.call(signature, role, collect(() => 'A').args, [])
    const probes: { label: string; foreign: Outcome; unknown: Outcome }[] = []
    for (const [index, label] of labels.entries()) {
      probes.push({ label, foreign: await run(i => i === index ? 'B' : 'A'), unknown: await run(i => i === index ? 'unknown' : 'A') })
    }
    if (labels.length > 1) probes.push({ label: 'alla', foreign: await run(() => 'B'), unknown: await run(() => 'unknown') })
    return { own, probes, company: await this.otherCompany(signature, entry, role, collect(() => 'B')) }
  }
}

export function unknownLike(value: unknown): unknown {
  if (typeof value === 'string' && /^[0-9a-f]{8}-/.test(value)) return UNKNOWN_ID
  if (typeof value === 'string' && /^\d{18}$/.test(value)) return '735999000000000019'
  return 'OKÄNT-VÄRDE'
}
