// PROD-231: rättelse av en portföljavräkning. Tabellens nycklar, regeln om en aktuell rad och skyddet mot
// ändring av fastställda rader kommer från schemat.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, expect, it } from 'vitest'
import { PREVIOUS_CAPTURE, schemaBefore } from './helpers/forwardMigration'

const schema = schemaBefore('20270120679405_portfolio_settlement_correction_order.sql', PREVIOUS_CAPTURE.ref)
const cut = (start: string, end: string) => { const i = schema.indexOf(start); if (i < 0) throw new Error(start); return schema.slice(i, schema.indexOf(end, i) + end.length) }
const NAME = 'public.gridex_create_portfolio_settlement_correction'
const migration = readFileSync('supabase/migrations/20270120679405_portfolio_settlement_correction_order.sql', 'utf8')
const id = (n: number) => `86000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
async function start(status: 'final' | 'locked') {
  db = new PGlite()
  await db.exec(`create schema extensions; create schema gridex_ediel_retention;
    create function extensions.gen_random_uuid() returns uuid language sql as 'select pg_catalog.gen_random_uuid()';
    create function public.ediel_is_qualified_finance_retention_transition_v1(text, text, jsonb, jsonb) returns boolean language sql as 'select false';
    create function public.gridex_assert_portfolio_permission(p_actor uuid, p text, c uuid, q uuid) returns void language plpgsql as $$ begin
      if p_actor <> '${id(1)}' then raise exception 'portfolio_settlement_permission_denied'; end if; end $$;
    create function public.gridex_portfolio_actor_has_permission(p_actor uuid, p text, c uuid, q uuid) returns boolean language sql as $$ select p_actor = '${id(1)}' and c = '${id(2)}' $$;`)
  await db.exec(cut('CREATE TABLE public.portfolio_monthly_settlements (', '\n);'))
  await db.exec('alter table public.portfolio_monthly_settlements add primary key (id)')
  for (const column of ['superseded_by_settlement_id', 'supersedes_settlement_id']) await db.exec(`alter table public.portfolio_monthly_settlements add foreign key (${column}) references public.portfolio_monthly_settlements(id) on delete restrict`)
  await db.exec(cut('CREATE UNIQUE INDEX portfolio_monthly_settlements_current_uidx', ';'))
  await db.exec(cut('CREATE FUNCTION gridex_ediel_retention.finance_guard_v1_fdc2215667d256f07f3c0fbb40e0d73f(', '$$;').replace("'public, pg_temp'", "'public', 'pg_temp'"))
  await db.exec(cut('CREATE TRIGGER portfolio_monthly_settlements_immutable', ';'))
  await db.exec(cut(`CREATE FUNCTION ${NAME}(`, '$$;'))
  await db.query(`insert into public.portfolio_monthly_settlements(id, company_id, portfolio_id, price_area_code, delivery_month, price_plan_version_id, revision_no, is_current, status, source, portfolio_price_ore_per_kwh, created_by, calculation_snapshot_sha256, calculated_at, reviewed_at, approved_at)
    values ($1, $2, $3, 'SE3', '2026-11-01', $4, 1, true, $5, 'manual', 55, $6, repeat('a', 64), now(), now(), now())`, [id(10), id(2), id(3), id(4), status, id(1)])
}
const correct = (actor = 1) => db.query<{ id: string }>(`select ${NAME}($1, $2, 'Fel volym', 'nyckel') id`, [id(actor), id(10)])
const rows = async () => (await db.query(`select revision_no, is_current, status, supersedes_settlement_id old, superseded_by_settlement_id is not null replaced from public.portfolio_monthly_settlements order by revision_no`)).rows
afterEach(async () => { await db?.close() })

it.each(['final', 'locked'] as const)('en %s avräkning får en rättelse, en gång, med länk åt båda håll', async (status) => {
  await start(status)
  await expect(correct()).rejects.toThrow(/superseded_by_settlement_id/)
  await db.exec(migration)
  const first = (await correct()).rows[0].id
  const expected = [
    { revision_no: 1, is_current: false, status, old: null, replaced: true },
    { revision_no: 2, is_current: true, status: 'draft', old: id(10), replaced: false },
  ]
  expect(await rows()).toEqual(expected)
  await expect(correct()).rejects.toThrow('only_current_final_settlement_can_be_corrected')
  expect(await rows()).toEqual(expected)
  expect(first).toBeTruthy()
}, 60_000)

it('utan behörighet ändras inget, och en fastställd rad kan fortfarande inte ändras direkt', async () => {
  await start('locked')
  await db.exec(migration)
  // Utan behörighet, till exempel i ett annat bolag, är svaret exakt detsamma som för ett okänt id.
  await expect(correct(9)).rejects.toMatchObject({ code: 'P0002', message: 'portfolio_settlement_not_found' })
  await expect(db.query(`select ${NAME}($1, $2, 'Fel volym', null)`, [id(1), id(99)])).rejects.toMatchObject({ code: 'P0002', message: 'portfolio_settlement_not_found' })
  await expect(db.exec('update public.portfolio_monthly_settlements set portfolio_price_ore_per_kwh = 1')).rejects.toThrow('locked_portfolio_settlement_immutable')
  expect(await rows()).toHaveLength(1)
}, 60_000)
