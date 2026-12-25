// r4456: 19.12
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/pendingMigrations'
import { isCaptured } from './helpers/forwardMigration'
import { insertMigrationReferenceRows } from './helpers/migrationReferenceRows'
import { ruleEditionBlock } from './helpers/smodeDb'
import { readMigration } from './helpers/canonicalPgliteSchema'

const migration = '20270120596200_ediel_search_path.sql'
const signatures = [
  'public.claim_ediel_outbox_item(uuid,text,uuid)',
  'public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)',
  'public.resolve_canonical_ediel_rule_pack(text,text,text,text,text,date)',
]

async function catalogue(db: PGlite) {
  // Jämför hela pg_proc-raden utom inställningarna, inklusive kropp, oid, ägare och rättigheter.
  const { rows } = await db.query<{ name: string; settings: string[]; attributes: string; access: boolean[] }>(`
    select p.proname as name, p.proconfig as settings, (to_jsonb(p)-'proconfig')::text as attributes,
      array[has_function_privilege('anon',p.oid,'execute'),
            has_function_privilege('authenticated',p.oid,'execute'),
            has_function_privilege('service_role',p.oid,'execute')] as access
    from pg_catalog.pg_proc p where p.oid in ($1::regprocedure,$2::regprocedure,$3::regprocedure)
    order by p.proname`, signatures)
  expect(rows).toHaveLength(3)
  for (const row of rows) expect(row.access, row.name).toEqual([false, false, true])
  return rows
}

async function checkCalls(db: PGlite) {
  const cases = [
    ["public.claim_ediel_outbox_item(null,'prov',null)", 'ediel_outbox_claim_arguments_required'],
    ['public.gridex_materialize_company_operational_routes(null,null,null,null,null,null,true)', 'p_company_id is required'],
    ["public.resolve_canonical_ediel_rule_pack('electricity','PRODAT','Z03',null,'outbound',null)", 'canonical_rule_pack_invalid_request'],
  ]
  await db.exec('set role service_role')
  try {
    for (const [call, reason] of cases) await expect(db.query('select * from ' + call)).rejects.toThrow(reason)
  } finally { await db.exec('reset role') }
}

it('ändrar enbart sökvägen för tre funktioner och behåller avslag och åtkomst även vid omkörning', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    await db.exec(ruleEditionBlock(readMigration('20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient.sql')))
    await insertMigrationReferenceRows(db, ['public.ediel_rule_packs', 'public.ediel_rule_pack_sources'], isCaptured)
    await applyPendingMigrations(db, migration.slice(0, 14))
    const before = await catalogue(db)
    for (const row of before) expect(row.settings, row.name).toEqual([isCaptured(migration) ? 'search_path=public, pg_temp' : 'search_path=public'])
    await checkCalls(db)
    const expected = before.map(row => ({ ...row, settings: ['search_path=public, pg_temp'] }))
    for (let pass = 0; pass < 2; pass++) {
      await db.exec(readFileSync('supabase/migrations/' + migration, 'utf8'))
      const after = await catalogue(db)
      for (const row of after) expect(row.settings, row.name).toEqual(['search_path=public, pg_temp'])
      expect(after).toEqual(expected)
      await checkCalls(db)
    }
  } finally { await db.close() }
}, 300_000)
