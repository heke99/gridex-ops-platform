// r443: registret över skyddade kunder (R19) som i drift, ovanpå supabase/schema.sql.
// GET-svar och sidor läser registret innan de lämnar ut något och svarar med fel om det saknas,
// så ett prov som kör dem mot en egen databas behöver de här framåtmigreringarna.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { applyForwardMigration } from './forwardMigration'

/** The chain up to the last migration of the register. The later ones build on tables from the whole of it. */
const FIRST = '20261222100000', LAST = '20261223580000'
/** r4456: R19, F12. The protection follows merged cards and has a type; the app asks for both. */
const PERSON = '20261226600000'

/** `applied`: versions the test has already run itself. */
export async function applyProtectedCustomerRegister(db: PGlite, applied: readonly string[] = []): Promise<void> {
  const names = fs.readdirSync('supabase/migrations').filter(name => /^\d{14}_.*\.sql$/.test(name)
    && ((name.slice(0, 14) >= FIRST && name.slice(0, 14) <= LAST) || name.slice(0, 14) === PERSON) && !applied.includes(name.slice(0, 14)))
  for (const name of names.sort()) await applyForwardMigration(db, name)
}
