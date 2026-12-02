// API-149: the customer events page reads each source through its keyset index and returns the same rows.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
const previous = readFileSync(new URL('../supabase/migrations/20261201120000_portal_customer_events_linked_representation.sql', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../supabase/migrations/20261201170200_portal_customer_events_page_branch_keyset.sql', import.meta.url), 'utf8')

function table(name: string) {
  const match = schema.match(new RegExp(`^CREATE TABLE public\\.${name} \\([\\s\\S]*?^\\);$`, 'm'))?.[0]
  if (!match) throw new Error(`Canonical ${name} table missing`)
  return match
}
function index(name: string) {
  const match = schema.match(new RegExp(`^CREATE INDEX ${name} [^\\n]*;$`, 'm'))?.[0]
  if (!match) throw new Error(`Canonical ${name} index missing`)
  return match
}

const company = '00000000-0000-4000-8000-000000000001'
const otherCompany = '00000000-0000-4000-8000-000000000002'
const customer = '00000000-0000-4000-8000-000000000003'
const otherCustomer = '00000000-0000-4000-8000-000000000004'
type Page = Array<{ id: string; source_rank: number; occurred_at: string }>

describe('portal_customer_events_page_v1 keyset branches (API-149)', () => {
  it('returns identical pages to the previous definition and uses both keyset indexes', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const db = new PGlite()
    try {
      await db.exec(`create role anon; create role authenticated; create role service_role;`)
      // domain_events.public_event_id defaults to extensions.gen_random_bytes since
      // 20261202060600_domain_events_public_event_id.sql; PGlite has no pgcrypto, so the
      // same deterministic-free shim as domain-events-public-event-id-sql.test.ts is used.
      await db.exec(`create schema extensions;
        create function extensions.gen_random_bytes(n int) returns bytea language sql volatile as
          $$ select substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;`)
      await db.exec(table('customer_events'))
      await db.exec(table('domain_events'))
      await db.exec(index('customer_events_portal_keyset_idx'))
      await db.exec(index('domain_events_portal_customer_keyset_idx'))
      // Deterministic data with shared timestamps across and within sources, links and foreign rows.
      await db.exec(`
        insert into public.customer_events (id, company_id, customer_id, event_type, source, occurred_at, created_at)
        select md5('c' || g)::uuid, case when g % 11 = 0 then '${otherCompany}'::uuid else '${company}'::uuid end,
               case when g % 7 = 0 then '${otherCustomer}'::uuid else '${customer}'::uuid end,
               'customer.event', 'website', timestamptz '2026-11-01' + ((g / 3) || ' minutes')::interval, now()
        from generate_series(1, 400) g;
        insert into public.domain_events (id, company_id, subject_customer_id, event_type, aggregate_type, aggregate_id, source, payload, occurred_at, created_at)
        select md5('d' || g)::uuid, case when g % 13 = 0 then '${otherCompany}'::uuid else '${company}'::uuid end,
               case when g % 5 = 0 then '${otherCustomer}'::uuid else '${customer}'::uuid end,
               'domain.event', 'customer', md5('a' || g)::uuid, 'system',
               case when g % 4 = 0 then jsonb_build_object('customer_event_id', md5('c' || g)::uuid) else '{}'::jsonb end,
               timestamptz '2026-11-01' + ((g / 3) || ' minutes')::interval, now()
        from generate_series(1, 400) g;
        analyze;
      `)
      const page = async (cursor: Page[number] | null, limit: number): Promise<Page> => (await db.query<Page[number]>(
        `select id, source_rank, occurred_at::text from public.portal_customer_events_page_v1($1, $2, $3, $4, $5, $6)`,
        [company, customer, cursor?.occurred_at ?? null, cursor?.source_rank ?? null, cursor?.id ?? null, limit],
      )).rows
      const walk = async (limit: number) => {
        const pages: Page[] = []
        let cursor: Page[number] | null = null
        for (;;) {
          const rows = await page(cursor, limit + 1)
          pages.push(rows.slice(0, limit))
          if (rows.length <= limit) return pages
          cursor = rows[limit - 1]
        }
      }
      await db.exec(previous)
      const before = { small: await walk(7), large: await walk(50) }
      await db.exec(migration)
      const after = { small: await walk(7), large: await walk(50) }

      expect(before.small.flat().length).toBeGreaterThan(100)
      expect(after.small).toEqual(before.small)
      expect(after.large).toEqual(before.large)
      // Cursor variants: equal timestamp with each source rank and a missing id.
      const tie = before.small.flat().find((row, i, all) => all[i + 1]?.occurred_at === row.occurred_at)!
      for (const rank of [0, 1, 2, 3]) {
        await db.exec(previous)
        const old = await page({ ...tie, source_rank: rank }, 30)
        await db.exec(migration)
        expect(await page({ ...tie, source_rank: rank }, 30)).toEqual(old)
      }
      // The function is not inlined (it pins search_path); explain its body with bound literals.
      const body = (sql: string) => sql.match(/as \$\$([\s\S]*?)\$\$;/)![1]
        .replace(/\bp_company_id\b/g, `'${company}'::uuid`).replace(/\bp_customer_id\b/g, `'${customer}'::uuid`)
        .replace(/\bp_cursor_occurred_at\b/g, 'null::timestamptz').replace(/\bp_cursor_source_rank\b/g, 'null::integer')
        .replace(/\bp_cursor_id\b/g, 'null::uuid').replace(/\bp_limit\b/g, '21')
      const explain = async (sql: string) => (await db.query<{ 'QUERY PLAN': string }>(`explain (costs off) ${body(sql)}`))
        .rows.map(row => row['QUERY PLAN']).join('\n')
      await db.exec('set enable_seqscan = off')
      const newPlan = await explain(migration)
      expect(newPlan).toMatch(/Index Scan using customer_events_portal_keyset_idx/)
      expect(newPlan).toMatch(/Index Scan using domain_events_portal_customer_keyset_idx/)
      // Before: the merged coalesce ordering forces a full sort of every matching row.
      expect(await explain(previous)).toMatch(/Sort Key: \(COALESCE/)
      expect(newPlan).not.toMatch(/COALESCE\(e\.occurred_at|COALESCE\(d\.occurred_at/)
    } finally {
      await db.close()
    }
  }, 60_000)
})
