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
  'utvarderare/datumfonster.ts',
  'utvarderare/faltkontroll.ts',
  'utvarderare/frist.ts',
  'utvarderare/index.ts',
  'utvarderare/matrisrad.ts',
  'utvarderare/utiltsfaltkontroll.ts',
  'utvarderare/version.ts',
  'generatedFormat.ts',
  'generatedFs.ts',
])
const RESERVED_DIRS = new Set(['calendar', 'utvarderare', 'generated', 'overrides'])
// Kataloger med JSON-data i rules/ (bara direkt i katalogen, inga underkataloger).
const DATA_DIRS = new Set(['generated', 'overrides'])
const GENERATED_DIR = `${RULES_DIR}/generated`
const GENERATED_MANIFEST = `${GENERATED_DIR}/manifest.json`
const GENERATED_INDEX = `${GENERATED_DIR}/index.json`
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
 * Läser de genererade reglerna: generated/manifest.json (sha256 per fil),
 * generated/index.json (filer, id och den låsta exporten) och de kompakta filerna,
 * som expanderas med lib/ediel/rules/generatedFormat.ts (samma kod som registret).
 * Ger { files, rules: [{ file, rule }], manifestHash, index, violations }.
 */
function loadGenerated(root, dataFiles, load) {
  const violations = []
  const generated = dataFiles.filter((file) => file.startsWith('generated/'))
  const tom = { files: [], rules: [], manifestHash: null, index: null }
  const manifestPath = path.join(root, GENERATED_MANIFEST)
  if (!fs.existsSync(manifestPath)) {
    for (const file of generated) violations.push(`${RULES_DIR}/${file}: generated/ saknar manifest.json`)
    return { ...tom, violations }
  }
  const manifestText = fs.readFileSync(manifestPath, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(manifestText)
  } catch (error) {
    return { ...tom, violations: [`${GENERATED_MANIFEST}: kan inte tolkas (${error.message})`] }
  }
  const listade = Array.isArray(manifest.filer) ? manifest.filer : []
  const texter = new Map()
  for (const { fil, sha256: forvantad } of listade) {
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
    texter.set(fil, text)
  }
  for (const file of generated) {
    if (file !== 'generated/manifest.json' && !texter.has(file.slice('generated/'.length))) violations.push(`${RULES_DIR}/${file}: står inte i manifestet`)
  }
  if (!texter.has('index.json')) return { ...tom, violations: [...violations, `${GENERATED_INDEX}: saknas i manifestet`] }
  const { expandera, INDEX_SCHEMA, KOMPAKT_SCHEMA } = load(path.join(root, RULES_DIR, 'generatedFormat.ts'))
  let index
  try {
    index = JSON.parse(texter.get('index.json'))
  } catch (error) {
    return { ...tom, violations: [...violations, `${GENERATED_INDEX}: kan inte tolkas (${error.message})`] }
  }
  if (index.schema !== INDEX_SCHEMA || !Array.isArray(index.filer)) return { ...tom, violations: [...violations, `${GENERATED_INDEX}: okänt schema`] }
  const files = []
  const rules = []
  for (const post of index.filer) {
    const relative = `generated/${post.fil}`
    const text = texter.get(post.fil)
    if (text === undefined) {
      violations.push(`${GENERATED_INDEX}: ${post.fil} står inte i manifestet`)
      continue
    }
    let data
    try {
      data = JSON.parse(text)
    } catch (error) {
      violations.push(`${RULES_DIR}/${relative}: kan inte tolkas (${error.message})`)
      continue
    }
    if (data.schema !== KOMPAKT_SCHEMA || data.kategori !== post.kategori || !Array.isArray(data.regler)) {
      violations.push(`${RULES_DIR}/${relative}: okänt schema eller fel kategori`)
      continue
    }
    const ids = data.regler.map((regel) => regel.i)
    if (JSON.stringify(ids) !== JSON.stringify(post.ids)) violations.push(`${RULES_DIR}/${relative}: id stämmer inte med index.json`)
    files.push(relative)
    for (const kompakt of data.regler) {
      const rule = expandera(kompakt, data, index.kalla)
      GENERERADE_REGLER.add(rule)
      rules.push({ file: `${RULES_DIR}/${relative}`, rule })
    }
    const steg = [...new Set(rules.filter((r) => r.file.endsWith(`/${post.fil}`)).map((r) => r.rule.steg))].sort()
    if (JSON.stringify(steg) !== JSON.stringify([...post.steg].sort())) violations.push(`${RULES_DIR}/${relative}: steg stämmer inte med index.json`)
  }
  const generatedHash = generatedDataHashOf(rules.map((r) => r.rule))
  if (index.generatedDataHash !== generatedHash) violations.push(`${GENERATED_INDEX}: generatedDataHash ${index.generatedDataHash} ≠ ${generatedHash}`)
  return { files, rules, manifestHash: sha256(manifestText.replace(/\r\n/g, '\n')), index, violations }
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
  const generated = loadGenerated(root, dataFiles, load)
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
  return { entries, generatedFiles: generated.files, generatedRules: generated.rules.map((r) => r.rule), collisions, sources, violations }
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

// Regelobjekt som lästs ur generated/. Deras innehåll ingår i källhashen genom
// generated/manifest.json (sha256 per fil), så de kanoniseras inte en gång till.
const GENERERADE_REGLER = new WeakSet()

/**
 * sha256 över alla handskrivna regler och perioder i id-ordning (kanonisk JSON) och
 * över källtexten till varje fil som reglerna laddar: regelfilerna, defineRule,
 * utvärderarna, tid.ts, helgdagstabellen och lib/time/stockholm.ts, registry.ts och
 * generated/manifest.json (som bär sha256 för varje genererad fil).
 */
function editionHashOf(rules, sources) {
  const sorted = rules.filter((rule) => !GENERERADE_REGLER.has(rule)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return sha256(JSON.stringify({ kallkod: sources, regler: canonical(sorted) }))
}

// Kanonisk utgåvedata per regelobjekt, räknad en gång (regler är frysta data).
const REGELDATA = new WeakMap()

function regelData(rule) {
  const cachad = REGELDATA.get(rule)
  if (cachad) return cachad
  const data = canonical({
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
  })
  REGELDATA.set(rule, data)
  return data
}

/**
 * Det som publiceras till SQL: per regel allt som påverkar beteendet
 * (kategori, steg, scope, helgflytt, hela utvardering, vidFel, kraverBilateral)
 * och perioder (giltigFran, giltigTill, lage, params), i kanonisk JSON och id-ordning.
 * Kommentarer, formatering, namn, beskrivningar, källor, säkerhet och matris-ID ingår inte.
 */
function editionData(rules) {
  const regler = {}
  for (const rule of [...rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) regler[rule.id] = regelData(rule)
  return { regler, schema: 'gridex-ediel-rule-edition-data-v1' }
}

const SQL_EJ_LASBAR = 'matrisrad'

/**
 * SQL-delmängden: regler som SQL kan läsa med param(), det vill säga regler med en
 * körbar utvärdering. Genererade regler (utvärderaren matrisrad) har inga parametrar
 * som SQL läser och publiceras bara genom helhetens hash.
 */
function sqlSubset(rules) {
  return rules.filter((rule) => rule.utvardering?.typ !== SQL_EJ_LASBAR)
}

/** Helhetens hash: utgåvedata för alla regler (handskrivna och genererade). */
function fullDataHashOf(rules) {
  return sha256(JSON.stringify({ regler: editionData(rules).regler, schema: 'gridex-ediel-rule-full-data-v1' }))
}

/** De genererade reglernas utgåvedata (som generated/index.json bär). */
function generatedDataHashOf(rules) {
  return sha256(JSON.stringify({ regler: editionData(rules).regler, schema: 'gridex-ediel-rule-generated-data-v1' }))
}

/** Datahash v2 ur SQL-delmängdens data och helhetens hash. */
function editionDataHashV2(regler, fullDataHash) {
  return sha256(JSON.stringify({ fullDataHash, regler: canonical(regler), schema: 'gridex-ediel-rule-edition-data-v2' }))
}

/**
 * Utgåvans datahash (v2): SQL-delmängdens data plus helhetens hash. Ändras när det
 * SQL läser ändras eller när någon regels data ändras, men inte av namn, texter,
 * källor, säkerhet eller matris-ID.
 */
function editionDataHashOf(rules) {
  return editionDataHashV2(editionData(sqlSubset(rules)).regler, fullDataHashOf(rules))
}

function identifier(id) {
  return `regel_${String(id).replace(/[^A-Za-z0-9]/g, '_')}`
}

function renderIndex(entries, sources, generatedFiles = [], collisions = [], generatedRules = []) {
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
  lines.push('/** ID som finns både handskrivet och genererat. Den handskrivna regeln gäller. */')
  lines.push('export const EDIEL_RULE_ID_COLLISIONS: readonly { readonly id: string; readonly handskriven: string; readonly genererad: string }[] = [')
  for (const { id, handskriven, genererad } of collisions) {
    lines.push(`  { id: ${JSON.stringify(id)}, handskriven: ${JSON.stringify(handskriven)}, genererad: ${JSON.stringify(genererad)} },`)
  }
  lines.push(']', '')
  lines.push('/** sha256 över regler, perioder och källtexten som reglerna laddar. */')
  lines.push(`export const EDIEL_RULE_EDITION_HASH = '${editionHashOf(entries.map((entry) => entry.rule), sources)}'`, '')
  const rules = entries.map((entry) => entry.rule)
  lines.push(`/** Genererade regeldata i generated/ (${generatedFiles.length} filer); registret kontrollerar generated/index.json mot den. */`)
  lines.push(`export const EDIEL_RULE_GENERATED_DATA_HASH = '${generatedDataHashOf(generatedRules)}'`, '')
  lines.push('/** Helhetens hash: utgåvedata för alla regler, handskrivna och genererade. */')
  lines.push(`export const EDIEL_RULE_FULL_DATA_HASH = '${fullDataHashOf(rules)}'`, '')
  lines.push('/** Utgåvans datahash (v2): SQL-delmängden (regler som param() kan läsa) och helhetens hash. */')
  lines.push(`export const EDIEL_RULE_EDITION_DATA_HASH = '${editionDataHashOf(rules)}'`, '')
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
  const { entries, sources, generatedFiles, generatedRules, collisions, violations } = loadRules(root)
  if (violations.length) {
    console.error(`Regelträdet har ${violations.length} fel; indexet skrivs inte.`)
    for (const violation of violations) console.error(`- ${violation}`)
    return 1
  }
  for (const { id, handskriven, genererad } of collisions) {
    console.warn(`ID-krock: ${id} finns i ${handskriven} och ${genererad}; den handskrivna regeln gäller.`)
  }
  const expected = renderIndex(entries, sources, generatedFiles, collisions, generatedRules)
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
  editionDataHashV2,
  editionHashOf,
  fullDataHashOf,
  generatedDataHashOf,
  sqlSubset,
  loadRules,
  main,
  renderIndex,
  scanRuleTree,
  transpile,
}

if (require.main === module) {
  process.exitCode = main(path.resolve(__dirname, '..'), { check: process.argv.includes('--check') })
}
