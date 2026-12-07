#!/usr/bin/env node
'use strict'

// Publicerar Ediel-regelregistrets utgåva i databasen med en ny framåtmigrering.
// Mönster: scripts/generate-ediel-common-header-source.cjs. En publicerad
// migrering skrivs aldrig om; en ändrad utgåva kräver en ny migrering.
//
// Användning:
//   node scripts/generate-ediel-rule-edition-sql.cjs --migration supabase/migrations/<ny>.sql
//     Ersätter platshållaren `-- EDIEL RULE EDITION PLACEHOLDER` med utgåvan.
//   node scripts/generate-ediel-rule-edition-sql.cjs --check
//     Kontrollerar att den senast publicerade utgåvan i migreringarna är lika med
//     registrets utgåva (samma editionHash och samma perioder och parametrar).

const fs = require('node:fs')
const path = require('node:path')
const { INDEX_FILE, editionHashOf, loadRules } = require('./generate-ediel-rule-index.cjs')

const PLACEHOLDER = '-- EDIEL RULE EDITION PLACEHOLDER'
const BEGIN = '-- BEGIN EDIEL RULE EDITION'
const END = '-- END EDIEL RULE EDITION'
const SCHEMA = 'gridex-ediel-rule-edition-v1'
const MIGRATIONS_DIR = 'supabase/migrations'
const BLOCK = /-- BEGIN EDIEL RULE EDITION [0-9a-f]{64}\nINSERT INTO gridex_ediel_rules\.editions\(edition_hash, edition\)\nSELECT value->>'editionHash', value FROM \(SELECT '((?:[^']|'')*)'::jsonb value\) edition;\n-- END EDIEL RULE EDITION/g

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined || typeof value[key] === 'function') continue
      out[key] = canonical(value[key])
    }
    return out
  }
  return value
}

/** Utgåvan som SQL läser: perioder och parametrar per regel, med registrets editionHash. */
function buildEdition(root) {
  const sourceViolations = require('./check-ediel-rule-registry.cjs').checkSources(root)
  if (sourceViolations.length) throw new Error(`ediel_rule_edition_registry_invalid:${sourceViolations.join('; ')}`)
  const { entries, sources, violations } = loadRules(root)
  if (violations.length) throw new Error(`ediel_rule_edition_registry_invalid:${violations.join('; ')}`)
  const rules = entries.map((entry) => entry.rule)
  const editionHash = editionHashOf(rules, sources)
  const index = fs.readFileSync(path.join(root, INDEX_FILE), 'utf8')
  if (!index.includes(`EDIEL_RULE_EDITION_HASH = '${editionHash}'`)) {
    throw new Error(`ediel_rule_edition_index_stale: kör node scripts/generate-ediel-rule-index.cjs`)
  }
  const regler = {}
  for (const rule of [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    regler[rule.id] = {
      perioder: rule.perioder.map((period) => ({
        giltigFran: period.giltigFran,
        giltigTill: period.giltigTill,
        lage: period.lage,
        matrisId: [...period.matrisId],
        params: period.params,
        sakerhet: period.sakerhet,
      })),
    }
  }
  return canonical({ editionHash, regler, schema: SCHEMA })
}

function renderBlock(edition) {
  const literal = JSON.stringify(edition).replaceAll("'", "''")
  return [
    `${BEGIN} ${edition.editionHash}`,
    'INSERT INTO gridex_ediel_rules.editions(edition_hash, edition)',
    `SELECT value->>'editionHash', value FROM (SELECT '${literal}'::jsonb value) edition;`,
    END,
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

/** Fel som en lista; tom lista betyder att databasens utgåva är lika med registrets. */
function checkPublished(root) {
  const current = buildEdition(root)
  const latest = publishedEditions(root).at(-1)
  if (!latest) return ['ingen regelutgåva är publicerad i supabase/migrations']
  if (JSON.stringify(canonical(latest.edition)) !== JSON.stringify(current)) {
    return [
      `${latest.file} publicerar ${latest.edition.editionHash}, men registret är ${current.editionHash}. ` +
        'Skapa en ny migrering med platshållaren och kör node scripts/generate-ediel-rule-edition-sql.cjs --migration <fil>.',
    ]
  }
  return []
}

function publish(root, target) {
  const content = fs.readFileSync(target, 'utf8')
  if (!content.includes(PLACEHOLDER)) throw new Error('Platshållaren saknas: en publicerad utgåva skrivs aldrig om')
  const edition = buildEdition(root)
  fs.writeFileSync(target, content.replace(PLACEHOLDER, () => renderBlock(edition)))
  return edition
}

module.exports = { PLACEHOLDER, buildEdition, checkPublished, publish, publishedEditions, renderBlock }

if (require.main === module) {
  const root = path.resolve(__dirname, '..')
  const argv = process.argv.slice(2)
  if (argv.includes('--check')) {
    const fel = checkPublished(root)
    if (fel.length) {
      for (const text of fel) console.error(text)
      process.exit(1)
    }
    console.log('Den senast publicerade regelutgåvan är lika med registrets utgåva.')
  } else {
    const index = argv.indexOf('--migration')
    if (index < 0 || !argv[index + 1]) {
      console.error('Användning: node scripts/generate-ediel-rule-edition-sql.cjs --migration <fil> | --check')
      process.exit(1)
    }
    const edition = publish(root, path.resolve(argv[index + 1]))
    console.log(`Publicerade regelutgåvan ${edition.editionHash} (${Object.keys(edition.regler).length} regler).`)
  }
}
