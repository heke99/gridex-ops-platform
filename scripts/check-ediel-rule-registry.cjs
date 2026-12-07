#!/usr/bin/env node
'use strict'

// Kontroll av Ediel-regelregistret. Körs i CI via vitest
// (__tests__/ediel-rule-registry.test.ts), inte som eget npm-skript.
// Kontrollerar:
// - att varje .ts under rules/ är en känd infrastrukturfil eller <kategori>/<ID>.ts;
// - att regler är skapade med defineRule, med unikt id lika med filnamnet;
// - källa per period och perioder utan överlapp;
// - att explainRule fungerar för varje regel;
// - att indexet och utgåvans hash är aktuella;
// - att rules/ inte importerar något utanför sig själv (utom lib/time/stockholm.ts)
//   och inte läser klockan.

const fs = require('node:fs')
const path = require('node:path')
const {
  ALLOWED_EXTERNAL,
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  editionHashOf,
  listRuleTree,
  loadRules,
  renderIndex,
} = require('./generate-ediel-rule-index.cjs')

const CLOCK_READS = [
  { pattern: /\bDate\.now\s*\(/, text: 'Date.now()' },
  { pattern: /\bnew\s+Date\s*\(\s*\)/, text: 'new Date() utan argument' },
]

function importedModules(source) {
  const modules = []
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) {
    modules.push(match[1])
  }
  return modules
}

/** Statisk kontroll: importgräns, inga cirkulära importer och ingen klocka. */
function checkSources(root) {
  const violations = []
  const rulesRoot = path.join(root, RULES_DIR)
  const external = new Set(ALLOWED_EXTERNAL.map((file) => path.join(root, file)))
  for (const relativeToRules of listRuleTree(root)) {
    const absolute = path.join(rulesRoot, relativeToRules)
    const relative = `${RULES_DIR}/${relativeToRules}`
    const isRegistry = relativeToRules === 'registry.ts' || relativeToRules === 'index.generated.ts'
    const source = fs.readFileSync(absolute, 'utf8')
    for (const { pattern, text } of CLOCK_READS) {
      if (pattern.test(source)) violations.push(`${relative}: läser klockan (${text})`)
    }
    for (const name of importedModules(source)) {
      const target = name.startsWith('@/')
        ? path.join(root, name.slice(2))
        : name.startsWith('.')
          ? path.resolve(path.dirname(absolute), name)
          : null
      const inside = target !== null && (target + path.sep).startsWith(rulesRoot + path.sep)
      if (!inside && !(target !== null && external.has(`${target.replace(/\.ts$/, '')}.ts`))) {
        violations.push(`${relative}: importerar ${name} utanför ${RULES_DIR}`)
      } else if (inside && !isRegistry && /(?:^|[\\/])(?:registry|index\.generated)$/.test(target.replace(/\.ts$/, ''))) {
        violations.push(`${relative}: importerar registret (cirkulärt beroende)`)
      }
    }
  }
  return violations
}

function checkEdielRuleRegistry(root = path.resolve(__dirname, '..')) {
  const violations = [...checkSources(root)]
  let loaded
  try {
    loaded = loadRules(root)
  } catch (error) {
    return [...violations, `regler kunde inte laddas: ${error.message}`]
  }
  const { entries, sources } = loaded
  violations.push(...loaded.violations)

  const { validateRule } = createLoader(root)(path.join(root, RULES_DIR, 'defineRule.ts'))
  const seen = new Map()
  for (const { file, rule } of entries) {
    if (seen.has(rule.id)) violations.push(`${file}: id ${rule.id} finns redan i ${seen.get(rule.id)}`)
    seen.set(rule.id, file)
    for (const fel of validateRule(rule)) violations.push(`${file}: ${fel}`)
  }

  const indexPath = path.join(root, INDEX_FILE)
  const current = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : ''
  if (current !== renderIndex(entries, sources)) {
    violations.push(`${INDEX_FILE}: inte aktuell, kör node scripts/generate-ediel-rule-index.cjs`)
    return violations
  }

  let registry
  try {
    registry = createLoader(root, { allowRegistry: true })(path.join(root, RULES_DIR, 'registry.ts'))
  } catch (error) {
    return [...violations, `registret kunde inte laddas: ${error.message}`]
  }
  if (registry.editionHash() !== editionHashOf(entries.map((entry) => entry.rule), sources)) {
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

module.exports = { checkEdielRuleRegistry }

if (require.main === module) {
  const violations = checkEdielRuleRegistry()
  if (violations.length) {
    console.error(`Ediel-regelregistret: ${violations.length} fel`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log('Ediel-regelregistret är giltigt.')
}
