// Ägarbeslut: bolagets val av balansansvarig räcker, utan dokument och utan en andra person.
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration, isCaptured } from './helpers/forwardMigration'
import { A, B, BRP, OTHER_BRP, GRID, call, must, approvedBrp, brpFieldSource, createRegisteredSupplyDatabase,
  marketMidnight, seedRunningSupply, stockholmDay, type Tenant } from './helpers/registeredSupplyBasisFixture'

const MIGRATION = '20270120680636_chosen_balance_responsible.sql'
let db: PGlite
const settings = (t: Tenant, brp: string) => `insert into public.ediel_brp_settings(company_id,environment,brp_ediel_id,brp_name,is_default,created_by,updated_by,updated_at)
  values ('${t.company}','test','${brp}','Syntetisk balansansvarig',true,'${t.registrar}','${t.registrar}',now())`

beforeAll(async () => {
  db = await createRegisteredSupplyDatabase()
  await applyForwardMigration(db, '20270120679287_company_brp_national.sql')
  const grid = await db.query<{ id: string }>('insert into public.platform_grid_owners(name,ediel_id,market_actor_id) values ($1,$2,$3) returning id', ['Syntetiskt nät', GRID.ediel, GRID.actor])
  await db.query('insert into public.platform_grid_areas(grid_area_code,grid_owner_id) values ($1,$2)', [GRID.area, grid.rows[0].id])
  // Valet finns redan när ändringen införs, som i drift.
  await db.exec(settings(A, BRP.ediel).replace('now()', "now()-interval '40 days'"))
  await applyForwardMigration(db, MIGRATION)
  if (isCaptured(MIGRATION)) await db.query(`select gridex_brp_changes.sync_company_choice_v1($1,'test')`, [A.company])
}, 180000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

/** Det uppskjutna steget körs när sparningen är klar. Här framtvingas det inne i provets transaktion. */
const save = async (sql: string) => { await db.exec(`${sql}; set constraints all immediate; set constraints all deferred`) }
const registered = async (day = 0, t = A, env = 'test') => (await db.query<{ r: Record<string, unknown> }>(
  `select gridex_brp_changes.registered_brp_v1($1,$2,$3,$4,'consumption',$5) r`, [t.company, env, GRID.ediel, GRID.area, marketMidnight(stockholmDay(day))])).rows[0].r
const held = (reason: string) => ({ status: 'held', missing: [reason] })
const rows = async (t = A) => (await db.query<Record<string, unknown>>(`select basis, source_original, source_reference, registered_by, choice->>'chosenBy' chosen_by
  from gridex_brp_changes.registry_registrations where company_id=$1 order by registered_at`, [t.company])).rows
const change = (t: Tenant, brp: string) => `update public.ediel_brp_settings set brp_ediel_id='${brp}',updated_at=now(),updated_by='${t.reviewer}' where company_id='${t.company}'`

it('för över ett befintligt val med vem som valde och när, utan att påstå att ett dokument finns', async () => {
  expect(await registered()).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel, sourceReference: 'Valt av bolaget' })
  expect(await registered(-39)).toMatchObject({ status: 'authorized' })
  expect(await registered(-45)).toEqual(held('registered_brp_outside_period'))
  expect(await rows()).toEqual([{ basis: 'company_choice', source_original: null, source_reference: 'Valt av bolaget', registered_by: A.registrar, chosen_by: A.registrar }])
  expect((await db.query(`select action, actor_user_id from public.audit_logs where company_id=$1 and entity_type='ediel_company_brp'`, [A.company])).rows)
    .toEqual([{ action: 'ediel.company_brp.chosen', actor_user_id: A.registrar }])
  const original = await call(db, 'service_role', 'ediel_read_company_brp_original_v1', { p_company_id: A.company, p_actor_user_id: A.registrar,
    p_registration_id: (await db.query<{ id: string }>('select id from gridex_brp_changes.registry_registrations')).rows[0].id })
  expect(original.error?.message).toBe('company_brp_not_found')
  await expect(db.exec(`update gridex_brp_changes.registry_registrations set source_reference='Avtal'`)).rejects.toThrow()
})

it('hela vägen till anmälan godtar valet för kundens avtal', async () => {
  expect(await must(brpFieldSource(db, A, stockholmDay(20)))).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
})

it('ett nytt bolag får sin registrering direkt när valet sparas, och aldrig någon annans', async () => {
  expect(await registered(0, B)).toEqual(held('registered_brp_missing'))
  await save(settings(B, OTHER_BRP.ediel))
  expect(await registered(0, B)).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
  expect(await registered(0, B, 'production')).toEqual(held('registered_brp_missing'))
  expect(await registered()).toMatchObject({ brpEdielId: BRP.ediel })
  expect(await rows()).toHaveLength(1)
})

it('en aktör som inte är verifierad räknas inte, men registreras när den har blivit verifierad', async () => {
  await db.exec(`update public.platform_actor_roles set is_active=false where actor_id='${OTHER_BRP.actor}'`)
  await save(settings(B, OTHER_BRP.ediel))
  expect(await registered(0, B)).toEqual(held('registered_brp_missing'))
  const status = async () => must(call(db, 'service_role', 'gridex_company_brp_status_v1', { p_company_id: B.company, p_environment: 'test' }))
  expect(await status()).toMatchObject({ status: 'not_verified', brpEdielId: OTHER_BRP.ediel })
  await db.exec(`update public.platform_actor_roles set is_active=true where actor_id='${OTHER_BRP.actor}'`)
  expect(await registered(0, B)).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
  expect(await status()).toMatchObject({ status: 'ready' })
  await db.exec(`update public.platform_actor_roles set is_active=false where actor_id='${OTHER_BRP.actor}'`)
  expect(await registered(0, B)).toMatchObject({ status: 'held' })
})

it('en ny kontaktuppgift i aktörsregistret eller på valet ändrar ingenting', async () => {
  await db.exec(`update public.platform_market_actors set name='Nytt namn', updated_at=now() where id='${BRP.actor}'`)
  await save(`update public.ediel_brp_settings set brp_phone='0000',updated_at=now(),updated_by='${A.reviewer}' where company_id='${A.company}'`)
  expect(await registered(-30)).toMatchObject({ status: 'authorized' })
  expect(await rows()).toHaveLength(1)
})

it('ett byte gäller från i dag, det gamla valet står kvar som historik', async () => {
  await save(change(A, OTHER_BRP.ediel))
  expect(await registered()).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
  expect(await registered(-1)).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
  expect(await must(brpFieldSource(db, A, stockholmDay(20)))).toMatchObject({ brpEdielId: OTHER_BRP.ediel })
  expect(await rows()).toHaveLength(2)
  // Ångras bytet samma dag gäller det första valet igen.
  await save(change(A, BRP.ediel))
  expect(await registered()).toMatchObject({ brpEdielId: BRP.ediel })
})

it('ett byte ändrar inte källan för en leverans som redan är anmäld', async () => {
  await seedRunningSupply(db, A)
  const period = (await db.query<{ id: string }>('select id from public.customer_supply_periods where company_id=$1', [A.company])).rows[0].id
  await save(change(A, OTHER_BRP.ediel))
  const match = async (brp: string, at = stockholmDay(0), p: string | null = period) => (await db.query<{ r: Record<string, unknown> }>(
    `select gridex_brp_changes.match_national_source_v1($1,'test',$2,$3,$4,$5,$6::jsonb) r`, [A.company, A.point, A.contract, p, marketMidnight(at),
      JSON.stringify({ status: 'authorized', legalReceiverId: GRID.ediel, gridArea: GRID.area, brpEdielId: brp })])).rows[0].r
  expect(await match(BRP.ediel)).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
  // En ny anmälan, eller en balansansvarig som bolaget aldrig har valt, får inte använda undantaget.
  expect(await match(BRP.ediel, stockholmDay(0), null)).toEqual(held('registered_brp_conflict'))
  expect(await match('33333')).toEqual(held('registered_brp_conflict'))
})

it('utan val stoppas nya anmälningar, och ett äldre val tas inte i bruk igen', async () => {
  await save(change(A, OTHER_BRP.ediel))
  await save(`update public.ediel_brp_settings set is_active=false where company_id='${A.company}'`)
  expect(await registered()).toEqual(held('registered_brp_revoked'))
  await save(`update public.ediel_brp_settings set is_active=true,updated_at=now() where company_id='${A.company}'`)
  expect(await registered()).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
})

it('ett framtida val börjar gälla sin dag och ersätts av ett nytt val', async () => {
  await save(`update public.ediel_brp_settings set brp_ediel_id='${OTHER_BRP.ediel}',valid_from='${stockholmDay(10)}',updated_at=now() where company_id='${A.company}'`)
  expect(await registered(9)).toMatchObject({ brpEdielId: BRP.ediel })
  expect(await registered(10)).toMatchObject({ brpEdielId: OTHER_BRP.ediel })
  await save(`update public.ediel_brp_settings set brp_ediel_id='${BRP.ediel}',valid_from=null,updated_at=now() where company_id='${A.company}'`)
  expect(await registered(10)).toMatchObject({ status: 'authorized', brpEdielId: BRP.ediel })
})

it('ett undantag för ett nätområde gäller före valet och kan godkännas av samma person', async () => {
  const own = await must(call<{ registrationId: string; sourceSha256: string }>(db, 'service_role', 'ediel_register_company_brp_v1', { p_company_id: A.company, p_actor_user_id: A.reviewer,
    p_registration: { environment: 'test', gridAreaCode: GRID.area, direction: 'consumption', dsoEdielId: GRID.ediel, brpEdielId: OTHER_BRP.ediel, validFrom: stockholmDay(0), validThrough: null,
      sourceReference: 'Underlag', sourceVersion: '1', sourceMimeType: 'text/plain', sourceBase64: Buffer.from('underlag').toString('base64') } }))
  const review = { p_company_id: A.company, p_registration_id: own.registrationId, p_source_sha256: own.sourceSha256, p_decision: 'approve', p_reason: 'Kontrollerat' }
  expect((await call(db, 'service_role', 'ediel_review_company_brp_v1', { ...review, p_actor_user_id: B.reviewer })).error?.code).toBe('42501')
  await must(call(db, 'service_role', 'ediel_review_company_brp_v1', { ...review, p_actor_user_id: A.reviewer }))
  expect(await registered()).toMatchObject({ status: 'authorized', brpEdielId: OTHER_BRP.ediel })
  expect(await registered(-1)).toMatchObject({ brpEdielId: BRP.ediel })
})

it('ett äldre val med avtal för ett nätområde står kvar, och valet återkallas bara i inställningen', async () => {
  await approvedBrp(db, A, { validFrom: stockholmDay(-5) })
  const choice = (await db.query<{ id: string }>(`select id from gridex_brp_changes.registry_registrations where basis='company_choice'`)).rows[0].id
  const revoke = await call(db, 'service_role', 'ediel_revoke_company_brp_v1', { p_company_id: A.company, p_actor_user_id: A.registrar, p_registration_id: choice, p_reason: 'Fel' })
  expect(revoke.error?.message).toBe('company_brp_choice_in_settings')
})

it('ombudet kan aktiveras när bolaget har valt balansansvarig, men inte utan val', async () => {
  const gaps = async () => {
    await db.exec('savepoint relation; set local session_replication_role=replica')
    const { rows } = await db.query<{ gaps: string[] }>(`with r as (insert into public.tenant_counterparty_relations(company_id,counterparty_actor_id,relation_type,environment,valid_from)
      values ($1,$2,'ediel_transport_agent','test',now()-interval '1 day') returning id) select array[id::text] gaps from r`, [B.company, GRID.actor])
    const result = await db.query<{ r: { gaps: string[] } }>('select public.gridex_admin_agent_evidence_v1($1,$2) r', [B.company, rows[0].gaps[0]])
    await db.exec('rollback to relation')
    return result.rows[0].r.gaps.filter(gap => /balansansvarig|[Nn]ätområde/.test(gap))
  }
  await db.exec(`set local session_replication_role=replica; update public.metering_points set status='closed' where company_id='${B.company}'; set local session_replication_role=origin`)
  expect(await gaps()).toEqual(['Nätområde och godkänd balansansvarig för förbrukning och produktion'])
  await save(settings(B, OTHER_BRP.ediel))
  expect(await gaps()).toEqual([])
})
