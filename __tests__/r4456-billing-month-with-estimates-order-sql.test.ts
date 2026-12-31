// r4456: PM.10, NY.63
// Fakturamånaden (680500–680503), uppskattad förbrukning (680510–680511) och mejlvärden (680515).
// De läggs in i nummerordning ovanpå schemafångsten, som i drift, och alla ändringar ska finnas kvar.
import { readdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

it('lägger in alla sju i nummerordning och behåller alla tre ändringarna', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    const files = readdirSync('supabase/migrations').filter(file => /^202701206805[01]\d_.*\.sql$/.test(file)).sort()
    expect(files.map(file => file.slice(8, 14))).toEqual(['680500', '680501', '680502', '680503', '680510', '680511', '680515'])
    for (const file of files) await applyForwardMigration(db, file)
    expect((await db.query("select to_regprocedure('public.gridex_metering_mail_billing_queue_v1(integer)') is not null as installed")).rows).toEqual([{ installed: true }])
    const { rows } = await db.query<{ edges: string | null; estimate: string | null; civil: boolean; history: boolean }>(`select
      to_regprocedure('public.gridex_read_billing_month_edges_v1(uuid,date,uuid[])')::text edges,
      to_regprocedure('public.gridex_save_consumption_estimate_v1(uuid,jsonb,uuid)')::text estimate,
      (select prosrc like '%least(local_end,supply.market_end_at)%' from pg_proc where oid='public.gridex_read_billing_civil_month_authority_v1(uuid,date,uuid[])'::regprocedure) civil,
      (select prosrc like '%received_supply_bounds_v1%' from pg_proc where oid='gridex_underlay_generation.require_history_needs_v1(uuid,jsonb,jsonb)'::regprocedure) history`)
    expect(rows).toEqual([{ edges: expect.any(String), estimate: expect.any(String), civil: true, history: true }])
  } finally { await db.close() }
}, 120_000)
