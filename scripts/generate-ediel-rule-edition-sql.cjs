#!/usr/bin/env node
'use strict'

// Publicerar Ediel-regelregistrets utgåva i databasen med en ny framåtmigrering.
// Mönster: scripts/generate-ediel-common-header-source.cjs. En publicerad
// migrering skrivs aldrig om; en ändrad utgåva kräver en ny migrering.
//
// Vad som publiceras (datahash v2, schema gridex-ediel-rule-edition-data-v2):
// - regler: SQL-delmängden, det vill säga regler som param() kan läsa (regler med en
//   körbar utvärdering, inte matrisrad; i dag de handskrivna), med regel-id, kategori,
//   steg, scope, helgflytt, utvardering, vidFel, kraverBilateral, perioder och parametrar;
// - fullDataHash: helhetens hash, samma data för alla regler inklusive de genererade
//   (generated/*.json), som alltså inte läggs i databasen.
// editionDataHash = sha256 över { fullDataHash, regler, schema }. En ändrad
// kommentar eller formatering ger samma datahash. Källhashen (editionHash) följer med
// för spårbarhet, så att en ändrad källtext kan publiceras med samma datahash. Äldre utgåvor (utan fullDataHash) har datahash v1.
//
// Användning:
//   node scripts/generate-ediel-rule-edition-sql.cjs --migration supabase/migrations/<ny>.sql
//     Ersätter platshållaren `-- EDIEL RULE EDITION PLACEHOLDER` med utgåvan och
//     skriver lib/ediel/ruleEditionPublished.generated.ts.
//   node scripts/generate-ediel-rule-edition-sql.cjs --check
//     Kontrollerar att den senast publicerade utgåvan har registrets datahash och
//     att den genererade TS-filen pekar på den.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {
  INDEX_FILE,
  editionData,
  editionDataHashOf,
  editionDataHashV2,
  editionHashOf,
  fullDataHashOf,
  loadRules,
  sqlSubset,
} = require('./generate-ediel-rule-index.cjs')

const PLACEHOLDER = '-- EDIEL RULE EDITION PLACEHOLDER'
const BEGIN = '-- BEGIN EDIEL RULE EDITION'
const END = '-- END EDIEL RULE EDITION'
const SCHEMA = 'gridex-ediel-rule-edition-v1'
const MIGRATIONS_DIR = 'supabase/migrations'
const PUBLISHED_FILE = 'lib/ediel/ruleEditionPublished.generated.ts'
const BLOCK = /-- BEGIN EDIEL RULE EDITION [0-9a-f]{64}\nINSERT INTO gridex_ediel_rules\.editions\(edition_data_hash, edition_hash, edition\)\nSELECT value->>'editionDataHash', value->>'editionHash', value FROM \(SELECT '((?:[^']|'')*)'::jsonb value\) edition;\n-- END EDIEL RULE EDITION/g

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')

/** Utgåvan som SQL läser: datan, dess datahash och registrets källhash. */
function buildEdition(root) {
  const sourceViolations = require('./check-ediel-rule-registry.cjs').checkSources(root)
  if (sourceViolations.length) throw new Error(`ediel_rule_edition_registry_invalid:${sourceViolations.join('; ')}`)
  const { entries, sources, violations } = loadRules(root)
  if (violations.length) throw new Error(`ediel_rule_edition_registry_invalid:${violations.join('; ')}`)
  const rules = entries.map((entry) => entry.rule)
  const editionHash = editionHashOf(rules, sources)
  const editionDataHash = editionDataHashOf(rules)
  const index = fs.readFileSync(path.join(root, INDEX_FILE), 'utf8')
  if (!index.includes(`EDIEL_RULE_EDITION_HASH = '${editionHash}'`) || !index.includes(`EDIEL_RULE_EDITION_DATA_HASH = '${editionDataHash}'`)) {
    throw new Error('ediel_rule_edition_index_stale: kör node scripts/generate-ediel-rule-index.cjs')
  }
  return { editionDataHash, editionHash, fullDataHash: fullDataHashOf(rules), regler: editionData(sqlSubset(rules)).regler, schema: SCHEMA }
}

/** Datahashen räknad på nytt ur en publicerad utgåvas data (v2 med fullDataHash, annars v1). */
function dataHashOfPublished(edition) {
  if (typeof edition.fullDataHash === 'string') return editionDataHashV2(edition.regler, edition.fullDataHash)
  return sha256(JSON.stringify({ regler: edition.regler, schema: 'gridex-ediel-rule-edition-data-v1' }))
}

function renderBlock(edition) {
  const literal = JSON.stringify(edition).replaceAll("'", "''")
  return [
    `${BEGIN} ${edition.editionDataHash}`,
    'INSERT INTO gridex_ediel_rules.editions(edition_data_hash, edition_hash, edition)',
    `SELECT value->>'editionDataHash', value->>'editionHash', value FROM (SELECT '${literal}'::jsonb value) edition;`,
    END,
  ].join('\n')
}

function renderPublished(edition, file) {
  return [
    '// GENERERAD FIL. Ändra inte för hand.',
    '// Skapas av: node scripts/generate-ediel-rule-edition-sql.cjs --migration <fil>',
    '// Kontrolleras av: node scripts/generate-ediel-rule-edition-sql.cjs --check',
    '',
    '/** Den senast publicerade regelutgåvan i supabase/migrations. */',
    'export const EDIEL_RULE_EDITION_PUBLISHED = {',
    `  dataHash: '${edition.editionDataHash}',`,
    `  sourceHash: '${edition.editionHash}',`,
    `  migration: '${file}',`,
    '} as const',
    '',
  ].join('\n')
}

/** Alla publicerade utgåvor i migreringsordning: [{ file, edition }]. */
function publishedEditions(root) {
  const dir = path.join(root, MIGRATIONS_DIR)
  const published = []
  for (const file of fs.readdirSync(dir).filter((name) => /^\d{14}_.+\.sql$/.test(name)).sort()) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8')
    for (const match of text.matchAll(BLOCK)) {
      published.push({ file: `${MIGRATIONS_DIR}/${file}`, edition: JSON.parse(match[1].replaceAll("''", "'")) })
    }
  }
  return published
}

/** Fel som en lista; tom lista betyder att den publicerade utgåvan har registrets datahash. */
function checkPublished(root) {
  const current = buildEdition(root)
  const all = publishedEditions(root)
  const latest = all.at(-1)
  if (!latest) return ['ingen regelutgåva är publicerad i supabase/migrations']
  const fel = []
  for (const { file, edition } of all) {
    if (dataHashOfPublished(edition) !== edition.editionDataHash) fel.push(`${file}: datahashen stämmer inte med utgåvans data`)
  }
  if (latest.edition.editionDataHash !== current.editionDataHash) {
    fel.push(
      `${latest.file} publicerar datahash ${latest.edition.editionDataHash}, men registret har ${current.editionDataHash}. ` +
        'Skapa en ny migrering med platshållaren och kör node scripts/generate-ediel-rule-edition-sql.cjs --migration <fil>.',
    )
  }
  const publishedFile = path.join(root, PUBLISHED_FILE)
  const expected = renderPublished(latest.edition, latest.file)
  if (!fs.existsSync(publishedFile) || fs.readFileSync(publishedFile, 'utf8') !== expected) {
    fel.push(`${PUBLISHED_FILE} pekar inte på ${latest.file}. Kör generatorn med --migration.`)
  }
  return fel
}

function publish(root, target) {
  const content = fs.readFileSync(target, 'utf8')
  if (!content.includes(PLACEHOLDER)) throw new Error('Platshållaren saknas: en publicerad utgåva skrivs aldrig om')
  const edition = buildEdition(root)
  const latest = publishedEditions(root).at(-1)
  if (latest && latest.edition.editionDataHash === edition.editionDataHash && latest.edition.editionHash === edition.editionHash) {
    throw new Error(`Utgåvan ${edition.editionDataHash} är redan publicerad i ${latest.file}`)
  }
  fs.writeFileSync(target, content.replace(PLACEHOLDER, () => renderBlock(edition)))
  const file = `${MIGRATIONS_DIR}/${path.basename(target)}`
  fs.writeFileSync(path.join(root, PUBLISHED_FILE), renderPublished(edition, file))
  return edition
}

module.exports = { BLOCK, PLACEHOLDER, buildEdition, checkPublished, dataHashOfPublished, publish, publishedEditions, renderBlock }

if (require.main === module) {
  const root = path.resolve(__dirname, '..')
  const argv = process.argv.slice(2)
  if (argv.includes('--check')) {
    const fel = checkPublished(root)
    if (fel.length) {
      for (const text of fel) console.error(text)
      process.exit(1)
    }
    console.log('Den senast publicerade regelutgåvan har registrets datahash.')
  } else {
    const index = argv.indexOf('--migration')
    if (index < 0 || !argv[index + 1]) {
      console.error('Användning: node scripts/generate-ediel-rule-edition-sql.cjs --migration <fil> | --check')
      process.exit(1)
    }
    const edition = publish(root, path.resolve(argv[index + 1]))
    console.log(`Publicerade regelutgåvan ${edition.editionDataHash} (källa ${edition.editionHash}, ${Object.keys(edition.regler).length} regler).`)
  }
}
