// r4456: J03, SV.07
// Uppsägningens migrering har ett lägre nummer än 20261227600000, som redan är körd i drift. I drift körs den därför
// efter, men i en ren omspelning före. Slutresultatet ska bli detsamma, och ett klagomål i samma ögonblick som
// prövningen ska kräva en ny prövning i båda fallen. Allt körs mot hela databasen i PGlite.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { MIGRATION, SAME_DAY_MIGRATION, SWITCH_ALARM_MIGRATION } from './helpers/registeredSupplyBasisFixture'

const SAME_INSTANT = '20261227600000_complaint_block_same_instant.sql'
const ORDERS = { omspelning: [SAME_DAY_MIGRATION, SAME_INSTANT], drift: [SAME_INSTANT, SAME_DAY_MIGRATION] } as const
const id = (n: number) => `26700000-0000-4000-8000-${String(700000 + n).padStart(12, '0')}`
const [COMPANY, CUSTOMER, CONTRACT, POINT, USER, OTHER_CUSTOMER] = [1, 2, 3, 4, 5, 6].map(id)
const REVIEWED = '2027-01-05T15:00:00.000001Z'
const databases = {} as Record<keyof typeof ORDERS, PGlite>

beforeAll(async () => {
  for (const name of Object.keys(ORDERS) as Array<keyof typeof ORDERS>) {
    const db = databases[name] = await createFullCanonicalDatabase()
    await applyForwardMigration(db, MIGRATION)
    await applyForwardMigration(db, SWITCH_ALARM_MIGRATION)
    for (const file of ORDERS[name]) {
      // I drift finns redan den senare numrerade. Är uppsägningens migrering fångad i schema.sql är det slutläget som prövas.
      if (isCaptured(SAME_DAY_MIGRATION)) await applyForwardMigration(db, file)
      else await db.exec(readFileSync(`supabase/migrations/${file}`, 'utf8'))
    }
    await db.exec(`set session_replication_role = replica;
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname = 'e035_process_after_write' on conflict do nothing`)
    await db.query(`insert into public.customer_disconnection_reviews(company_id, customer_id, contract_id, metering_point_id, matter, action_on, assessed_on, source, applicable_law_reviewed, complaint, resolution, decision, created_by, created_at)
      values ($1, $2, $3, $4, 'Grund', '2027-01-05', '2027-01-05', 'syntetisk', true, 'none', 'none', 'proceed', $5, $6)`, [COMPANY, CUSTOMER, CONTRACT, POINT, USER, REVIEWED])
  }
}, 300_000)
afterAll(async () => { for (const db of Object.values(databases)) await db.close() })

const definitions = async (db: PGlite) => (await db.query(`select p.oid::regprocedure::text as name, pg_get_functiondef(p.oid) as body, p.proacl::text as acl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prokind = 'f' and (n.nspname = 'gridex_supply_rescission' or n.nspname = 'public' and p.proname ~ '(termination|rescission|complaint_block|alarm_mail)') order by 1`)).rows
const gaps = async (db: PGlite, version: 1 | 2) => (await db.query<{ gaps: string[] }>(version === 1
  ? `select public.gridex_complaint_block_gaps_v1($1, $2, $3, $4, '2027-01-05', 'Grund') as gaps`
  : `select public.gridex_complaint_block_gaps_v2($1, $2, $3, $4, '2027-01-05', '2027-01-05', 'Grund') as gaps`, [COMPANY, CUSTOMER, CONTRACT, POINT])).rows[0].gaps

it('båda ordningarna ger samma funktioner och rättigheter', async () => {
  const replayed = await definitions(databases.omspelning)
  expect(replayed.length).toBeGreaterThan(30)
  expect(await definitions(databases.drift)).toEqual(replayed)
})

describe.each(Object.keys(ORDERS) as Array<keyof typeof ORDERS>)('i ordningen för %s', name => {
  const changes: Array<[string, string, (at: string) => [string, unknown[]]]> = [
    ['ett ärende', 'kundarende_efter_provning', at => [`insert into public.customer_cases(company_id, customer_id, title, status, created_at, updated_at) values ($1, $2, 'Klagomål', 'open', $3, $3)`, [COMPANY, CUSTOMER, at]]],
    ['en händelse i ett ärende', 'kundarende_efter_provning', at => [`insert into public.customer_case_events(company_id, customer_id, customer_case_id, event_type, message, created_at) values ($1, $2, $1, 'note', 'syntetisk', $3)`, [COMPANY, CUSTOMER, at]]],
    ['en betald faktura', 'betalningsstatus_andrad_efter_provning', at => [`insert into public.customer_invoices(company_id, customer_id, customer_contract_id, status, updated_at, invoice_reference, source_system) values ($1, $2, $4, 'paid', $3, 'SYN-1', 'invoice_price_series_test_v1')`, [COMPANY, CUSTOMER, at, CONTRACT]]],
  ]
  it.each(changes)('%s i samma ögonblick eller senare kräver en ny prövning, men inte en från före', async (_label, gap, insert) => {
    const db = databases[name]
    for (const [at, expected] of [['2027-01-05T15:00:00Z', []], [REVIEWED, [gap]], ['2027-01-05T15:00:00.000002Z', [gap]]] as const) {
      await db.exec('begin')
      try {
        await db.query(...insert(at))
        expect(await gaps(db, 1), `v1 ${at}`).toEqual(expected)
        expect(await gaps(db, 2), `v2 ${at}`).toEqual(expected)
      } finally { await db.exec('rollback') }
    }
  })
  it('en annan kunds ärende påverkar inte', async () => {
    const db = databases[name]
    await db.exec('begin')
    try {
      await db.query(`insert into public.customer_cases(company_id, customer_id, title, status, created_at, updated_at) values ($1, $2, 'Klagomål', 'open', $3, $3)`, [COMPANY, OTHER_CUSTOMER, REVIEWED])
      expect(await gaps(db, 1)).toEqual([]); expect(await gaps(db, 2)).toEqual([])
    } finally { await db.exec('rollback') }
  })
})
