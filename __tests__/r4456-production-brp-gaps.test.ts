// r4456: NY.53, NY.60, PB.03, PB.04
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import {
  A, B, BRP, GRID, OTHER_BRP, OTHER_GRID, approvedBrp, createRegisteredSupplyDatabase,
  must, registerBrp, reviewBrp, revokeBrp, stockholmDay,
} from './helpers/registeredSupplyBasisFixture'

const own = '26700000-0000-4000-8000-000000003000'
const production = { environment: 'production', direction: 'production' }
let db: PGlite
beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20261229100000_ediel_production_company_settings')
  await applyForwardMigration(db, '20270120000004_production_brp_gaps')
  await applyForwardMigration(db, '20270120000005_production_brp_read_only')
  await db.exec(`set session_replication_role=replica;
    insert into public.companies(id,name,status) values('${own}','Egen elhandel','active');
    insert into public.customer_contracts(company_id,customer_id,status,grid_area_code_used)
    values ('${own}',gen_random_uuid(),'signed','${GRID.area}');
    set session_replication_role=origin`)
}, 180_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

async function gaps(company: string, offer = false) {
  const fn = offer ? 'gridex_production_settings.production_offer_gaps_v1($1,current_date)' : 'public.ediel_production_supply_start_gaps_v1($1)'
  const rows = await db.query<{ gaps: Array<{ code: string; gridArea?: string }> }>(`select ${fn} gaps`, [company])
  return rows.rows[0].gaps.filter(g => g.code.startsWith('production_brp')).map(g => g.gridArea)
}

it('requires independent approval for the right company, then closes the gap only until revocation', async () => {
  const pending = await must(registerBrp(db, A, production))
  for (const company of [A.company, B.company, own]) expect(await gaps(company)).toEqual([GRID.area])
  await must(reviewBrp(db, A, pending))
  expect(await gaps(A.company)).toEqual([])
  expect(await gaps(A.company, true)).toEqual([])
  for (const company of [B.company, own]) expect(await gaps(company)).toEqual([GRID.area])
  await approvedBrp(db, B, { ...production, brpEdielId: OTHER_BRP.ediel })
  await revokeBrp(db, A, pending.registrationId)
  expect(await gaps(A.company)).toEqual([GRID.area])
  expect(await gaps(B.company)).toEqual([])
  expect(await gaps(own)).toEqual([GRID.area])
})

it('requires the production direction in the live register and resolves each area separately', async () => {
  await approvedBrp(db, A, { environment: 'production', direction: 'consumption' })
  await approvedBrp(db, A, { environment: 'test', direction: 'production' })
  expect(await gaps(A.company)).toEqual([GRID.area])
  await db.exec(`set local session_replication_role=replica;
    insert into public.customer_contracts(company_id,customer_id,status,grid_area_code_used)
    values ('${A.company}','${A.customer}','signed','${OTHER_GRID.area}');
    set local session_replication_role=origin`)
  await approvedBrp(db, A, production)
  expect(await gaps(A.company)).toEqual([OTHER_GRID.area])
  await approvedBrp(db, A, { ...production, gridAreaCode: OTHER_GRID.area, dsoEdielId: OTHER_GRID.ediel })
  expect(await gaps(A.company)).toEqual([])
})

it('rejects a future or expired registration', async () => {
  await approvedBrp(db, A, { ...production, validFrom: stockholmDay(2) })
  await approvedBrp(db, B, { ...production, validThrough: stockholmDay(-1) })
  for (const company of [A.company, B.company]) expect(await gaps(company)).toEqual([GRID.area])
})

it('requires the approved market actor to remain verified', async () => {
  await approvedBrp(db, A, production)
  expect(await gaps(A.company)).toEqual([])
  await db.exec(`set local session_replication_role=replica;
    update public.platform_actor_identifiers set is_verified=false where actor_id='${BRP.actor}';
    set local session_replication_role=origin`)
  expect(await gaps(A.company)).toEqual([GRID.area])
})

it('keeps a known network owner conflict blocked even when both actors exist', async () => {
  await approvedBrp(db, A, { ...production, dsoEdielId: OTHER_GRID.ediel })
  expect(await gaps(A.company)).toEqual([GRID.area])
})

it.each(['start','settings','offer','internal'] as const)('läser ett godkänt produktionsansvar i en skrivskyddad transaktion (%s)', async read => {
  await approvedBrp(db, A, production)
  await db.exec('set transaction read only')
  expect((await db.query<{ro:string}>("select current_setting('transaction_read_only') ro")).rows[0].ro).toBe('on')
  if (read === 'internal') {
    const row = (await db.query<{brp: unknown; offer: unknown[] }>(`select
      gridex_production_settings.production_brp_gaps_v1($1) brp,
      gridex_production_settings.production_offer_gaps_v1($1,current_date) offer`, [A.company])).rows[0]
    expect(row.brp).toEqual([])
    expect(row.offer).not.toContainEqual(expect.objectContaining({code:'production_brp_undecided'}))
    return
  }
  await db.exec('set local role service_role')
  if (read === 'start') {
    expect(await gaps(A.company)).toEqual([])
    for (const company of [B.company, own]) expect(await gaps(company)).toEqual([GRID.area])
  } else if (read === 'settings') {
    const result = await db.query<{settings:{supplyStartGaps:unknown[]; offerGaps:unknown[]}}>(
      'select public.ediel_read_production_settings_v1($1,$2) settings',[A.company,A.registrar])
    for (const gaps of [result.rows[0].settings.supplyStartGaps,result.rows[0].settings.offerGaps])
      expect(gaps).not.toContainEqual(expect.objectContaining({code:'production_brp_undecided'}))
  } else {
    expect((await db.query<{open:boolean}>('select public.ediel_production_offer_open_v1($1) open',[A.company])).rows[0].open).toBe(false)
  }
})

it('behåller skrivvägens radlås och gör ingen läskopia åtkomlig för klienter', async () => {
  await approvedBrp(db, A, production)
  const checks = await db.query<{private:boolean}>(`select bool_and(not has_function_privilege(r, f.oid, 'execute')) as private
    from pg_proc f cross join unnest(array['anon','authenticated','service_role']) r
    where f.pronamespace='gridex_production_settings'::regnamespace
      and f.proname in ('read_registry_basis_v1','read_registered_brp_v1') group by f.oid`)
  expect(checks.rows).toEqual([{private:true},{private:true}])
  await db.exec('set transaction read only')
  await expect(db.query(`select gridex_brp_changes.registered_brp_v1(
    $1,'production',$2,$3,'production',statement_timestamp())`,[A.company,GRID.ediel,GRID.area]))
    .rejects.toMatchObject({code:'25006'})
})

it('avvisar ett återkallat ansvar och en ändrad aktör även i skrivskyddat läge', async () => {
  const grant = await approvedBrp(db, A, production)
  await approvedBrp(db, B, { ...production, brpEdielId: OTHER_BRP.ediel })
  await revokeBrp(db, A, grant.registrationId)
  await db.exec(`set local session_replication_role=replica;
    update public.platform_actor_identifiers set is_verified=false where actor_id='${OTHER_BRP.actor}';
    set local session_replication_role=origin;
    set transaction read only; set local role service_role`)
  for (const company of [A.company, B.company, own]) expect(await gaps(company)).toEqual([GRID.area])
})
