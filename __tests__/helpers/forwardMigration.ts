// Kör en framåtmigrering ovanpå hela supabase/schema.sql. Före nästa schemafångst körs filen
// oförändrad. När fångsten redan innehåller migreringen finns objekten i schema.sql, och en andra
// körning skulle antingen krocka eller lägga tillbaka en kropp som en senare migrering har bytt.
// Då körs bara satserna som lägger rader, eftersom schema.sql saknar rader, och varje tabell, index
// och funktion som filen skapar måste finnas i databasen. Annars faller provet.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'

const { latest_migration: captured, sha256, active_generated_outputs_origin: origin } = JSON.parse(readFileSync('scripts/supabase-types-manifest.json', 'utf8')) as {
  latest_migration: string
  sha256: string
  active_generated_outputs_origin?: { raw_output_sha256?: { 'schema.sql': string } }
}

/** Satserna på yttersta nivån, utan att dela inuti strängar, kommentarer eller $-citat. */
export function topLevelStatements(sql: string): string[] {
  const statements: string[] = []
  const token = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|(\$(?:[A-Za-z_]\w*)?\$)[\s\S]*?\1|;/g
  let current = '', from = 0
  for (const match of sql.matchAll(token)) {
    current += sql.slice(from, match.index)
    from = match.index + match[0].length
    if (/^(?:--|\/\*)/.test(match[0])) continue
    current += match[0]
    if (match[0] === ';') { statements.push(current.trim()); current = '' }
  }
  if ((current + sql.slice(from)).trim()) throw Error('Migration ends inside a statement')
  return statements
}

export function isCaptured(file: string): boolean {
  // De sena rättningarna av CONTRL ändrar funktionskroppar även när typsumman är densamma.
  if (origin?.raw_output_sha256?.['schema.sql'] === 'e4d9a55934e09931543624b18049804837e7afe069fa4fa9db494f90c6541a5a' &&
      /^20270120665[12]01_/.test(file)) return false
  // Samling 8 och 9 togs före produktionsgrenen trots att den har högre migreringsnummer.
  // Undantaget gäller bara dessa kvitton och de sju filer som tillkommer här.
  if ((sha256 === '018e2573b487778f9c6509b51c76c057089f6008b1dd1e9859b40645f406e6e3' ||
       sha256 === '224edee3dc360634b15aab252eae304dde57b07752f9993aa883b6a030b9b9f9') &&
    /^20261229[0145678]00000_/.test(file)) return false
  // Samling 11 togs före PRODAT 27.A, BI- och områdesmigreringarna i samling 12.
  if (sha256 === 'ed3e7dad1780a5e3ad6cd14f652824779101452a604df4da6ef06b4f20bd90bb' &&
      /^(20270103200000|20270103210000|20270110176000|20270120222000|20270120422001)_/.test(file)) return false
  // Den preliminära bilden av samling 15 togs före 25.17.
  if (sha256 === '0081d0fbbd0e301cfb721446c8b5185c085f3a64ee7b9a4ac342e6f65ef2596a' &&
      /^20270120663[01]01_/.test(file)) return false
  // 3.13 lades till efter den första bilden av samling 12.
  if (sha256 === '8d882b14c88b81d1f38016dc32fff08c3367f0fe9691224c1f6798ae4c028b99' &&
      file === '20270120431301_production_notice_reviews.sql') return false
  // Trafik med testsystemet (2.6), en CONTRL per fil och bilaterala avtal för Z03H (1.16d) lades till efter den här bilden av samling 12.
  if (sha256 === '8d882b14c88b81d1f38016dc32fff08c3367f0fe9691224c1f6798ae4c028b99' &&
      /^(20270103140000|20270103150000|20270103400000)_/.test(file)) return false
  // Bilden för samling 10 och 11 slutar med 20270120540090. Samling 12 har egna migreringar med lägre nummer.
  if (sha256 === 'c48d4fe327c0e36fa6090d8e33940d717deb44c3e743c04dea435ac83914ecd2' &&
      /^202701205[0-3]\d{4}_/.test(file)) return false
  // Bilden med 54 ändringar slutar med 20270120674001 men togs före 25.17 och 25.12d–e.
  if (sha256 === 'ebe5b46f0a41a263b822c3b313184cad130bddc2cae058ac750aa0a7d6eede7d' &&
      /^20270120(663|672|673)[01]01_/.test(file)) return false
  // Bilden som slutar med 20270120680673 togs före den stora versionens migreringar med lägre nummer.
  if (sha256 === 'f9a3ef5b48431b835a0dd407c9db29901cd3bdb9ac64f7545d2b1800c94058c1' &&
      /^202701206806[56]\d_/.test(file)) return false
  return file.slice(0, 14) <= captured.slice(0, 14)
}

/** Den förra schemafångsten, som slutar med 20270120679277. */
export const PREVIOUS_CAPTURE = { ref: 'dbd75bcc93d86151f03a0cd11f4d8f1e603d46e6', latest: '20270120679277' }

/**
 * Den fångst ett prov ska utgå från när det kör migreringens fil oförändrad och jämför före och efter.
 * Ingår filen redan i den nuvarande fångsten är det den förra. Annars den nuvarande (undefined).
 */
export function captureBefore(file: string): string | undefined {
  if (!isCaptured(`${file.replace(/\.sql$/, '')}_`)) return undefined
  if (file.slice(0, 14) <= PREVIOUS_CAPTURE.latest) throw Error(`${file} finns redan i den förra fångsten`)
  return PREVIOUS_CAPTURE.ref
}

/** supabase/schema.sql som den såg ut före filen: den tidigare bilden ur git när den nuvarande redan innehåller filen. */
export function schemaBefore(file: string, captureRef: string): string {
  return isCaptured(file)
    ? execFileSync('git', ['show', `${captureRef}:supabase/schema.sql`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    : readFileSync('supabase/schema.sql', 'utf8')
}

/** En senare migrering i samma fångst tar uttryckligen bort funktionen. */
function droppedLater(file: string, routine: string): boolean {
  const drop = new RegExp(`^DROP FUNCTION\\s+(?:IF EXISTS\\s+)?${routine.replaceAll('.', '\\.')}\\s*\\(`, 'i')
  return readdirSync('supabase/migrations').some((later) => later.endsWith('.sql') && later > file && isCaptured(later) &&
    topLevelStatements(readFileSync(`supabase/migrations/${later}`, 'utf8')).some((statement) => drop.test(statement)))
}

/** Schemat private exporteras aldrig till schema.sql. Dess funktioner och rättigheter måste därför alltid komma från filen. */
function touchesPrivate(statement: string): boolean {
  return /^(?:CREATE (?:OR REPLACE )?|ALTER |(?:REVOKE|GRANT) [\w, ]+ ON )FUNCTION\s+private\./i.test(statement)
}

export async function applyForwardMigration(db: PGlite, name: string): Promise<void> {
  const file = name.endsWith('.sql') ? name : `${name}.sql`
  const sql = readFileSync(`supabase/migrations/${file}`, 'utf8')
  if (!isCaptured(file)) { await db.exec(sql); return }
  const statements = topLevelStatements(sql)
  // Hjälpobjekt i sessionen finns aldrig i en fångst; filens egna rader i dem behövs inte heller.
  const temporary = new Set(statements.flatMap((statement) => /^CREATE (?:TEMP|TEMPORARY) TABLE\s+(?:IF NOT EXISTS\s+)?(?:pg_temp\.)?(\w+)/i.exec(statement)?.[1].toLowerCase() ?? []))
  for (const statement of statements) {
    // CREATE INDEX ON utan namn. PostgreSQL väljer själv namnet, pröva tabell och hela nyckeln.
    const unnamed = /^CREATE INDEX ON\s+([\w.]+)\s*\(([\w,\s]+)\);$/i.exec(statement)
    if (unnamed) {
      const expected = unnamed[2].replace(/\s+/g, '').toLowerCase()
      const indexes = await db.query<{ definition: string }>(`
        SELECT pg_get_indexdef(indexrelid) AS definition FROM pg_index
        WHERE indrelid = $1::regclass AND indisvalid AND NOT indisunique AND indpred IS NULL`, [unnamed[1]])
      if (!indexes.rows.some(({ definition }) =>
        / USING btree \((.+)\)$/.exec(definition)?.[1].replace(/\s+/g, '').toLowerCase() === expected)) {
        throw Error(`${file}: index på ${unnamed[1]}(${unnamed[2]}) saknas i schema.sql`)
      }
      continue
    }
    const relation = /^CREATE (?:UNIQUE )?(?:TABLE|INDEX)\s+(?:IF NOT EXISTS\s+)?([\w.]+)/i.exec(statement)?.[1]
    const routine = /^CREATE (?:OR REPLACE )?FUNCTION\s+([\w.]+)/i.exec(statement)?.[1]
    if ((!relation && !routine) || (relation ?? routine)!.startsWith('pg_temp.') || touchesPrivate(statement)) continue
    const [schema, object] = (relation ?? routine)!.toLowerCase().includes('.') ? (relation ?? routine)!.toLowerCase().split('.') : [null, (relation ?? routine)!.toLowerCase()]
    const found = await db.query(relation
      ? `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = $1 AND ($2::text IS NULL OR n.nspname = $2)`
      : `SELECT 1 FROM pg_proc c JOIN pg_namespace n ON n.oid = c.pronamespace WHERE c.proname = $1 AND ($2::text IS NULL OR n.nspname = $2)`, [object, schema])
    if (found.rows.length === 0 && routine && droppedLater(file, routine)) continue
    if (found.rows.length === 0) throw Error(`${file}: ${relation ?? routine} saknas i schema.sql fast fångsten går till ${captured}`)
  }
  const rows = statements.map((statement) => {
    const target = /^(?:INSERT INTO|UPDATE|DELETE FROM)\s+([\w.]+)/i.exec(statement)?.[1].toLowerCase()
    const readsTemporary = [...statement.matchAll(/\bpg_temp\.(\w+)/gi)].some(([, table]) => temporary.has(table.toLowerCase()))
    return { statement, target, readsTemporary, own: target !== undefined && temporary.has(target.replace(/^pg_temp\./, '')) }
  })
  // Läser filen in rader i riktiga tabeller från sina egna hjälptabeller måste hjälptabellerna finnas och
  // fyllas först. De försvinner vid COMMIT, så hela delen körs i en transaktion som i migreringen.
  const throughTemporary = rows.some(({ target, own, readsTemporary }) => target && !own && readsTemporary)
  if (throughTemporary) await db.exec('BEGIN')
  try {
    for (const { statement, target, own, readsTemporary } of rows) {
      if (touchesPrivate(statement)) { await db.exec(statement); continue }
      // Schemahjälpen lägger redan in den enda raden. Omtag får inte häva ett stopp.
      if (file === '20270120680658_shared_outbound_pause.sql' && target === 'gridex_outbound_pause.state') {
        await db.exec(statement.replace(/;$/, ' on conflict (singleton) do nothing;'))
        continue
      }
      const createsTemporary = /^CREATE (?:TEMP|TEMPORARY) TABLE\s/i.test(statement)
      const deletes = /^DELETE\s/i.test(statement)
      if (throughTemporary && (createsTemporary || own || (target && readsTemporary))) await db.exec(statement)
      else if (target && !own && !deletes) await db.exec(statement)
    }
    if (throughTemporary) await db.exec('COMMIT')
  } catch (error) {
    if (throughTemporary) await db.exec('ROLLBACK')
    throw error
  }
}

/** Hela databasen som i drift: varje migrering efter schemafångsten, i ordning. Efter nästa fångst finns de redan i schema.sql. */
export async function applyMigrationsAfterCapture(db: PGlite): Promise<void> {
  for (const file of readdirSync('supabase/migrations').sort()) if (/^\d{14}_.*\.sql$/.test(file) && !isCaptured(file)) await applyForwardMigration(db, file)
}
