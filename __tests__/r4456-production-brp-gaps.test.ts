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
