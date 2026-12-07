#!/usr/bin/env node
'use strict'

// Skapar lib/ediel/rules/index.generated.ts ur regelfilerna under
// lib/ediel/rules/<kategori>/<ID>.ts och räknar fram utgåvans hash.
// Användning: node scripts/generate-ediel-rule-index.cjs [--check]

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const ts = require('typescript')

const RULES_DIR = 'lib/ediel/rules'
const INDEX_FILE = `${RULES_DIR}/index.generated.ts`
const NOT_RULE_DIRS = new Set(['calendar', 'generated'])
const REGISTRY_MODULES = new Set(['registry.ts', 'index.generated.ts'])

function normalize(file) {
  return file.replaceAll('\\', '/')
}

/** Regelfiler: en nivå ned under rules/, utom kalender och genererat. Sorterade. */
function discoverRuleFiles(root) {
  const base = path.join(root, RULES_DIR)
  const files = []
  for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
    if (!dir.isDirectory() || NOT_RULE_DIRS.has(dir.name)) continue
    for (const entry of fs.readdirSync(path.join(base, dir.name), { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.ts') && !/\.(?:test|spec)\.ts$/.test(entry.name)) {
        files.push(normalize(path.join(RULES_DIR, dir.name, entry.name)))
      }
    }
  }
  return files.sort()
}

/**
 * TS-laddare som bara får läsa filer under lib/ediel/rules. Med
 * allowRegistry=false vägrar den registry.ts och index.generated.ts, vilket
 * stoppar cirkulära importer från regelfiler.
 */
function createLoader(root, { allowRegistry = false } = {}) {
  const rulesRoot = path.join(root, RULES_DIR) + path.sep
  const cache = new Map()
  function load(file) {
    const absolute = path.extname(file) === '.ts' ? file : `${file}.ts`
    if (!absolute.startsWith(rulesRoot)) {
      throw new Error(`ediel_rule_import_outside_rules:${normalize(path.relative(root, absolute))}`)
    }
    const relativeToRules = normalize(path.relative(rulesRoot, absolute))
    if (!allowRegistry && REGISTRY_MODULES.has(relativeToRules)) {
      throw new Error(`ediel_rule_imports_registry:${relativeToRules}`)
    }
    if (cache.has(absolute)) return cache.get(absolute).exports
    const module = { exports: {} }
    cache.set(absolute, module)
    const output = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText
    const localRequire = (name) => {
      if (name.startsWith('@/')) return load(path.join(root, name.slice(2)))
      if (name.startsWith('.')) return load(path.resolve(path.dirname(absolute), name))
      throw new Error(`ediel_rule_runtime_dependency:${name}`)
    }
    new Function('require', 'module', 'exports', output)(localRequire, module, module.exports)
    return module.exports
  }
  return load
}

/** Laddar alla regler. Returnerar [{ file, rule }] i filordning. */
function loadRules(root) {
  const load = createLoader(root)
  return discoverRuleFiles(root).map((file) => ({ file, rule: load(path.join(root, file)).default }))
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      const child = value[key]
      if (child === undefined || typeof child === 'function') continue
      out[key] = canonical(child)
    }
    return out
  }
  return value
}

/** sha256 över alla regler och perioder i id-ordning (kanonisk JSON utan funktioner). */
function editionHashOf(rules) {
  const sorted = [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return crypto.createHash('sha256').update(JSON.stringify(canonical(sorted))).digest('hex')
}

function identifier(id) {
  return `regel_${String(id).replace(/[^A-Za-z0-9]/g, '_')}`
}

function renderIndex(entries) {
  const lines = [
    '// GENERERAD FIL. Ändra inte för hand.',
    '// Skapas av: node scripts/generate-ediel-rule-index.cjs',
    '// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)',
    '',
  ]
  for (const { file, rule } of entries) {
    const relative = `./${normalize(path.relative(RULES_DIR, file)).replace(/\.ts$/, '')}`
    lines.push(`import ${identifier(rule.id)} from '${relative}'`)
  }
  lines.push('', 'export const ALL_RULES = [')
  for (const { rule } of entries) lines.push(`  ${identifier(rule.id)},`)
  lines.push('] as const', '')
  lines.push('/** sha256 över alla regler och perioder (kanonisk JSON, utan funktioner). */')
  lines.push(`export const EDIEL_RULE_EDITION_HASH = '${editionHashOf(entries.map((entry) => entry.rule))}'`, '')
  return lines.join('\n')
}

module.exports = {
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  discoverRuleFiles,
  editionHashOf,
  loadRules,
  renderIndex,
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..')
  const expected = renderIndex(loadRules(root))
  const target = path.join(root, INDEX_FILE)
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
    if (current !== expected) {
      console.error(`${INDEX_FILE} är inte aktuell. Kör: node scripts/generate-ediel-rule-index.cjs`)
      process.exit(1)
    }
    console.log(`${INDEX_FILE} är aktuell.`)
  } else {
    fs.writeFileSync(target, expected)
    console.log(`Skrev ${INDEX_FILE}.`)
  }
}
