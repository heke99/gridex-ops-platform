#!/usr/bin/env node
'use strict'

// Vilka routes når regelregistrets fältkrav (lib/ediel/rulebook/faltkrav.ts)?
//
// Registret läser lib/ediel/rules/generated/*.json från filsystemet vid körning
// (lib/ediel/rules/generatedFs.ts). En route som når faltkrav.ts måste därför få
// filerna via outputFileTracingIncludes i next.config.ts, annars kastar registret
// ediel_rule_generated_unavailable. Alla routes ska inte få dem (cirka 19 MB per funktion).
//
// Skriptet går importgrafen (statiska och dynamiska import, export ... from) från varje
// route-fil under app/ (page, route, layout, default, template, och filer med 'use server'
// som sidor importerar följs genom grafen) och listar route-sökvägarna som når målet.
//
// Användning:
//   node scripts/ediel-rule-route-tracing.cjs --write   skriv scripts/ediel-rule-traced-routes.json
//   node scripts/ediel-rule-route-tracing.cjs           kontrollera att listan är aktuell
// __tests__/ediel-rule-route-tracing.test.ts prövar att next.config.ts spårar filerna till varje route i grafen.

const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const TARGET = 'lib/ediel/rulebook/faltkrav.ts'
const GENERATED_GLOB = './lib/ediel/rules/generated/*.json'
/** Det fältkraven läser: fältfilerna och indexet. */
const FALT_GLOBS = ['./lib/ediel/rules/generated/falt.*.json', './lib/ediel/rules/generated/index.json']
const ROUTE_FILE = /^(page|route|layout|default|template|not-found|error|loading)\.(ts|tsx|js|jsx)$/
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs']
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g

const rel = (root, file) => path.relative(root, file).replaceAll('\\', '/')

function resolve(root, from, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(root, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else return null
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => path.join(base, `index${e}`))]
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile()) ?? null
}

function importsOf(root, file, cache) {
  if (cache.has(file)) return cache.get(file)
  const text = fs.readFileSync(file, 'utf8')
  const out = new Set()
  for (const m of text.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3] ?? m[4]
    const target = spec && resolve(root, file, spec)
    if (target) out.add(target)
  }
  const list = [...out]
  cache.set(file, list)
  return list
}

/** Filer som når målet: omvänd sökning över hela grafen från app/, lib/ och components/. */
function reaching(root, target, utan = null) {
  const cache = new Map()
  const memo = new Map()
  const goal = path.join(root, target)
  const stopp = utan ? path.join(root, utan) : null
  const visit = (file, stack) => {
    if (memo.has(file)) return memo.get(file)
    if (file === goal) return true
    if (file === stopp) return false
    if (stack.has(file)) return false
    stack.add(file)
    let hit = false
    for (const dep of importsOf(root, file, cache)) if (visit(dep, stack)) { hit = true; break }
    stack.delete(file)
    // Bara säkra svar memoreras; ett falskt svar inuti en cykel kan bero på stacken.
    if (hit || stack.size === 0) memo.set(file, hit)
    return hit
  }
  return (file) => visit(file, new Set())
}

function routeFiles(root) {
  const out = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (ROUTE_FILE.test(entry.name)) out.push(full)
    }
  }
  walk(path.join(root, 'app'))
  return out
}

/** Route-sökvägen för en fil under app/: route-grupper (x) tas bort. */
function routePath(root, file) {
  const parts = rel(root, path.dirname(file)).split('/').slice(1).filter((p) => !/^\(.*\)$/.test(p))
  return `/${parts.join('/')}`
}

/** Routes vars kod kan starta OpenSSL. En layout, mall eller felsida följer med sidorna under sig. */
function routesReachingOpenssl(root = ROOT) {
  // Bakåt från målet. Varje fil besöks en gång, även i importcykler.
  const files = routeFiles(root), cache = new Map(), importers = new Map()
  const queue = [...files], seen = new Set(files)
  for (let file; (file = queue.pop());) for (const dep of importsOf(root, file, cache)) {
    importers.set(dep, [...(importers.get(dep) ?? []), file])
    if (!seen.has(dep)) { seen.add(dep); queue.push(dep) }
  }
  const hits = new Set([path.join(root, 'lib/ediel/security/opensslExec.ts')])
  for (const file of hits) for (const from of importers.get(file) ?? []) hits.add(from)
  const own = files.filter((f) => hits.has(f))
  const shared = own.filter((f) => !/^(page|route)\./.test(path.basename(f))).map((f) => path.dirname(f) + path.sep)
  return [...new Set(files.filter((f) => /^(page|route)\./.test(path.basename(f)) && (own.includes(f) || shared.some((d) => f.startsWith(d))))
    .map((f) => routePath(root, f)))].sort()
}

/** Route-sökvägar (sorterade) vars route-fil når faltkrav.ts. */
function routesReachingFaltkrav(root = ROOT) {
  const hits = reaching(root, TARGET)
  return [...new Set(routeFiles(root).filter((f) => hits(f)).map((f) => routePath(root, f)))].sort()
}

// Utanför lib/ediel/rules och faltkrav.ts läser koden bara handskrivna regler
// (rulesForStage med ursprung: 'handskriven'), som inte rör de genererade filerna.
// faltkrav.ts läser bara kategorin falt: filerna falt.*.json och index.json.
// __tests__/ediel-rule-route-tracing.test.ts håller den gränsen.

const LIST = 'scripts/ediel-rule-traced-routes.json'

function listText(root) {
  return `${JSON.stringify({
    description: `Routes vars importgraf når ${TARGET}. next.config.ts spårar lib/ediel/rules/generated/falt.*.json och index.json till dem. Skrivs av: node scripts/ediel-rule-route-tracing.cjs --write`,
    routes: routesReachingFaltkrav(root),
    opensslRoutes: routesReachingOpenssl(root),
  }, null, 2)}\n`
}

/** Fel: listan i scripts/ediel-rule-traced-routes.json är inte importgrafens. */
function check(root = ROOT) {
  const file = path.join(root, LIST)
  if (!fs.existsSync(file)) return [`${LIST} saknas; kör node scripts/ediel-rule-route-tracing.cjs --write`]
  return fs.readFileSync(file, 'utf8') === listText(root) ? [] : [`${LIST} är inte aktuell; kör node scripts/ediel-rule-route-tracing.cjs --write`]
}

module.exports = { TARGET, GENERATED_GLOB, FALT_GLOBS, LIST, routesReachingFaltkrav, routesReachingOpenssl, check }

function runCli() {
  if (process.argv.includes('--write')) {
    fs.writeFileSync(path.join(ROOT, LIST), listText(ROOT))
    console.log(`${LIST}: ${routesReachingFaltkrav(ROOT).length} routes`)
    return
  }
  const fel = check(ROOT)
  if (fel.length) {
    for (const f of fel) console.error(`- ${f}`)
    process.exit(1)
  }
  console.log(`${LIST} är aktuell (${routesReachingFaltkrav(ROOT).length} routes når ${TARGET}).`)
}

if (require.main === module) runCli()
