// r4456: 13.7b, NY.63, PM.10
// PostgREST kör STABLE och IMMUTABLE i en skrivskyddad transaktion. Når en sådan publik funktion ett radlås
// eller en skrivning, i vilket led som helst, svarar databasen 25006. Provet följer alla anrop i hela schemat.
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { isCaptured } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { ruleEditionBlock } from './helpers/smodeDb'

let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(ruleEditionBlock(readFileSync('supabase/migrations/20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql', 'utf8')))
  await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
  await applyPendingMigrations(db, '9')
}, 300_000)
afterAll(async () => { await db?.close() })

type Routine = { name: string; fixed: boolean; callable: boolean; body: string }
function lockingPaths(routines: Routine[]): string[] {
  const byName = Map.groupBy(routines.map(r => ({ ...r, body: r.body.replace(/'(?:[^']|'')*'|--[^\n]*/g, "''") })), r => r.name)
  // Text och kommentarer räknas inte. Beredskapskontrollerna nämner funktionsnamn utan att anropa dem.
  const writes = (r: Routine) => /\bFOR\s+(?:NO\s+KEY\s+UPDATE|KEY\s+SHARE|SHARE|UPDATE)\b|\bINSERT\s+INTO\b|\bDELETE\s+FROM\b|\bUPDATE\s+[a-z_]+\./i.test(r.body)
  const locking = new Set([...byName].filter(([, list]) => list.some(writes)).map(([name]) => name))
  const calls = (name: string) => new Set(byName.get(name)!.flatMap(r => [...r.body.matchAll(/\b([a-z_0-9]+\.[a-z_0-9]+)\s*\(/g)].map(m => m[1])).filter(called => byName.has(called)))
  return [...byName].filter(([name, list]) => name.startsWith('public.') && list.some(r => r.fixed && r.callable)).flatMap(([name]) => {
    const seen = new Set([name]), queue: string[][] = [[name]]
    for (const path of queue) {
      if (locking.has(path.at(-1)!)) return [path.join(' > ')]
      for (const next of calls(path.at(-1)!)) if (!seen.has(next)) { seen.add(next); queue.push([...path, next]) }
    }
    return []
  }).sort()
}

it('ingen publik STABLE-funktion når ett radlås eller en skrivning', async () => {
  const { rows } = await db.query<Routine>(`select n.nspname||'.'||p.proname as name, p.provolatile<>'v' as fixed, p.prosrc as body,
      has_function_privilege('service_role',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute') as callable
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='public' or n.nspname like 'gridex%') and p.prokind='f' and p.prorettype<>'trigger'::regtype
      and not exists(select from pg_depend d where d.objid=p.oid and d.deptype='e')`)
  expect(rows.length).toBeGreaterThan(1000)
  expect(lockingPaths(rows)).toEqual([])
  // Sökningen hittar ett lås två led bort.
  expect(lockingPaths([
    { name: 'public.a', fixed: true, callable: true, body: 'select gridex_x.b()' },
    { name: 'gridex_x.b', fixed: true, callable: false, body: 'select gridex_x.c()' },
    { name: 'gridex_x.c', fixed: false, callable: false, body: 'select 1 from t for share' },
  ])).toEqual(['public.a > gridex_x.b > gridex_x.c'])
}, 60_000)
