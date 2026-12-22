// r443: registret över skyddade kunder (R19) som i drift, ovanpå supabase/schema.sql.
// GET-svar och sidor läser registret innan de lämnar ut något och svarar med fel om det saknas,
// så ett prov som kör dem mot en egen databas behöver de här framåtmigreringarna.
import fs from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const VERSIONS = ['20261222100000', '20261222200000', '20261222200100', '20261222200400', '20261223200100', '20261223200300', '20261223400100',
  '20261223500000', '20261223520000', '20261223530000', '20261223540000', '20261223550000', '20261223560000']

/** `applied`: versions the test has already run itself. */
export async function applyProtectedCustomerRegister(db: PGlite, applied: readonly string[] = []): Promise<void> {
  const names = fs.readdirSync('supabase/migrations')
  for (const version of VERSIONS) if (!applied.includes(version)) await db.exec(fs.readFileSync(`supabase/migrations/${names.find(name => name.startsWith(version))}`, 'utf8'))
}
