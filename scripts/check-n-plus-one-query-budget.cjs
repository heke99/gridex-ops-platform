#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const { spawnSync } = require('node:child_process')

// `--root=<dir>` lets regression tests run the unchanged rules against an isolated fixture.
const rootArgument = process.argv.slice(2).find((argument) => argument.startsWith('--root='))
const root = rootArgument ? path.resolve(rootArgument.slice('--root='.length)) : path.resolve(__dirname, '..')
// Staff/Partner handler helpers are included (ops-api-review F41). Loops are
// checked for direct awaited selects and for awaited top-level helpers (same file,
// relative or @/ imports inside these roots) that read transitively. RPC bodies,
// methods, default imports and modules outside the roots are not analysed, so a
// green result is not a complete waterfall measurement.
const sourceRoots = [
  'app/api/v1',
  'lib/customer-portal',
  'lib/pricing',
  'lib/website',
  'lib/staff-api',
  'lib/tenant',
  'lib/partner-api',
]
const violations = []

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(absolutePath)
    return /\.tsx?$/.test(entry.name) ? [absolutePath] : []
  })
}

function isLoop(node) {
  return (
    ts.isForStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isWhileStatement(node) ||
    ts.isDoStatement(node)
  )
}

function containsAwaitedDatabaseRead(node) {
  let found = false
  function visit(candidate) {
    if (found) return
    if (ts.isAwaitExpression(candidate)) {
      const awaited = candidate.expression.getText()
      const isMutationReturningRows = /\.(?:insert|update|upsert|delete)\s*\([\s\S]*\.select\s*\(/.test(awaited)
      if (/\.select\s*\(/.test(awaited) && !isMutationReturningRows) found = true
    }
    ts.forEachChild(candidate, visit)
  }
  visit(node)
  return found
}

function isDirectDatabaseRead(awaitExpression) {
  const awaited = awaitExpression.expression.getText()
  const isMutationReturningRows = /\.(?:insert|update|upsert|delete)\s*\([\s\S]*\.select\s*\(/.test(awaited)
  return /\.select\s*\(/.test(awaited) && !isMutationReturningRows
}

function awaitedCallee(awaitExpression) {
  const expression = awaitExpression.expression
  if (!ts.isCallExpression(expression)) return null
  return ts.isIdentifier(expression.expression) ? expression.expression.text : null
}

// Pass 1: parse every file, its top-level helper functions and its named imports.
const modules = new Map()
function resolveImport(fromFile, specifier) {
  let base
  if (specifier.startsWith('@/')) base = path.join(root, specifier.slice(2))
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(fromFile), specifier)
  else return null
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
    if (modules.has(candidate)) return candidate
  }
  return null
}

for (const sourceRoot of sourceRoots) {
  const directory = path.join(root, sourceRoot)
  if (!fs.existsSync(directory)) continue
  for (const file of sourceFiles(directory)) {
    const source = fs.readFileSync(file, 'utf8')
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    )
    const helpers = new Map()
    const imports = []
    for (const statement of sourceFile.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
        helpers.set(statement.name.text, statement.body)
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const init = declaration.initializer
          if (ts.isIdentifier(declaration.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
            helpers.set(declaration.name.text, init.body)
          }
        }
      } else if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const bindings = statement.importClause && statement.importClause.namedBindings
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            imports.push({
              local: element.name.text,
              imported: (element.propertyName || element.name).text,
              specifier: statement.moduleSpecifier.text,
            })
          }
        }
      }
    }
    modules.set(file, { sourceFile, helpers, imports, bindings: new Map() })
  }
}

// Resolve local names to `${file}#${helper}` so indirect reads are followed across modules.
for (const [file, module] of modules) {
  for (const name of module.helpers.keys()) module.bindings.set(name, `${file}#${name}`)
  for (const entry of module.imports) {
    const target = resolveImport(file, entry.specifier)
    if (target && modules.get(target).helpers.has(entry.imported)) {
      module.bindings.set(entry.local, `${target}#${entry.imported}`)
    }
  }
}

function awaitsIn(node, onAwait) {
  function visit(candidate) {
    if (ts.isAwaitExpression(candidate)) onAwait(candidate)
    ts.forEachChild(candidate, visit)
  }
  visit(node)
}

// Pass 2: fixpoint over helpers that await a database read directly or via another helper.
const queryingHelpers = new Set()
let changed = true
while (changed) {
  changed = false
  for (const [file, module] of modules) {
    for (const [name, body] of module.helpers) {
      const key = `${file}#${name}`
      if (queryingHelpers.has(key)) continue
      let reads = false
      awaitsIn(body, (awaitExpression) => {
        if (reads) return
        const callee = awaitedCallee(awaitExpression)
        const target = callee && module.bindings.get(callee)
        if (isDirectDatabaseRead(awaitExpression) || (target && target !== key && queryingHelpers.has(target))) reads = true
      })
      if (reads) {
        queryingHelpers.add(key)
        changed = true
      }
    }
  }
}

// Known indirect loops recorded when indirect analysis was introduced; new pairs fail.
const baselineFile = path.join(__dirname, 'n-plus-one-indirect-baseline.json')
const indirectBaseline = new Set(
  rootArgument || !fs.existsSync(baselineFile)
    ? []
    : JSON.parse(fs.readFileSync(baselineFile, 'utf8')).entries.map((entry) => `${entry.file}#${entry.helper}`),
)
const baselinedIndirect = []

// Pass 3: report loops that await a direct read or a querying helper.
for (const [file, module] of modules) {
  const { sourceFile } = module
  function visit(node) {
    if (isLoop(node)) {
      const loopSource = node.getFullText(sourceFile)
      const hasBoundedQueryMarker = /query-loop-budget:\s*(?:bounded-[a-z-]+\s+max=\d+|paginated-scan\s+page=\d+)/.test(loopSource)
      if (!hasBoundedQueryMarker) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
        const relative = path.relative(root, file)
        if (containsAwaitedDatabaseRead(node)) {
          violations.push(`${relative}:${line} awaits a database call inside a loop`)
        } else {
          let indirect = null
          awaitsIn(node, (awaitExpression) => {
            const callee = awaitedCallee(awaitExpression)
            if (!indirect && callee && queryingHelpers.has(module.bindings.get(callee))) indirect = callee
          })
          const baselined = indirect && indirectBaseline.has(`${relative.split(path.sep).join('/')}#${indirect}`)
          if (indirect && baselined) baselinedIndirect.push(`${relative}:${line} ${indirect}`)
          else if (indirect) violations.push(`${relative}:${line} awaits indirect database helper ${indirect} inside a loop`)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
}

function sourceVersion() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : 'unknown'
}

const receipt = `source=${sourceVersion()}; indirect helpers analysed: ${queryingHelpers.size}; baselined indirect loops: ${baselinedIndirect.length}`

if (violations.length > 0) {
  console.error(`N+1 query budget failed (${receipt}):\n${violations.map((violation) => `- ${violation}`).join('\n')}`)
  process.exit(1)
}

console.log(
  `N+1 query budget passed: 0 awaited database calls or indirect database helpers inside loops across ${sourceRoots.join(', ')} (${receipt}).`,
)
