// Schemafilen saknar rader. Här läggs de rader in som driftens fångst- och lagringstriggers läser,
// hämtade från samma migreringar som lade in dem i drift.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { insertMigrationReferenceRows } from './migrationReferenceRows'

export async function seedCaptureCatalogs(db: PGlite) {
  await insertMigrationReferenceRows(db, ['gridex_correction_process.epochs', 'gridex_ediel_retention.process_class_catalog'])
  const records = readFileSync('supabase/migrations/20261001012305_ediel_customer_record_class_retention.sql', 'utf8')
    .match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;/m)
  if (!records) throw new Error('record_class_catalog_rows_missing')
  await db.exec(records[0].replace(/;$/, ' on conflict do nothing;'))
}

/** Ett påhittat organisationsnummer med riktig kontrollsiffra. */
export function orgNumber(sequence: number) {
  const digits = '556' + String(sequence).padStart(6, '0')
  const sum = [...digits].reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 === 0 ? 2 : 1)
    return total + (value > 9 ? value - 9 : value)
  }, 0)
  return `${digits.slice(0, 6)}-${digits.slice(6)}${(10 - sum % 10) % 10}`
}
