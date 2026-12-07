#!/usr/bin/env node
'use strict'

// Kontroll av Ediel-regelregistret. Körs i CI via vitest
// (__tests__/ediel-rule-registry.test.ts), inte som eget npm-skript.
// Kontrollerar unika id, källa per period, perioder utan överlapp, att
// explainRule fungerar för varje regel, att indexet är aktuellt och att
// lib/ediel/rules inte importerar något utanför sig själv.

const fs = require('node:fs')
const path = require('node:path')
const {
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  discoverRuleFiles,
  editionHashOf,
  loadRules,
  renderIndex,
} = require('./generate-ediel-rule-index.cjs')

function importedModules(source) {
  const modules = []
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) {
    modules.push(match[1])
  }
  return modules
}

function sourceFiles(root) {
  const files = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.ts')) files.push(full)
    }
  }
  walk(path.join(root, RULES_DIR))
  return files.sort()
}

/** Statisk importkontroll: inga beroenden utanför rules/, inga regelfiler som importerar registret. */
function checkImports(root) {
  const violations = []
  const rulesRoot = path.join(root, RULES_DIR)
  for (const absolute of sourceFiles(root)) {
    const relative = path.relative(root, absolute).replaceAll('\\', '/')
    const isRegistry = /\/(?:registry|index\.generated)\.ts$/.test(relative)
    for (const name of importedModules(fs.readFileSync(absolute, 'utf8'))) {
      const target = name.startsWith('@/')
        ? path.join(root, name.slice(2))
        : name.startsWith('.')
          ? path.resolve(path.dirname(absolute), name)
          : null
      if (!target || !(target + path.sep).startsWith(rulesRoot + path.sep)) {
        violations.push(`${relative}: importerar ${name} utanför ${RULES_DIR}`)
      } else if (!isRegistry && /(?:^|[\\/])(?:registry|index\.generated)$/.test(target.replace(/\.ts$/, ''))) {
        violations.push(`${relative}: importerar registret (cirkulärt beroende)`)
      }
    }
  }
  return violations
}

function checkEdielRuleRegistry(root = path.resolve(__dirname, '..')) {
  const violations = [...checkImports(root)]
  let entries
  try {
    entries = loadRules(root)
  } catch (error) {
    return [...violations, `regler kunde inte laddas: ${error.message}`]
  }

  const { validateRule } = createLoader(root)(path.join(root, RULES_DIR, 'defineRule.ts'))
  const seen = new Map()
  for (const { file, rule } of entries) {
    if (!rule || typeof rule !== 'object') {
      violations.push(`${file}: saknar default-export från defineRule`)
      continue
    }
    if (seen.has(rule.id)) violations.push(`${file}: id ${rule.id} finns redan i ${seen.get(rule.id)}`)
    seen.set(rule.id, file)
    if (path.basename(file, '.ts') !== rule.id) violations.push(`${file}: filnamnet ska vara lika med id ${rule.id}`)
    for (const fel of validateRule(rule)) violations.push(`${file}: ${fel}`)
  }

  const indexPath = path.join(root, INDEX_FILE)
  const current = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : ''
  if (current !== renderIndex(entries)) {
    violations.push(`${INDEX_FILE}: inte aktuell, kör node scripts/generate-ediel-rule-index.cjs`)
    return violations
  }

  let registry
  try {
    registry = createLoader(root, { allowRegistry: true })(path.join(root, RULES_DIR, 'registry.ts'))
  } catch (error) {
    return [...violations, `registret kunde inte laddas: ${error.message}`]
  }
  if (registry.editionHash() !== editionHashOf(entries.map((entry) => entry.rule))) {
    violations.push(`${INDEX_FILE}: editionHash stämmer inte med reglerna`)
  }
  for (const { file, rule } of entries) {
    const dates = rule.perioder.map((period) => period.giltigFran ?? period.giltigTill ?? '2026-01-01')
    for (const datum of dates) {
      try {
        const text = registry.explainRule(rule.id, `${datum}T12:00:00+01:00`)
        if (!text.includes(rule.id) || !text.includes('Källa:') || !text.includes('Vid fel:')) {
          violations.push(`${file}: explainRule saknar id, källa eller vid fel för ${datum}`)
        }
      } catch (error) {
        violations.push(`${file}: explainRule kastar för ${datum}: ${error.message}`)
      }
    }
  }
  return violations
}

module.exports = { checkEdielRuleRegistry, discoverRuleFiles }

if (require.main === module) {
  const violations = checkEdielRuleRegistry()
  if (violations.length) {
    console.error(`Ediel-regelregistret: ${violations.length} fel`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log('Ediel-regelregistret är giltigt.')
}
