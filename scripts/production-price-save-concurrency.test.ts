// Run with --config scripts/production-price-save-concurrency.config.ts.
// LocalCluster only opens a private Unix socket in a new, empty database.
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { FixtureDatabase, LocalCluster, locked } from './helpers/localConcurrency'
import { CLIENT_A, CLIENT_B, REGISTRAR, createNewBusinessDatabase, seed, uid } from '../__tests__/helpers/newBusinessGateDatabase'
import { applyForwardMigration } from '../__tests__/helpers/forwardMigration'
import { prepareSigning } from '../__tests__/helpers/signableContractFixture'

type Client = Awaited<ReturnType<LocalCluster['connect']>>
const cluster = new LocalCluster()
let owner: Client, editor: Client, settings: Client

vi.mock('@electric-sql/pglite', () => ({
  PGlite: class {
    constructor() { return new FixtureDatabase(owner) }
  },
}))

const model = {
  kind: 'quarter_hour', name: 'Kvart', adjustmentOrePerKwh: '-2.5', monthlyFeeSekExVat: '0',
  negativePrice: 'floor_zero', sharedUnusedCompensated: false,
}

beforeAll(async () => {
  owner = await cluster.start()
  const db = await createNewBusinessDatabase()
  await prepareSigning(db)
  await applyForwardMigration(db, '20270120679206_production_offer_price_at_save')
  await seed(db, `insert into gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
    values ('${CLIENT_A}',true,current_date-1,'Lokalt test','${REGISTRAR}'), ('${CLIENT_B}',true,current_date-1,'Lokalt test','${REGISTRAR}');`)
  editor = await cluster.connect()
  settings = await cluster.connect()
  for (const client of [editor, settings]) {
    await client.query(`select set_config('request.jwt.claims','{"role":"service_role"}',false); set role service_role`)
  }
})
afterAll(() => cluster.stop())

const saveTerms = async (company: string, from = '2001-01-01') => {
  const change = { validFrom: from, noticeScope: 'none', termsText: 'Syntetiska villkor', priceModel: model }
  const { rows } = await settings.query<{ id: string }>(
    "select public.ediel_save_production_terms_v1($1,$2,'production_contract',$3)->>'id' as id",
    [company, REGISTRAR, JSON.stringify(change)],
  )
  return rows[0].id
}

// The admin/PGlite test saves a full offer. This test ends at the ordinary
// v2 not-found response for a nonexistent draft, proving precisely when v3
// passed the production check without creating or changing any contract.
const tryEdit = async (company: string, version?: string) => {
  const production = version
    ? { enabled: true, price_model: model, price_model_version_id: version }
    : { enabled: true, compensation_ore_per_kwh: 72.5 }
  const pricing = { energy_direction: 'production', production, snapshot_schema: 'gridex_contract_pricing_v6_selection',
    price_options: [{}], commercial_components: [], invoice_delivery_methods: ['email'] }
  const { rows } = await editor.query<{ code: string }>(
    "select public.gridex_upsert_internal_contract_offer_v3($1,$2,'{}'::jsonb,$3,$4)->>'code' as code",
    [company, uid(998), JSON.stringify(pricing), REGISTRAR],
  )
  return rows[0].code
}

it('serializes a selected company model with publication and closure, including a change during the actual save', async () => {
  const a = await saveTerms(CLIENT_A), b = await saveTerms(CLIENT_B)
  const pid = async (client: Client) => (await client.query<{ id: number }>('select pg_backend_pid() as id')).rows[0].id
  const writer = await pid(settings), reader = await pid(editor)
  expect(writer).not.toBe(reader)
  const blocked = async () => {
    for (let i = 0; i < 100; i++) {
      const probe = await owner.query<{ waiting: boolean }>('select $1::int = any(pg_blocking_pids($2::int)) as waiting', [writer, reader])
      if (probe.rows[0].waiting) return
      await sleep(20)
    }
    throw new Error('The offer command did not wait for the settings writer')
  }
  const observe = (version: string) => tryEdit(CLIENT_A, version).catch((error: unknown) => error)
  const changed = { code: '23514', message: 'production_price_version_changed' }
  await editor.query('begin')
  expect(await tryEdit(CLIENT_A, a)).toBe('contract_not_found')
  await locked(settings, () => saveTerms(CLIENT_A))
  await editor.query('commit')

  await settings.query('begin')
  const updated = await saveTerms(CLIENT_A)
  expect(updated).not.toBe(a)
  expect(await tryEdit(CLIENT_A)).toBe('contract_not_found')
  expect(await tryEdit(CLIENT_B, b)).toBe('contract_not_found')
  const stale = observe(a)
  await blocked()
  await settings.query('commit')
  expect(await stale).toMatchObject(changed)
  expect(await tryEdit(CLIENT_A, updated)).toBe('contract_not_found')

  await settings.query('begin')
  const future = await saveTerms(CLIENT_A, '2200-01-01')
  const preserved = observe(updated)
  await blocked()
  await settings.query('rollback')
  expect(await preserved).toBe('contract_not_found')
  expect(await observe(future)).toMatchObject(changed)

  await settings.query('begin')
  const { rows } = await owner.query<{ counts: unknown }>(
    "select gridex_production_settings.production_shutdown_check_v1($1)->'counts' as counts", [CLIENT_A])
  await settings.query(`select public.ediel_set_production_offer_v1(
    $1,$2,false,current_date-1,null,'Stängning i lokalt prov',$3)`, [CLIENT_A, REGISTRAR, JSON.stringify(rows[0].counts)])
  const closing = observe(updated)
  await blocked()
  await settings.query('commit')
  expect(await closing).toMatchObject({ code: '23514', message: 'production_offers_closed' })
  expect(await tryEdit(CLIENT_B, b)).toBe('contract_not_found')
})
