/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Dead-module ratchet (step 2a of the Ediel correction plan).
 *
 * Every source module under lib/ must have at least one importer somewhere in
 * the repository: a static import or export-from, a dynamic import(), require(),
 * require.resolve(), new URL(..., import.meta.url) or a vi.mock()/vi.doMock()
 * of the module. Specifiers are resolved like the bundler does: relative paths
 * and the @/ alias, with or without extension, .js written for .ts, and index
 * files. A module read only as text (readFileSync) has no importer. Files come
 * from git ls-files, so untracked local files do not count; without git the
 * directories are walked instead.
 *
 * Modules without importers today are listed in scripts/dead-modules-baseline.json
 * with a known reason. The list may only shrink: maxEntries in the JSON must
 * equal the number of entries and MAX_ENTRIES_CEILING below, so the count cannot
 * be raised through the JSON alone, and the vitest test pins the set. A listed
 * module that has gained an importer or no longer exists fails until removed;
 * --prune removes such entries and lowers both the JSON and the ceiling here.
 * It never adds an entry.
 *
 * Run through vitest: __tests__/dead-modules-ratchet.test.ts.
 */
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const ts = require('typescript')

const MAX_ENTRIES_CEILING = 14
const CEILING_PATTERN = /^const MAX_ENTRIES_CEILING = \d+$/m
const KNOWN_REASONS = new Set(['locked_evidence', 'source_text_reference', 'runtime_path_reference'])
const CODE = /\.(?:ts|tsx|js|jsx|cjs|mjs|mts|cts)$/
const SKIP_DIRS = new Set(['node_modules', 'coverage', 'out', 'build', 'e2e-artifacts', 'test-results', 'playwright-report'])
const RESOLVE_SUFFIXES = ['', '.ts', '.tsx', '.js', '.jsx', '.cjs', '.mjs', '.mts', '.cts', '.json',
  '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.cjs', '/index.mjs']

/**
 * Repository-relative POSIX paths of every tracked code file that exists, so
 * untracked local files do not change the result. Without git (or outside a
 * work tree) it falls back to walking the directories.
 */
function listCodeFiles(root) {
  const tracked = spawnSync('git', ['ls-files', '-z', '--cached'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (tracked.status === 0 && !tracked.error) {
    return tracked.stdout.split('\0')
      .filter((file) => CODE.test(file) && !file.split('/').some((part) => part.startsWith('.') || SKIP_DIRS.has(part))
        && fs.existsSync(path.join(root, file)))
  }
  return walkCodeFiles(root)
}

/** Fallback: repository-relative POSIX paths of every code file, without dot-directories. */
function walkCodeFiles(root, dir = '', files = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const relative = dir ? `${dir}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) walkCodeFiles(root, relative, files)
    } else if (entry.isFile() && CODE.test(entry.name)) {
      files.push(relative)
    }
  }
  return files
}

/** Module specifiers a source file loads, mocks or resolves. */
function moduleSpecifiers(source) {
  const specifiers = ts.preProcessFile(source, true, true).importedFiles.map((file) => file.fileName)
  const extra = /(?:\bvi\.(?:mock|doMock|unmock|importActual|importMock)|\brequire\.resolve)\s*\(\s*(['"`])([^'"`]+)\1|new URL\(\s*(['"])([^'"]+)\3\s*,\s*import\.meta\.url/g
  for (const match of source.matchAll(extra)) specifiers.push(match[2] ?? match[4])
  return specifiers
}

/** The repository file a specifier names, or null for packages and misses. */
function resolveSpecifier(fileSet, from, specifier) {
  let base
  if (specifier.startsWith('@/')) base = specifier.slice(2)
  else if (specifier.startsWith('./') || specifier.startsWith('../')) base = path.posix.join(path.posix.dirname(from), specifier)
  else return null
  base = path.posix.normalize(base.replace(/[?#].*$/, ''))
  const bases = [base, base.replace(/\.(?:js|jsx|mjs|cjs)$/, '')]
  for (const candidate of bases) {
    for (const suffix of RESOLVE_SUFFIXES) if (fileSet.has(candidate + suffix)) return candidate + suffix
  }
  return null
}

const isLibModule = (file) => file.startsWith('lib/') && !/\.d\.ts$/.test(file)

/** lib/ modules that no other file imports, sorted. */
function findModulesWithoutImporters(root) {
  const files = listCodeFiles(root)
  const fileSet = new Set(files)
  const imported = new Set()
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8')
    for (const specifier of moduleSpecifiers(source)) {
      const target = resolveSpecifier(fileSet, file, specifier)
      if (target && target !== file) imported.add(target)
    }
  }
  return files.filter((file) => isLibModule(file) && !imported.has(file)).sort()
}

/** Compare the modules without importers with the baseline. */
function evaluateBaseline(orphans, baseline, ceiling = MAX_ENTRIES_CEILING) {
  const failures = []
  const entries = Array.isArray(baseline.entries) ? baseline.entries : []
  const max = baseline.maxEntries
  if (!Number.isSafeInteger(max) || max < 0) {
    failures.push('maxEntries must be a non-negative integer')
  } else {
    if (max !== ceiling) failures.push(`maxEntries ${max} must equal MAX_ENTRIES_CEILING ${ceiling} in scripts/check-dead-modules.cjs`)
    if (entries.length > max) failures.push(`baseline grew to ${entries.length}, above maxEntries ${max}`)
    if (entries.length < max) failures.push(`maxEntries ${max} is above the ${entries.length} listed modules; lower it (--prune)`)
  }
  const listed = new Set()
  for (const entry of entries) {
    if (listed.has(entry.path)) failures.push(`duplicate baseline entry ${entry.path}`)
    listed.add(entry.path)
    if (!KNOWN_REASONS.has(entry.reason)) failures.push(`baseline entry ${entry.path} has unknown reason "${entry.reason}"`)
  }
  const orphanSet = new Set(orphans)
  for (const orphan of orphans) {
    if (!listed.has(orphan)) failures.push(`new module without importers: ${orphan}; import it or delete it`)
  }
  const stale = entries.filter((entry) => !orphanSet.has(entry.path))
  for (const entry of stale) {
    failures.push(`stale baseline entry ${entry.path} is imported or gone; remove it (--prune)`)
  }
  return { failures, stale }
}

function main() {
  const root = process.cwd()
  const baselinePath = path.join(root, 'scripts', 'dead-modules-baseline.json')
  const scriptPath = path.join(root, 'scripts', 'check-dead-modules.cjs')
  // The ceiling is read from the checked-out script, so --prune and the check agree.
  const ceilingSource = fs.existsSync(scriptPath) ? CEILING_PATTERN.exec(fs.readFileSync(scriptPath, 'utf8'))?.[0] : null
  const ceiling = ceilingSource ? Number(ceilingSource.split('=')[1]) : MAX_ENTRIES_CEILING
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const orphans = findModulesWithoutImporters(root)
  const { failures, stale } = evaluateBaseline(orphans, baseline, ceiling)

  if (process.argv.includes('--prune')) {
    const remove = new Set(stale.map((entry) => entry.path))
    baseline.entries = (baseline.entries ?? []).filter((entry) => !remove.has(entry.path))
    baseline.maxEntries = Math.min(baseline.maxEntries, baseline.entries.length)
    fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
    if (ceilingSource && baseline.maxEntries < ceiling) {
      const source = fs.readFileSync(scriptPath, 'utf8')
      fs.writeFileSync(scriptPath, source.replace(CEILING_PATTERN, `const MAX_ENTRIES_CEILING = ${baseline.maxEntries}`))
    }
    console.log(`Dead-module ratchet: pruned ${stale.length} stale entr${stale.length === 1 ? 'y' : 'ies'}; maxEntries and the ceiling are ${baseline.maxEntries}.`)
    return
  }

  if (failures.length > 0) {
    console.error(`Dead-module ratchet failed (${failures.length} issue(s)):`)
    for (const failure of failures) console.error(`- ${failure}`)
    console.error('')
    console.error('Every module under lib/ needs an importer. The baseline in scripts/dead-modules-baseline.json may only shrink.')
    process.exit(1)
  }
  console.log(`Dead-module ratchet: ${orphans.length} listed module(s) under lib/ without importers, none new.`)
}

module.exports = { MAX_ENTRIES_CEILING, moduleSpecifiers, resolveSpecifier, findModulesWithoutImporters, evaluateBaseline }
if (require.main === module) main()
