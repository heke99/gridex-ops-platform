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
// Den enda tillåtna filen utanför rules/. Den har inga egna importer.
const ALLOWED_EXTERNAL = ['lib/time/stockholm.ts']
// Infrastrukturfiler i rules/. Alla andra .ts-filer måste vara <kategori>/<ID>.ts.
const INFRA_FILES = new Set([
  'calendar/sfs1930_173.ts',
  'defineRule.ts',
  'index.generated.ts',
  'registry.ts',
  'tid.ts',
  'utvarderare/frist.ts',
  'utvarderare/index.ts',
])
const RESERVED_DIRS = new Set(['calendar', 'utvarderare'])
const RULE_FILE = /^([a-z]+)\/([A-Z0-9][A-Z0-9-]*)\.ts$/
const REGISTRY_MODULES = new Set(['registry.ts', 'index.generated.ts'])
const HASHED_EXTRA = [`${RULES_DIR}/registry.ts`]

function normalize(file) {
  return file.replaceAll('\\', '/')
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')

/**
 * Går igenom rules/ en gång. Ger alla .ts-filer (relativa till rules/), regelfilerna
 * (<kategori>/<ID>.ts utanför reserverade kataloger) och fel för symlänkar,
 * filer som inte är .ts och filer som varken är infrastruktur eller regelfiler.
 */
function scanRuleTree(root) {
  const base = path.join(root, RULES_DIR)
  const files = []
  const ruleFiles = []
  const violations = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const relative = normalize(path.relative(base, full))
      if (entry.isSymbolicLink()) violations.push(`${RULES_DIR}/${relative}: symlänkar är inte tillåtna`)
      else if (entry.isDirectory()) walk(full)
      else if (!entry.name.endsWith('.ts') || /\.d\.ts$/.test(entry.name)) {
        violations.push(`${RULES_DIR}/${relative}: bara .ts-filer är tillåtna`)
      } else files.push(relative)
    }
  }
  walk(base)
  files.sort()
  for (const relative of files) {
    if (INFRA_FILES.has(relative)) continue
    const match = RULE_FILE.exec(relative)
    if (!match || RESERVED_DIRS.has(match[1])) {
      violations.push(`${RULES_DIR}/${relative}: varken infrastrukturfil eller regelfil på <kategori>/<ID>.ts`)
    } else {
      ruleFiles.push(`${RULES_DIR}/${relative}`)
    }
  }
  return { files, ruleFiles, violations: violations.sort() }
}

/** Gemensam transpilering av TS till CommonJS för laddaren och determinismtestet. */
function transpile(text) {
  return ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
}

/**
 * TS-laddare som bara får läsa filer under lib/ediel/rules och den importfria
 * lib/time/stockholm.ts. Med allowRegistry=false vägrar den registry.ts och
 * index.generated.ts, vilket stoppar cirkulära importer från regelfiler.
 * `sources` samlar texten för varje laddad fil (för utgåvans hash).
 */
function createLoader(rootIn, { allowRegistry = false, transpiled = new Map() } = {}) {
  const root = path.resolve(rootIn)
  const rulesRoot = path.join(root, RULES_DIR) + path.sep
  const external = new Set(ALLOWED_EXTERNAL.map((file) => path.join(root, file)))
  const cache = new Map()
  const sources = new Map()
  function load(file) {
    const absolute = path.extname(file) === '.ts' ? file : `${file}.ts`
    const relative = normalize(path.relative(root, absolute))
    if (!absolute.startsWith(rulesRoot) && !external.has(absolute)) {
      throw new Error(`ediel_rule_import_outside_rules:${relative}`)
    }
    if (!allowRegistry && REGISTRY_MODULES.has(normalize(path.relative(rulesRoot, absolute)))) {
      throw new Error(`ediel_rule_imports_registry:${relative}`)
    }
    if (cache.has(absolute)) return cache.get(absolute).exports
    const module = { exports: {} }
    cache.set(absolute, module)
    const text = fs.readFileSync(absolute, 'utf8')
    sources.set(relative, sha256(text.replace(/\r\n/g, '\n')))
    // `transpiled` kan delas mellan laddare, så att en andra laddning inte kör TypeScript-kompilatorn.
    if (!transpiled.has(absolute)) transpiled.set(absolute, transpile(text))
    const output = transpiled.get(absolute)
    const localRequire = (name) => {
      if (name.startsWith('@/')) return load(path.join(root, name.slice(2)))
      if (name.startsWith('.')) return load(path.resolve(path.dirname(absolute), name))
      throw new Error(`ediel_rule_runtime_dependency:${name}`)
    }
    new Function('require', 'module', 'exports', output)(localRequire, module, module.exports)
    return module.exports
  }
  load.sources = sources
  return load
}

/**
 * Laddar alla regler. Ett fel i en fil blir en violation, inte en krasch.
 * Returnerar { entries: [{ file, rule }], sources, violations }.
 */
function loadRules(root) {
  const { ruleFiles, violations } = scanRuleTree(root)
  const load = createLoader(root)
  const { isDefinedRule } = load(path.join(root, RULES_DIR, 'defineRule.ts'))
  const entries = []
  for (const file of ruleFiles) {
    let rule
    try {
      rule = load(path.join(root, file)).default
    } catch (error) {
      violations.push(`${file}: kunde inte laddas: ${error.message}`)
      continue
    }
    if (!isDefinedRule(rule)) {
      violations.push(`${file}: default-export saknas eller är inte skapad med defineRule`)
      continue
    }
    const [kategori, name] = file.slice(RULES_DIR.length + 1).replace(/\.ts$/, '').split('/')
    if (name !== rule.id) violations.push(`${file}: filnamnet ska vara lika med id ${rule.id}`)
    // validateRule kräver en känd kategori; katalogen ska vara lika med den.
    if (kategori !== rule.kategori) violations.push(`${file}: katalogen ska vara lika med kategori ${rule.kategori}`)
    entries.push({ file, rule })
  }
  // registry.ts laddas inte av reglerna men styr periodval och utfall; den ingår i hashen.
  for (const file of HASHED_EXTRA) {
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    load.sources.set(file, sha256(text.replace(/\r\n/g, '\n')))
  }
  const sources = [...load.sources.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  return { entries, sources, violations }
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

/**
 * sha256 över alla regler och perioder i id-ordning (kanonisk JSON) och över
 * källtexten till varje fil som reglerna laddar: regelfilerna, defineRule,
 * utvärderarna, tid.ts, helgdagstabellen och lib/time/stockholm.ts, samt registry.ts.
 */
function editionHashOf(rules, sources) {
  const sorted = [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return sha256(JSON.stringify({ kallkod: sources, regler: canonical(sorted) }))
}

/**
 * Det som publiceras till SQL: per regel allt som påverkar beteendet
 * (kategori, steg, scope, helgflytt, hela utvardering, vidFel, kraverBilateral)
 * och perioder (giltigFran, giltigTill, lage, params), i kanonisk JSON och id-ordning.
 * Kommentarer, formatering, namn, beskrivningar, källor, säkerhet och matris-ID ingår inte.
 */
function editionData(rules) {
  const regler = {}
  for (const rule of [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    regler[rule.id] = {
      perioder: rule.perioder.map((period) => ({
        giltigFran: period.giltigFran,
        giltigTill: period.giltigTill,
        lage: period.lage,
        params: period.params,
      })),
      helgflytt: rule.helgflytt ?? null,
      kategori: rule.kategori,
      kraverBilateral: rule.kraverBilateral ?? false,
      scope: rule.scope,
      steg: rule.steg,
      utvardering: rule.utvardering,
      vidFel: rule.vidFel,
    }
  }
  return canonical({ regler, schema: 'gridex-ediel-rule-edition-data-v1' })
}

/** sha256 över editionData: ändras bara när det SQL läser ändras. */
function editionDataHashOf(rules) {
  return sha256(JSON.stringify(editionData(rules)))
}

function identifier(id) {
  return `regel_${String(id).replace(/[^A-Za-z0-9]/g, '_')}`
}

function renderIndex(entries, sources) {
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
  lines.push('/** sha256 över regler, perioder och källtexten som reglerna laddar. */')
  lines.push(`export const EDIEL_RULE_EDITION_HASH = '${editionHashOf(entries.map((entry) => entry.rule), sources)}'`, '')
  lines.push('/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */')
  lines.push(`export const EDIEL_RULE_EDITION_DATA_HASH = '${editionDataHashOf(entries.map((entry) => entry.rule))}'`, '')
  return lines.join('\n')
}

module.exports = {
  ALLOWED_EXTERNAL,
  INFRA_FILES,
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  editionData,
  editionDataHashOf,
  editionHashOf,
  loadRules,
  renderIndex,
  scanRuleTree,
  transpile,
}

if (require.main === module) {
  const root = path.resolve(__dirname, '..')
  // Kör aldrig regelkod som inte klarar den statiska kontrollen.
  const sourceViolations = require('./check-ediel-rule-registry.cjs').checkSources(root)
  if (sourceViolations.length) {
    console.error(`Regelträdet klarar inte den statiska kontrollen (${sourceViolations.length}); inget laddas.`)
    for (const violation of sourceViolations) console.error(`- ${violation}`)
    process.exit(1)
  }
  const { entries, sources, violations } = loadRules(root)
  if (violations.length) {
    console.error(`Regelträdet har ${violations.length} fel; indexet skrivs inte.`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  const expected = renderIndex(entries, sources)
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
