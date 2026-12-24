// Kör migreringarnas egna byten av utgåvelåsen i en databas som bara har några av funktionerna.
// Kontrollen av den förra kroppens sha256 gäller som i drift. Saknade funktioner hoppas över.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { isCaptured, topLevelStatements } from './forwardMigration'
import { RULE_EDITION_MIGRATIONS } from './smodeDb'

export async function applyProdatEditionLocks(db: PGlite): Promise<void> {
  // Regelutgåvan, som låsen läser den nya koden och övergången ur.
  await db.exec(`do $$ declare name text; begin foreach name in array array['anon','authenticated','service_role'] loop
    if to_regrole(name) is null then execute format('create role %I', name); end if; end loop; end $$`)
  for (const file of RULE_EDITION_MIGRATIONS) await db.exec(readFileSync(file, 'utf8'))
  await db.exec('create schema if not exists gridex_received_sources; create schema if not exists gridex_ediel_source_rules; set check_function_bodies = off')
  for (const file of ['20270103200000_prodat_edition_received', '20270103210000_z08h_send_edition']) {
    for (const statement of topLevelStatements(readFileSync(`supabase/migrations/${file}.sql`, 'utf8'))) {
      if (statement.startsWith('CREATE FUNCTION')) await db.exec(statement)
      // Only patch predecessors. Captured targets were loaded from schema.sql
      // and the historical full-database test exercises the original DDL.
      if (isCaptured(file) || !statement.startsWith('DO ')) continue
      const present = statement.replace(/(\) AS v\(signature, [^)]*\))/, '$1 WHERE to_regprocedure(signature) IS NOT NULL')
      if (present === statement) throw Error(`${file}: listan över funktioner saknas`)
      await db.exec(present)
    }
  }
}
