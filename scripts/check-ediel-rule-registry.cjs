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
// - att rules/ inte importerar något utanför sig själv (utom vitlistade rena
//   funktioner i lib/time/stockholm.ts), inte läser klockan och inte laddar
//   moduler dynamiskt (AST-analys med TypeScript-kompilatorn).

const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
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

// Rena funktioner med uttrycklig tidpunkt eller datum som regler får importera
// från lib/time/stockholm.ts. Funktioner med `now = new Date()` är inte tillåtna.
const STOCKHOLM_ALLOWED = new Set(['addCalendarDays', 'stockholmDateForInstant', 'stockholmDayEndUtc', 'strictIsoDate'])
// Globala namn som ger klocka, dynamisk laddning eller en väg runt spärren.
const DENIED_IDENTIFIERS = new Set([
  'Function',
  'Temporal',
  'eval',
  'global',
  'globalThis',
  'performance',
  'process',
  'require',
  'self',
  'window',
])

function isNameOnly(node) {
  const parent = node.parent
  if (!parent) return false
  if ((ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent)) && parent.name === node) return true
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  ) {
    return true
  }
  return ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent)
}

/** `new Date(x, ...)` med minst ett argument och utan spridning är den enda tillåtna användningen av Date. */
function isDateWithArgument(node) {
  const parent = node.parent
  return (
    ts.isNewExpression(parent) &&
    parent.expression === node &&
    parent.arguments !== undefined &&
    parent.arguments.length > 0 &&
    !parent.arguments.some((argument) => ts.isSpreadElement(argument))
  )
}

/**
 * AST-kontroll av varje .ts under rules/: importgräns, inga cirkulära importer,
 * bara vitlistade namngivna importer från lib/time/stockholm.ts, ingen
 * klockläsning och ingen dynamisk laddning.
 */
function checkSources(root) {
  const violations = []
  const rulesRoot = path.join(root, RULES_DIR)
  const external = new Set(ALLOWED_EXTERNAL.map((file) => path.join(root, file)))
  for (const relativeToRules of listRuleTree(root)) {
    const absolute = path.join(rulesRoot, relativeToRules)
    const relative = `${RULES_DIR}/${relativeToRules}`
    const isRegistry = relativeToRules === 'registry.ts' || relativeToRules === 'index.generated.ts'
    const source = ts.createSourceFile(absolute, fs.readFileSync(absolute, 'utf8'), ts.ScriptTarget.Latest, true)
    const report = (node, text) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      violations.push(`${relative}:${line}: ${text}`)
    }

    const checkModule = (node, specifier, clause, exportClause) => {
      const name = specifier.text
      const target = name.startsWith('@/')
        ? path.join(root, name.slice(2))
        : name.startsWith('.')
          ? path.resolve(path.dirname(absolute), name)
          : null
      const inside = target !== null && (target + path.sep).startsWith(rulesRoot + path.sep)
      if (inside) {
        if (!isRegistry && /(?:^|[\\/])(?:registry|index\.generated)$/.test(target.replace(/\.ts$/, ''))) {
          report(node, 'importerar registret (cirkulärt beroende)')
        }
        return
      }
      if (target === null || !external.has(`${target.replace(/\.ts$/, '')}.ts`)) {
        report(node, `importerar ${name} utanför ${RULES_DIR}`)
        return
      }
      if (clause?.isTypeOnly) return
      const named = clause ? clause.namedBindings : exportClause
      const elements = named && (ts.isNamedImports(named) || ts.isNamedExports(named)) ? named.elements : null
      if (!elements || clause?.name) {
        report(node, `${name}: bara namngivna importer är tillåtna`)
        return
      }
      for (const element of elements) {
        const imported = (element.propertyName ?? element.name).text
        if (!element.isTypeOnly && !STOCKHOLM_ALLOWED.has(imported)) {
          report(element, `${name}: ${imported} är inte en vitlistad ren funktion`)
        }
      }
    }

    const visit = (node) => {
      if (ts.isTypeNode(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return
      if (ts.isImportDeclaration(node)) {
        checkModule(node, node.moduleSpecifier, node.importClause, undefined)
        return
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        if (node.isTypeOnly) return
        checkModule(node, node.moduleSpecifier, undefined, node.exportClause ?? null)
        return
      }
      if (ts.isImportEqualsDeclaration(node)) report(node, 'import = require är inte tillåtet')
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        report(node, 'dynamisk import() är inte tillåten')
      }
      if (ts.isMetaProperty(node)) report(node, 'import.meta är inte tillåtet')
      if (ts.isIdentifier(node) && !isNameOnly(node)) {
        if (node.text === 'Date' && !isDateWithArgument(node)) {
          report(node, 'läser klockan: Date får bara användas som new Date(argument)')
        } else if (DENIED_IDENTIFIERS.has(node.text)) {
          report(node, `${node.text} är inte tillåtet i regelregistret`)
        }
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(source, visit)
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
