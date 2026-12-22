// Finds code that runs with the caller's own rights (a trigger or a function without SECURITY DEFINER) and calls or
// reads something that caller may not use: a closed gridex_* schema, or a function without EXECUTE. PostgreSQL only
// reports that when the statement runs, so a test that runs as the table owner never sees it.
import type { PGlite } from '@electric-sql/pglite'

type Fn = { oid: number; s: string; f: string; definer: boolean; trigger: boolean; body: string; service: boolean; staff: boolean }
type Rel = { s: string; f: string; service: Record<string, boolean>; staff: Record<string, boolean> }

export async function unreachableCalls(db: PGlite): Promise<string[]> {
  const functions = (await db.query<Fn>(`select p.oid::int oid, n.nspname s, p.proname f, p.prosecdef definer, p.prorettype = 'trigger'::regtype trigger, p.prosrc body,
      has_function_privilege('service_role', p.oid, 'execute') and has_schema_privilege('service_role', n.oid, 'usage') service,
      has_function_privilege('authenticated', p.oid, 'execute') and has_schema_privilege('authenticated', n.oid, 'usage') staff
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' or n.nspname like 'gridex%'`)).rows
  const rights = (role: string) => `jsonb_build_object(${['select', 'insert', 'update', 'delete'].map(right =>
    `'${right}', has_schema_privilege('${role}', n.oid, 'usage') and (has_table_privilege('${role}', c.oid, '${right}') or has_any_column_privilege('${role}', c.oid, '${right === 'delete' ? 'select' : right}') and '${right}' <> 'delete')`).join(',')})`
  const relations = (await db.query<Rel>(`select n.nspname s, c.relname f, ${rights('service_role')} service, ${rights('authenticated')} staff
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'v', 'm', 'p') and (n.nspname = 'public' or n.nspname like 'gridex%')`)).rows
  const triggers = (await db.query<{ oid: number; service: boolean; staff: boolean }>(`select tgfoid::int oid, bool_or(has_table_privilege('service_role', tgrelid, 'insert,update,delete')) service,
      bool_or(has_table_privilege('authenticated', tgrelid, 'insert,update,delete')) staff from pg_trigger where not tgisinternal group by 1`)).rows
  const named = new Map<string, Fn[]>()
  for (const fn of functions) named.set(`${fn.s}.${fn.f}`, [...(named.get(`${fn.s}.${fn.f}`) ?? []), fn])
  const relation = new Map(relations.map(row => [`${row.s}.${row.f}`, row]))
  const fired = new Map(triggers.map(row => [row.oid, row]))
  const found = new Set<string>()
  for (const role of ['service', 'staff'] as const) {
    const todo = functions.filter(fn => !fn.definer && (fn.trigger ? fired.get(fn.oid)?.[role] : fn[role])), seen = new Set<number>()
    for (let fn = todo.pop(); fn; fn = todo.pop()) {
      if (seen.has(fn.oid)) continue
      seen.add(fn.oid)
      const body = fn.body.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''), at = `${role}: ${fn.s}.${fn.f}`
      for (const [, schema = 'public', name] of body.matchAll(/(?:\b([a-z_0-9]+)\.)?\b([a-z_0-9]+)\s*\(/g)) {
        const called = named.get(`${schema}.${name}`)
        if (!called || name === fn.f) continue
        if (!called.some(target => target[role])) found.add(`${at} -> ${schema}.${name}()`)
        else todo.push(...called.filter(target => !target.definer))
      }
      for (const [, verb, schema = 'public', name] of body.matchAll(/\b(insert\s+into|delete\s+from|from|join|update)\s+(?:only\s+)?(?:([a-z_0-9]+)\.)?([a-z_0-9]+)\b/gi)) {
        const row = relation.get(`${schema}.${name}`), right = /^insert/i.test(verb) ? 'insert' : /^delete/i.test(verb) ? 'delete' : /^update/i.test(verb) ? 'update' : 'select'
        if (row && !row[role][right]) found.add(`${at} -> ${right} ${schema}.${name}`)
      }
    }
  }
  return [...found].sort()
}
