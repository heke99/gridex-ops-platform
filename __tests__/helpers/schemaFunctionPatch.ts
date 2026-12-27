// Prövar en framåtmigrering som byter delar av pinnade förkroppar: funktionerna
// skapas ur schemafångsten före migreringen (utan kontroll av tabeller) i PGlite,
// migreringen körs och de nya förkropparna läses tillbaka. Den aktuella fångsten
// supabase/schema.sql måste sedan innehålla exakt de nya förkropparna.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// Fångst 48588438387 (d80a441ac, schema 4e30d381): sista fångsten före steg 10-11-migreringarna.
export const PRE_MIGRATION_CAPTURE = 'd80a441ac'
let preMigrationSchema: string | undefined

function captureSchema(ref: string | null): string {
  if (ref === null) return readFileSync('supabase/schema.sql', 'utf8')
  preMigrationSchema ??= execFileSync('git', ['show', `${ref}:supabase/schema.sql`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return preMigrationSchema
}

export function schemaFunctionDefinition(signaturePrefix: string, ref: string | null = PRE_MIGRATION_CAPTURE): string {
  const schema = captureSchema(ref)
  const start = schema.indexOf(`CREATE FUNCTION ${signaturePrefix}`)
  if (start < 0) throw new Error(`schema function missing: ${signaturePrefix}`)
  const body = schema.indexOf('AS $$', start)
  return schema.slice(start, schema.indexOf('$$;', body + 5) + 3)
}

export async function patchedBodies(migration: string, functions: readonly string[], schemas: readonly string[], extraSql = '',
  /** Den kropp som gäller nu när en senare migrering har bytt satser i den. */
  current: (db: PGlite, name: string, body: string) => Promise<string> = async (_db, _name, body) => body): Promise<{ db: PGlite; bodies: Record<string, string> }> {
  const db = new PGlite()
  await db.exec(`SET check_function_bodies = off; ${schemas.map((name) => `CREATE SCHEMA IF NOT EXISTS ${name};`).join(' ')} ${extraSql}`)
  for (const name of functions) await db.exec(schemaFunctionDefinition(name))
  await db.exec(readFileSync(`supabase/migrations/${migration}`, 'utf8'))
  const bodies: Record<string, string> = {}
  for (const name of functions) {
    const [schema, fn] = name.replace(/\(.*$/, '').split('.')
    bodies[name] = (await db.query<{ src: string }>('SELECT p.prosrc src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2', [schema, fn])).rows[0].src
    if (!captureSchema(null).includes(await current(db, name, bodies[name]))) throw new Error(`current schema capture lacks the migrated body: ${name}`)
  }
  return { db, bodies }
}
