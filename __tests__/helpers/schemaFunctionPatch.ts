// Prövar en framåtmigrering som byter delar av pinnade förkroppar: funktionerna
// skapas ur supabase/schema.sql (utan kontroll av tabeller) i PGlite, migreringen körs
// och de nya förkropparna läses tillbaka.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

export function schemaFunctionDefinition(signaturePrefix: string): string {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  const start = schema.indexOf(`CREATE FUNCTION ${signaturePrefix}`)
  if (start < 0) throw new Error(`schema function missing: ${signaturePrefix}`)
  const body = schema.indexOf('AS $$', start)
  return schema.slice(start, schema.indexOf('$$;', body + 5) + 3)
}

export async function patchedBodies(migration: string, functions: readonly string[], schemas: readonly string[], extraSql = ''): Promise<{ db: PGlite; bodies: Record<string, string> }> {
  const db = new PGlite()
  await db.exec(`SET check_function_bodies = off; ${schemas.map((name) => `CREATE SCHEMA IF NOT EXISTS ${name};`).join(' ')} ${extraSql}`)
  for (const name of functions) await db.exec(schemaFunctionDefinition(name))
  await db.exec(readFileSync(`supabase/migrations/${migration}`, 'utf8'))
  const bodies: Record<string, string> = {}
  for (const name of functions) {
    const [schema, fn] = name.replace(/\(.*$/, '').split('.')
    bodies[name] = (await db.query<{ src: string }>('SELECT p.prosrc src FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=$1 AND p.proname=$2', [schema, fn])).rows[0].src
  }
  return { db, bodies }
}
