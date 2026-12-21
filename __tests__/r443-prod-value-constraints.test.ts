// r443: prodspärrar
// Migreringen 20261222050000 mot produktionens avlästa form och mot mains form.
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, describe, expect, it } from 'vitest'
import { ALIGNMENT, bootConstraintDatabase, productionForm } from './helpers/r443ProductionForm'

const LIMIT = 30_000
let db: PGlite
const definitions = async () => Object.fromEntries((await db.query<{ n: string; d: string }>(
  `select conrelid::regclass::text || '.' || conname n, pg_get_constraintdef(oid) d from pg_constraint
    where contype = 'c' and conname = any($1) order by 1`, [productionForm.checks.map((check) => check.name)])).rows.map((row) => [row.n, row.d]))
const values = (definition: string) => [...definition.matchAll(/'([^']*)'::text/g)].map((match) => match[1])
const prodOnly = ['ediel_messages_ack_due_requires_pending_ack', 'ediel_messages_ack_requires_related_message',
  'customer_contracts_closed_states_require_end_or_notice', 'uq_ediel_inbound_cases_message']
const inMain = productionForm.checks.filter((check) => !prodOnly.includes(check.name))
const mainBefore = Object.fromEntries(productionForm.checks.filter((check) => check.main)
  .map((check) => [`${check.table.replace('public.', '')}.${check.name}`, check.main]))

describe('produktionens värdespärrar blir lika i produktion och main', () => {
  afterEach(async () => { if (db && !db.closed) await db.close() })

  it('ger samma slutform från båda utgångslägena, är idempotent och tar aldrig bort ett tillåtet värde', async () => {
    db = await bootConstraintDatabase('production')
    const before = await definitions()
    await db.exec(ALIGNMENT)
    const production = await definitions()
    await db.exec(ALIGNMENT)
    expect(await definitions()).toEqual(production)
    for (const [name, definition] of Object.entries(before)) {
      expect(production[name], name).toBeDefined()
      expect(values(production[name]), name).toEqual(expect.arrayContaining(values(definition)))
    }
    await db.close()

    db = await bootConstraintDatabase('main')
    expect(await definitions()).toEqual(mainBefore)
    await db.exec(ALIGNMENT)
    const main = await definitions()
    await db.exec(ALIGNMENT)
    expect(await definitions()).toEqual(main)
    expect(Object.keys(main)).toHaveLength(inMain.length)
    for (const [name, definition] of Object.entries(main)) expect(production[name], name).toBe(definition)
  }, LIMIT * 2)

  it('godtar formen efter 20261221110000 och mains äldre lista för informationsbegäran', async () => {
    db = await bootConstraintDatabase('production')
    await db.exec(`alter table public.outbound_requests drop constraint outbound_requests_status_check, add constraint outbound_requests_status_check
      check (status = any (array['queued','prepared','sent','acknowledged','failed','cancelled','waiting_attention']));
      alter table public.customer_info_requests drop constraint customer_info_requests_status_check, add constraint customer_info_requests_status_check
      check (status = any (array['draft','missing_authorization','ready_to_send','z01_prepared','route_missing','sent_to_grid_owner','waiting_for_contrl',
        'waiting_for_aperak','waiting_for_z02','z02_received','negative_aperak','manual_review_required','missing_binding_info','missing_termination_info',
        'ready_for_switch','cancelled','rejected','completed','blocked']));`)
    await db.exec(ALIGNMENT)
    const after = await definitions()
    expect(values(after['outbound_requests.outbound_requests_status_check'])).toContain('syntax_accepted')
    expect(values(after['customer_info_requests.customer_info_requests_status_check'])).toEqual(expect.arrayContaining(['waiting_response', 'partially_received']))
  }, LIMIT)

  it('stoppar utan ändring vid okänd definition', async () => {
    db = await bootConstraintDatabase('production')
    await db.exec(`alter table public.partner_exports drop constraint partner_exports_status_check, add constraint partner_exports_status_check check (status = any (array['queued','sent']));`)
    const before = await definitions()
    await expect(db.exec(`begin; ${ALIGNMENT} commit;`)).rejects.toThrow(/prod_value_constraints_unexpected_definition: partner_exports_status_check/)
    await db.exec('rollback')
    expect(await definitions()).toEqual(before)
  }, LIMIT)

  it('räknar befintliga rader före validering och stoppar vid avvikelse', async () => {
    db = await bootConstraintDatabase('main')
    await db.exec(`set session_replication_role = replica;
      insert into public.price_areas(code, name) values ('SE9', 'Okänt'), ('SE1', 'Luleå');`)
    await expect(db.exec(`begin; ${ALIGNMENT} commit;`)).rejects.toThrow(/prod_value_constraints_data_violation: price_areas_code_check: 1 rader/)
    await db.exec('rollback')
    expect(await definitions()).toEqual(mainBefore)
  }, LIMIT)

  it('stoppar när en triggerfunktion eller läsare inte har den kända kroppen', async () => {
    db = await bootConstraintDatabase('production')
    await db.exec(`create or replace function public.gridex_outbound_requests_guard() returns trigger language plpgsql as $f$ begin return new; end $f$;`)
    await expect(db.exec(`begin; ${ALIGNMENT} commit;`)).rejects.toThrow(/prod_value_constraints_unexpected_function: public\.gridex_outbound_requests_guard/)
    await db.exec('rollback')
  }, LIMIT)

  it('sätter lock_timeout 5 s och återställer den', () => {
    expect(ALIGNMENT).toMatch(/^SET lock_timeout = '5s';$/m)
    expect(ALIGNMENT.trimEnd().endsWith('RESET lock_timeout;')).toBe(true)
  })
})
