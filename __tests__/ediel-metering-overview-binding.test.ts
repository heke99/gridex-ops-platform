import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { APPROVER, GRIDEX, approveFully, seed, uid } from './helpers/newBusinessGateDatabase'
import { ACTOR_SETTING, FINGERPRINT, PRODAT_ROUTE, UTILTS_ROUTE, createProductionActivationDatabase } from './helpers/productionActivationDatabase'

const service = uid(622)
let db: PGlite

beforeAll(async () => {
  db = await createProductionActivationDatabase()
  await applyForwardMigration(db, '20270120680680_metering_overview_requires_binding')
  await applyForwardMigration(db, '20270120680681_metering_overview_sender_id')
  await seed(db, `
    insert into ediel_actor_settings(id,company_id,environment,actor_name,role,actor_role,ediel_id,actor_ediel_id,is_active)
      values ('${service}','${GRIDEX}','production','Energitjänst','energy_service_company','energy_service_company','54321','54321',true);
    update ediel_route_profiles set application_reference=null where id='${UTILTS_ROUTE}'`)
  await approveFully(db, [GRIDEX], 'UTILTS')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })

type Capability = { actorRole: string; messageFamily: string; ready: boolean; missing: string[]; routes: { id: string }[] }
async function checkRoutes(expectedRole?: 'supplier' | 'esco') {
  const { rows } = await db.query<{ options: { capabilities: Capability[] } }>(
    'select public.ediel_production_activation_options_v1($1,$2,$3) as options', [APPROVER, GRIDEX, FINGERPRINT])
  const all = rows[0].options.capabilities
  expect(all.find(c => c.messageFamily === 'PRODAT' && c.actorRole === 'supplier')?.routes.map(r => r.id)).toEqual([PRODAT_ROUTE])
  const metering = all.filter(c => c.messageFamily === 'UTILTS')
  expect(metering.map(c => c.actorRole).sort()).toEqual(['esco', 'supplier'])
  for (const route of metering) {
    if (route.actorRole === expectedRole) {
      expect(route.routes.map(r => r.id)).toEqual([UTILTS_ROUTE])
      expect(route.missing).not.toContain('production_route_missing')
      if (expectedRole === 'supplier') expect(route.ready).toBe(true)
    } else {
      expect(route.routes).toEqual([])
      expect(route.ready).toBe(false)
      expect(route.missing).toContain('production_route_missing')
    }
  }
}

it.each([
  ['utan bindning', 'actor_setting_id=null'],
  ['med enbart en äldre kopia', `actor_setting_id=null,metadata='{"actor_setting_id":"${ACTOR_SETTING}"}'`],
  ['med bara en meddelandereferens', `actor_setting_id=null,application_reference='23-DDQ-E66-T'`],
  ['med en profil från ett annat bolag', `actor_setting_id='${uid(203)}'`],
  ['med en testprofil', `actor_setting_id='${uid(202)}'`],
  ['med olika avsändare', `metadata='{"sender_settings_id":"${service}"}'`],
  ['med motstridig äldre kopia', `metadata='{"actor_setting_id":"${service}"}'`],
])('översikten stänger mätvärdesvägen för båda rollerna %s', async (_, change) => {
  await seed(db, `update ediel_route_profiles set ${change} where id='${UTILTS_ROUTE}'`)
  await checkRoutes()
})

it.each(['is_active=false', 'valid_from=current_date+1', 'valid_to=current_date-1',
  "actor_ediel_id='54322', ediel_id='54322'"])(
  'en profil som inte gäller räknas inte (%s)', async change => {
    await seed(db, `update ediel_actor_settings set ${change} where id='${ACTOR_SETTING}'`)
    await checkRoutes()
  })

it('databasen avvisar en aktiv profil med två olika nummer', async () => {
  await expect(db.exec(`update ediel_actor_settings set ediel_id='54322' where id='${ACTOR_SETTING}'`))
    .rejects.toMatchObject({ code: '23514', constraint: 'ediel_active_production_id_consistent' })
})

it('räknar endast den bundna rollen vid direkt eller äldre bindning', async () => {
  await checkRoutes('supplier')
  await seed(db, `update ediel_route_profiles set actor_setting_id='${service}' where id='${UTILTS_ROUTE}'`)
  await checkRoutes('esco')
  await seed(db, `update ediel_route_profiles set actor_setting_id=null,metadata='{"sender_settings_id":"${ACTOR_SETTING}"}'
    where id='${UTILTS_ROUTE}'`)
  await checkRoutes('supplier')
})
