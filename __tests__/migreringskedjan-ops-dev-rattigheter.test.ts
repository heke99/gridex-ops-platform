// Hela migreringskedjan ska gå med de rättigheter som finns i ops-dev: postgres är inte superanvändare och får inte
// köra vaktfunktioner som ägs av låsta roller. Utan det här testet syntes ett sådant fel (20261224892000) först vid utrullning.
// Kedjan byggs av helpers/kundresan/databas.ts. En migrering som nekas stoppar uppsättningen med sitt filnamn.
import { readdirSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { openJourneyDatabase, replayOrder } from './helpers/kundresan/databas'

describe('migreringskedjan går med ops-devs rättigheter', () => {
  let db: PGlite
  beforeAll(async () => { db = await openJourneyDatabase() }, 400_000)
  afterAll(async () => { await db?.close() })
  const one = async (sql: string) => (await db.query<Record<string, unknown>>(sql)).rows[0]

  it('kör varje migrering från 20261222, i filordning', () => {
    const order = replayOrder().map((file) => file.split('/').at(-1)!)
    const recent = readdirSync('supabase/migrations').filter((name) => /^\d{14}_.*\.sql$/.test(name) && name >= '20261222').sort()
    expect(order.filter((name) => /^\d{14}_/.test(name) && name >= '20261222')).toEqual(recent)
  })

  it('kör som en postgres utan superanvändarrätt, med samma rollmedlemskap som i ops-dev', async () => {
    expect(await one(`select rolsuper, rolbypassrls from pg_roles where rolname = 'postgres'`)).toEqual({ rolsuper: false, rolbypassrls: true })
    expect(await one(`select rolsuper, rolbypassrls from pg_roles where rolname = 'service_role'`)).toEqual({ rolsuper: false, rolbypassrls: true })
    // Avläst i ops-dev 2026-12-22: ägarrollen kan antas med SET ROLE, men dess rättigheter ärvs inte.
    expect(await one(`select pg_has_role('postgres', 'gridex_ediel_retention_owner', 'SET') as set, pg_has_role('postgres', 'gridex_ediel_retention_owner', 'USAGE') as usage`)).toEqual({ set: true, usage: false })
  })

  it('lämnar inga vaktfunktioner öppna för postgres efter kedjan', async () => {
    // Bara vakter i bruk: kedjan lämnar två oanvända funktioner utan trigger som inte finns i ops-dev.
    const guards = `from pg_proc p where p.pronamespace = 'gridex_ediel_retention'::regnamespace and proname like 'finance_guard_v1_%' and exists (select 1 from pg_trigger t where t.tgfoid = p.oid)`
    expect(Number((await one(`select count(*) as n ${guards}`)).n)).toBeGreaterThan(0)
    const { rows } = await db.query(`select proname ${guards} and (pg_get_userbyid(proowner) <> 'gridex_ediel_retention_owner' or has_function_privilege('postgres', p.oid, 'execute'))`)
    expect(rows).toEqual([])
  })

  it('ger en databas som plattformen själv bedömer som driftklar', async () => {
    expect(await one(`select is_ready, blocking_issues from public.platform_runtime_readiness where id`)).toEqual({ is_ready: true, blocking_issues: [] })
  })
})
