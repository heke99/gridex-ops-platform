#!/usr/bin/env node
'use strict'

// Skapar lib/ediel/rules/index.generated.ts ur regelfilerna under
// lib/ediel/rules/<kategori>/<ID>.ts och de genererade regeldata i
// lib/ediel/rules/generated/*.json (scripts/generate-ediel-rules.cjs), och
// räknar fram utgåvans hash över båda. Handskrivna regler vinner vid ID-krock;
// krocken skrivs i indexet (EDIEL_RULE_ID_COLLISIONS).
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
  'utvarderare/matrisrad.ts',
])
const RESERVED_DIRS = new Set(['calendar', 'utvarderare', 'generated', 'overrides'])
// Kataloger med JSON-data i rules/ (bara direkt i katalogen, inga underkataloger).
const DATA_DIRS = new Set(['generated', 'overrides'])
const GENERATED_DIR = `${RULES_DIR}/generated`
const GENERATED_MANIFEST = `${GENERATED_DIR}/manifest.json`
const GENERATED_FILE = /^generated\/[a-z0-9][a-z0-9.-]*\.json$/
const RULE_FILE = /^([a-z]+)\/([A-Z0-9][A-Z0-9-]*)\.ts$/
const REGISTRY_MODULES = new Set(['registry.ts', 'index.generated.ts'])
const HASHED_EXTRA = [`${RULES_DIR}/registry.ts`]

function normalize(file) {
  return file.replaceAll('\\', '/')
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex')

/**
 * Går igenom rules/ en gång. Ger alla .ts-filer (relativa till rules/), regelfilerna
 * (<kategori>/<ID>.ts utanför reserverade kataloger), JSON-filerna i generated/ och
 * overrides/ (dataFiles) och fel för symlänkar, filer som inte är .ts och filer som
 * varken är infrastruktur eller regelfiler.
 */
function scanRuleTree(root) {
  const base = path.join(root, RULES_DIR)
  const files = []
  const ruleFiles = []
  const dataFiles = []
  const violations = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const relative = normalize(path.relative(base, full))
      const [topp, ...rest] = relative.split('/')
      if (entry.isSymbolicLink()) violations.push(`${RULES_DIR}/${relative}: symlänkar är inte tillåtna`)
      else if (DATA_DIRS.has(topp) && rest.length > 0) {
        if (rest.length === 1 && entry.isFile() && entry.name.endsWith('.json')) dataFiles.push(relative)
        else violations.push(`${RULES_DIR}/${relative}: bara .json-filer direkt i ${topp}/ är tillåtna`)
      } else if (entry.isDirectory()) walk(full)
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
  dataFiles.sort()
  return { files, ruleFiles, dataFiles, violations: violations.sort() }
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
 * JSON läses bara ur lib/ediel/rules/generated/ (registrets genererade regler).
 * `sources` samlar texten för varje laddad fil (för utgåvans hash).
 */
function createLoader(rootIn, { allowRegistry = false, transpiled = new Map() } = {}) {
  const root = path.resolve(rootIn)
  const rulesRoot = path.join(root, RULES_DIR) + path.sep
  const external = new Set(ALLOWED_EXTERNAL.map((file) => path.join(root, file)))
  const cache = new Map()
  const sources = new Map()
  function load(file) {
    if (path.extname(file) === '.json') {
      const relativeJson = normalize(path.relative(path.join(root, RULES_DIR), file))
      if (!GENERATED_FILE.test(relativeJson)) throw new Error(`ediel_rule_json_outside_generated:${normalize(path.relative(root, file))}`)
      if (cache.has(file)) return cache.get(file).exports
      const text = fs.readFileSync(file, 'utf8')
      sources.set(normalize(path.relative(root, file)), sha256(text.replace(/\r\n/g, '\n')))
      const module = { exports: JSON.parse(text) }
      cache.set(file, module)
      return module.exports
    }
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
 * Läser de genererade reglerna enligt generated/manifest.json. Varje fil i
 * generated/ ska stå i manifestet med rätt sha256.
 * Ger { files, rules: [{ file, rule }], manifestHash, violations }.
 */
function loadGenerated(root, dataFiles) {
  const violations = []
  const generated = dataFiles.filter((file) => file.startsWith('generated/'))
  const manifestPath = path.join(root, GENERATED_MANIFEST)
  if (!fs.existsSync(manifestPath)) {
    for (const file of generated) violations.push(`${RULES_DIR}/${file}: generated/ saknar manifest.json`)
    return { files: [], rules: [], manifestHash: null, violations }
  }
  const manifestText = fs.readFileSync(manifestPath, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(manifestText)
  } catch (error) {
    return { files: [], rules: [], manifestHash: null, violations: [`${GENERATED_MANIFEST}: kan inte tolkas (${error.message})`] }
  }
  const listade = Array.isArray(manifest.filer) ? manifest.filer : []
  const files = []
  const rules = []
  for (const { fil, sha256: forvantad, regler } of listade) {
    const relative = `generated/${fil}`
    if (typeof fil !== 'string' || !GENERATED_FILE.test(relative) || fil === 'manifest.json') {
      violations.push(`${GENERATED_MANIFEST}: ogiltigt filnamn ${String(fil)}`)
      continue
    }
    const absolute = path.join(root, RULES_DIR, relative)
    if (!fs.existsSync(absolute)) {
      violations.push(`${RULES_DIR}/${relative}: står i manifestet men saknas`)
      continue
    }
    const text = fs.readFileSync(absolute, 'utf8')
    if (sha256(text) !== forvantad) violations.push(`${RULES_DIR}/${relative}: sha256 stämmer inte med manifestet`)
    let data
    try {
      data = JSON.parse(text)
    } catch (error) {
      violations.push(`${RULES_DIR}/${relative}: kan inte tolkas (${error.message})`)
      continue
    }
    if (!Array.isArray(data) || data.length !== regler) violations.push(`${RULES_DIR}/${relative}: antalet regler stämmer inte med manifestet`)
    files.push(relative)
    for (const rule of Array.isArray(data) ? data : []) rules.push({ file: `${RULES_DIR}/${relative}`, rule })
  }
  const listadeNamn = new Set(files)
  for (const file of generated) {
    if (file !== 'generated/manifest.json' && !listadeNamn.has(file)) violations.push(`${RULES_DIR}/${file}: står inte i manifestet`)
  }
  return { files, rules, manifestHash: sha256(manifestText.replace(/\r\n/g, '\n')), violations }
}

/**
 * Laddar alla regler: handskrivna och genererade. Ett fel i en fil blir en violation,
 * inte en krasch. Vid ID-krock vinner den handskrivna regeln och krocken returneras.
 * Returnerar { entries: [{ file, rule, genererad? }], generatedFiles, collisions, sources, violations }.
 */
function loadRules(root) {
  const { ruleFiles, dataFiles, violations } = scanRuleTree(root)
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
  const generated = loadGenerated(root, dataFiles)
  violations.push(...generated.violations)
  // Manifestet bär exportens och generatorns sha256; det ingår i källhashen.
  if (generated.manifestHash) load.sources.set(GENERATED_MANIFEST, generated.manifestHash)
  const handskrivna = new Map(entries.map((entry) => [entry.rule.id, entry.file]))
  const collisions = []
  const sedda = new Map()
  for (const { file, rule } of generated.rules) {
    const id = rule && typeof rule.id === 'string' ? rule.id : '<saknar id>'
    if (handskrivna.has(id)) {
      collisions.push({ id, handskriven: handskrivna.get(id), genererad: file })
      continue
    }
    if (sedda.has(id)) violations.push(`${file}: id ${id} finns redan i ${sedda.get(id)}`)
    sedda.set(id, file)
    entries.push({ file, rule, genererad: true })
  }
  collisions.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const sources = [...load.sources.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  return { entries, generatedFiles: generated.files, collisions, sources, violations }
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

function renderIndex(entries, sources, generatedFiles = [], collisions = []) {
  const lines = [
    '// GENERERAD FIL. Ändra inte för hand.',
    '// Skapas av: node scripts/generate-ediel-rule-index.cjs',
    '// Kontrolleras av: scripts/check-ediel-rule-registry.cjs (körs i __tests__/ediel-rule-registry.test.ts)',
    '',
  ]
  const handskrivna = entries.filter((entry) => !entry.genererad)
  for (const { file, rule } of handskrivna) {
    const relative = `./${normalize(path.relative(RULES_DIR, file)).replace(/\.ts$/, '')}`
    lines.push(`import ${identifier(rule.id)} from '${relative}'`)
  }
  lines.push('', 'export const ALL_RULES = [')
  for (const { rule } of handskrivna) lines.push(`  ${identifier(rule.id)},`)
  lines.push('] as const', '')
  lines.push(
    '/**',
    ' * Genererade regler (scripts/generate-ediel-rules.cjs) i manifestets filordning.',
    ' * Registret läser dem lat, första gången en genererad regel behövs.',
    ' */',
    'export function loadGeneratedRuleData(): readonly (readonly unknown[])[] {',
  )
  if (generatedFiles.length === 0) {
    lines.push('  return []')
  } else {
    lines.push('  /* eslint-disable @typescript-eslint/no-require-imports */', '  return [')
    for (const file of generatedFiles) lines.push(`    require('./${file}'),`)
    lines.push('  ]', '  /* eslint-enable @typescript-eslint/no-require-imports */')
  }
  lines.push('}', '')
  lines.push('/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */')
  lines.push('export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [')
  for (const { id, handskriven, genererad } of collisions) {
    lines.push(`  { id: ${JSON.stringify(id)}, handskriven: ${JSON.stringify(handskriven)}, genererad: ${JSON.stringify(genererad)} },`)
  }
  lines.push(']', '')
  lines.push('/** sha256 över regler, perioder och källtexten som reglerna laddar. */')
  lines.push(`export const EDIEL_RULE_EDITION_HASH = '${editionHashOf(entries.map((entry) => entry.rule), sources)}'`, '')
  lines.push('/** sha256 över det som publiceras till SQL (regeldata som påverkar beteendet, perioder och parametrar). */')
  lines.push(`export const EDIEL_RULE_EDITION_DATA_HASH = '${editionDataHashOf(entries.map((entry) => entry.rule))}'`, '')
  return lines.join('\n')
}

/** Skriver eller kontrollerar indexet. Returnerar processens slutkod. */
function main(root, { check }) {
  // Kör aldrig regelkod som inte klarar den statiska kontrollen.
  const sourceViolations = require('./check-ediel-rule-registry.cjs').checkSources(root)
  if (sourceViolations.length) {
    console.error(`Regelträdet klarar inte den statiska kontrollen (${sourceViolations.length}); inget laddas.`)
    for (const violation of sourceViolations) console.error(`- ${violation}`)
    return 1
  }
  const { entries, sources, generatedFiles, collisions, violations } = loadRules(root)
  if (violations.length) {
    console.error(`Regelträdet har ${violations.length} fel; indexet skrivs inte.`)
    for (const violation of violations) console.error(`- ${violation}`)
    return 1
  }
  for (const { id, handskriven, genererad } of collisions) {
    console.warn(`ID-krock: ${id} finns i ${handskriven} och ${genererad}; den handskrivna regeln gäller.`)
  }
  const expected = renderIndex(entries, sources, generatedFiles, collisions)
  const target = path.join(root, INDEX_FILE)
  if (check) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''
    if (current !== expected) {
      console.error(`${INDEX_FILE} är inte aktuell. Kör: node scripts/generate-ediel-rule-index.cjs`)
      return 1
    }
    console.log(`${INDEX_FILE} är aktuell.`)
  } else {
    fs.writeFileSync(target, expected)
    console.log(`Skrev ${INDEX_FILE}.`)
  }
  return 0
}

module.exports = {
  ALLOWED_EXTERNAL,
  GENERATED_DIR,
  GENERATED_FILE,
  INFRA_FILES,
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  editionData,
  editionDataHashOf,
  editionHashOf,
  loadRules,
  main,
  renderIndex,
  scanRuleTree,
  transpile,
}

if (require.main === module) {
  process.exitCode = main(path.resolve(__dirname, '..'), { check: process.argv.includes('--check') })
}
