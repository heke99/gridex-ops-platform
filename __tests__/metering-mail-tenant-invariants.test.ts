import { readdirSync, readFileSync } from 'node:fs'
import { isCaptured, topLevelStatements } from './helpers/forwardMigration'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyPendingMigrations } from './helpers/companyIsolationDatabase'

it('prövar alla bolagsregler efter automatiska mätvärden och uppskattning', async () => {
  const db = await createFullCanonicalDatabase()
  try {
    // Schemaexporten saknar rader. Återläs klassningen från git, inklusive den
    // uttryckliga förteckningen i 20261207300000. Använd aldrig den äldre
    // automatiska klassningen på nya tabeller, då skulle saknade beslut döljas.
    for (const file of readdirSync('supabase/migrations').sort()) {
      if (!file.endsWith('.sql') || !isCaptured(file) || file.startsWith('20260902094000_')) continue
      const source = readFileSync('supabase/migrations/' + file, 'utf8')
      if (!/insert into (public\.)?platform_table_classification/i.test(source)) continue
      // De tre äldre Ediel-tabellerna klassas i en loop i stället för i
      // en fristående INSERT. Kör bara loopens egen klassning från samma fil.
      if (file.startsWith('20261202061200_')) {
        const loop = source.match(/FOREACH rel IN ARRAY ARRAY\[[^\]]+\] LOOP/)?.[0]
        const insert = source.match(/INSERT INTO public\.platform_table_classification\(table_name,kind,rationale,classified_by\)[^;]+;/)?.[0]
        if (!loop || !insert) throw new Error('Klassningen för Ediel saknas')
        await db.exec(`DO $$ DECLARE rel text; BEGIN ${loop} ${insert} END LOOP; END $$;`)
      }
      for (const statement of topLevelStatements(source)) {
        if (/^insert into (public\.)?platform_table_classification\b/i.test(statement)) await db.exec(statement)
      }
    }
    await applyPendingMigrations(db)
    const result = await db.query("select to_regprocedure('public.gridex_metering_mail_billing_queue_v1(integer)') is not null as installed")
    expect(result.rows).toEqual([{ installed: true }])
    const sql = readFileSync('scripts/sql/tenant-isolation-invariants.sql', 'utf8')
    // PGlite avbryter vid första SQL-felet. Ta bara bort psql-direktivet.
    await db.exec(sql.replace(/^\\set ON_ERROR_STOP on$/m, ''))
  } finally { await db.close() }
}, 600_000)
