// r4456: SV.03, TR.11, TR.12, TR.14, NY.55
// Fyra av certifikatens migreringar har lägre nummer än 20261228600000, som körs i drift före dem. I en ren omspelning körs de
// i nummerordning. Slutläget ska bli detsamma. Båda ordningarna körs i PGlite från schemat före hela kedjan.
import { readdirSync, readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'

const BEFORE_THE_CHAIN = '2b32d0b18'
/** De här hade redan körts i drift när certifikatens migreringar kom. */
const ALREADY_RUN = ['20261226200000', '20261226300000', '20261226400000', '20261226410000', '20261226500000', '20261226600000', '20261226900000', '20261227600000', '20261227900000', '20261228200000', '20261228600000']
const LATER = ['20261226700000', '20261226800000', '20261227100000', '20261228100000', '20261228300000', '20261228400000', '20261228500000', '20261228700000', '20261228800000', '20261228900000', '20261228950000']
const ORDERS = { omspelning: [...ALREADY_RUN, ...LATER].sort(), drift: [...ALREADY_RUN, ...LATER] }
const files = readdirSync('supabase/migrations')
const databases = {} as Record<keyof typeof ORDERS, PGlite>

beforeAll(async () => {
  await Promise.all((Object.keys(ORDERS) as Array<keyof typeof ORDERS>).map(async name => {
    const db = databases[name] = await createFullCanonicalDatabase(BEFORE_THE_CHAIN)
    await prepareServiceRole(db)
    for (const number of ORDERS[name]) {
      const file = files.find(candidate => candidate.startsWith(number))
      if (!file) throw new Error(`${number} saknas`)
      await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8')).catch((error: Error) => { throw new Error(`${name} ${file}: ${error.message}`) })
    }
  }))
}, 300_000)
afterAll(async () => { for (const db of Object.values(databases)) await db.close() })

const OWN = "n.nspname !~ '^(pg_|information_schema)'"
const STATE = {
  funktioner: `select p.oid::regprocedure::text as name, p.proowner::regrole::text as owner, pg_get_functiondef(p.oid) as body, (select array_agg(a::text order by a::text) from unnest(p.proacl) a) as acl
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind='f' and ${OWN} order by 1`,
  tabeller: `select c.oid::regclass::text as name, c.relowner::regrole::text as owner, c.relrowsecurity, c.relforcerowsecurity, (select array_agg(a::text order by a::text) from unnest(c.relacl) a) as acl,
    (select array_agg(format('%s %s %s %s %s',a.attname,(select array_agg(g::text order by g::text) from unnest(a.attacl) g),format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) order by a.attname)
     from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) as columns
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m','S') and ${OWN} order by 1`,
  scheman: `select nspname, nspowner::regrole::text as owner, (select array_agg(a::text order by a::text) from unnest(nspacl) a) as acl from pg_namespace n where ${OWN} order by 1`,
  radantal: `select c.oid::regclass::text as name, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %s', c.oid::regclass), false, true, '')))[1]::text as rows
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and ${OWN} order by 1`,
  villkor: `select conrelid::regclass::text as name, conname, pg_get_constraintdef(c.oid) as body from pg_constraint c join pg_namespace n on n.oid=c.connamespace where ${OWN} order by 1,2,3`,
  index: `select indexdef from pg_indexes where schemaname !~ '^(pg_|information_schema)' order by 1`,
  vyer: `select c.oid::regclass::text as name, pg_get_viewdef(c.oid) as body from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('v','m') and ${OWN} order by 1`,
  utlosare: `select pg_get_triggerdef(t.oid) as body, t.tgenabled from pg_trigger t where not t.tgisinternal order by 1`,
  regler: `select schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check from pg_policies order by 1,2,3`,
}
it('de fyra migreringarna körs före 20261228600000 i en omspelning och efter i drift', () => {
  const at = (name: keyof typeof ORDERS, number: string) => ORDERS[name].indexOf(number)
  for (const number of ['20261228100000', '20261228300000', '20261228400000', '20261228500000']) {
    expect(at('omspelning', number)).toBeLessThan(at('omspelning', '20261228600000')); expect(at('drift', number)).toBeGreaterThan(at('drift', '20261228600000'))
  }
})
it.each(Object.entries(STATE))('båda ordningarna ger samma %s', async (_name, sql) => {
  const replayed = (await databases.omspelning.query(sql)).rows
  expect(replayed.length).toBeGreaterThan(20)
  expect((await databases.drift.query(sql)).rows).toEqual(replayed)
})
it('kedjan har verkligen körts: larmkön, återkallelsen, bolagen och avslaget finns', async () => {
  for (const db of Object.values(databases)) expect((await db.query(`select to_regprocedure(f) is not null as found from unnest(array['gridex_certificate_trust.certificate_alarms_v1()',
    'gridex_certificate_trust.crl_alarms_v1()','public.gridex_certificate_affected_companies_v1(uuid)']) f union all select exists(select from pg_proc where proname='gridex_ediel_source_decided_without_zero_rule_v1')
    union all select exists(select from pg_proc where proname='recipient_revocation_listed_v1')`)).rows).toEqual(Array.from({ length: 5 }, () => ({ found: true })))
})
