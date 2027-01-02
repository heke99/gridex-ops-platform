// Lägger tillbaka de två kropparna som de var före 20270120680703, med egna namn bredvid de nya.
// Texterna tas ur migreringen själv, så provet jämför alltid mot exakt det som byttes.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const FILE = 'supabase/migrations/20270120680703_fast_verified_grid_owner_routes.sql'
const names = ['verified_grid_owner_targets_v1', 'pending_own_changes_v1'] as const

export async function installFormerVerifiedRoutes(db: PGlite) {
  const changes = [...readFileSync(FILE, 'utf8').matchAll(/\('gridex_ediel_readiness\.(\w+)\([^)]*\)',(?:'[0-9a-f]{32}'|NULL),\s*\$a\$([\s\S]*?)\$a\$,\s*\$a\$([\s\S]*?)\$a\$\)/g)]
    .map(([, name, before, after]) => ({ name, before, after }))
  if (changes.length !== 4) throw Error('Migreringens fyra byten kunde inte läsas')
  for (const name of names) {
    const { rows: [row] } = await db.query<{ source: string }>(`select pg_get_functiondef(p.oid) source from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='gridex_ediel_readiness' and p.proname=$1`, [name])
    let source = row.source
    for (const change of changes.filter(item => item.name === name)) {
      if (source.split(change.after).length !== 2) throw Error(`Den nya texten finns inte i ${name}`)
      source = source.replace(change.after, () => change.before)
    }
    await db.exec(source.replace(`gridex_ediel_readiness.${name}(`, `gridex_ediel_readiness.former_${name}(`))
  }
}

/** Samma vägar och samma väntande ändringar före och efter, för varje godkännare, bolag och drift. */
export async function differsFromFormer(db: PGlite, actors: string[], fingerprint: string) {
  const { rows } = await db.query<{ what: string }>(`
    with asked as (select c.id company,a::uuid actor from public.companies c cross join unnest($1::text[]) a
      where gridex_ediel_readiness.actor_is_super_admin_v1(a::uuid) union all select null,null),
    now_ as (select q.*,x from asked q cross join lateral gridex_ediel_readiness.verified_grid_owner_targets_v1(q.company,q.actor,$2,null) x),
    was as (select q.*,x from asked q cross join lateral gridex_ediel_readiness.former_verified_grid_owner_targets_v1(q.company,q.actor,$2,null) x)
    select 'ny väg: '||d::text what from (select * from now_ except all select * from was) d
    union all select 'saknad väg: '||d::text from (select * from was except all select * from now_) d
    union all select 'egna ändringar: '||c.id from public.companies c
      where gridex_ediel_readiness.pending_own_changes_v1(c.id) is distinct from gridex_ediel_readiness.former_pending_own_changes_v1(c.id)`, [actors, fingerprint])
  return rows.map(row => row.what)
}
