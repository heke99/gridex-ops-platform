// Databaser som är äldre än migreringskedjan saknar några inbyggda utgåvor. Filen lägger in dem utan att
// ändra vilken utgåva som gäller. Databasen här får samma rader som produktionen hade före filen.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { topLevelStatements } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const read = (file: string) => readFileSync(`supabase/migrations/${file}.sql`, 'utf8')
const backfill = read('20270103215000_ediel_reference_editions_backfill')
const insert = (file: string, table: string) =>
  topLevelStatements(read(file)).map((statement) => statement.slice(Math.max(0, statement.indexOf('INSERT INTO')))).filter((statement) => statement.startsWith(`INSERT INTO ${table}`))
const literals = (sql: string) => [...sql.matchAll(/SELECT '(\{(?:[^']|'')*\})'::jsonb/g)].map((match) => match[1])
let db: PGlite

const winners = async () => (await db.query(`SELECT
  (SELECT source_version FROM gridex_ediel_readiness.source_editions ORDER BY recorded_at DESC, source_version LIMIT 1) readiness,
  (SELECT source_version FROM gridex_ediel_ack_guide.editions ORDER BY installed_at DESC, source_version LIMIT 1) ack`)).rows[0]
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int n FROM ${table}`)).rows[0].n
const process = async () => (await db.query<{ value: { applicationReferences: string[] } | null }>(
  `SELECT gridex_ediel_header_negative_birth.application_process_v1('Z04','Z25') value`)).rows[0].value

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  const later = '20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions'
  for (const statement of [...insert(later, 'gridex_ediel_ack_guide.editions'), ...insert(later, 'gridex_ediel_readiness.source_editions')]) await db.exec(statement)
}, 240_000)
afterAll(() => db?.close())

it('har bara innehåll som redan finns ordagrant i de ursprungliga filerna', () => {
  const originals = ['20260930161907_ediel_readiness_current_source_scope', '20260930170047_ediel_readiness_current_source_provenance',
    '20260930173632_ediel_immutable_source_legal_context', '20260930204944_ediel_source_generated_native_ack_guide_constraints',
    '20260930222834_ediel_registered_original_native_response_guides', '20261001002414_ediel_inherited_err_reason_guides',
    '20261001003657_ediel_received_err_application_response_authority', '20261001034855_ediel_prodat_aperak_unused_document_fields',
    '20260930205320_ediel_prodat_common_header_rejection_authority'].map((file) => literals(read(file)))
  expect(literals(backfill)).toHaveLength(9)
  literals(backfill).forEach((literal, index) => expect(originals[index]).toContain(literal))
})

it('stoppar om en befintlig utgåva har annat innehåll, och lämnar inget efter sig', async () => {
  await db.exec(`BEGIN; INSERT INTO gridex_contract_source_intake.kinds VALUES ('masterdata_declaration','fel','fel','fel')`)
  const inner = topLevelStatements(backfill).filter((statement) => !/(^|\n)(BEGIN|COMMIT);$/.test(statement)).join('\n')
  await expect(db.exec(inner)).rejects.toThrow('ediel_reference_edition_diverged:links')
  await db.exec('ROLLBACK')
  expect(await count('gridex_contract_source_intake.kinds')).toBe(0)
})

it('lägger in de saknade utgåvorna utan att ändra vilken som gäller, även vid omkörning', async () => {
  const before = await winners()
  expect(await process()).toBeNull()
  for (let run = 0; run < 2; run += 1) {
    await db.exec(backfill)
    expect(await winners()).toEqual(before)
    expect(await count('gridex_ediel_readiness.source_editions')).toBe(4)
    expect(await count('gridex_ediel_ack_guide.editions')).toBe(7)
    expect(await count('gridex_ediel_ack_guide.err_reason_source_editions')).toBe(1)
    expect(await count('gridex_ediel_common_header.source_editions')).toBe(1)
    expect(await count('gridex_contract_source_intake.kinds')).toBe(4)
  }
  expect((await process())?.applicationReferences).toEqual(['23-DDQ-PRODAT'])
})
