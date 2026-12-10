#!/usr/bin/env node
'use strict'

// Kontroll av Ediel-regelregistret. Körs i CI via vitest
// (__tests__/ediel-rule-registry.test.ts), inte som eget npm-skript.
// Kontrollerar:
// - att varje .ts under rules/ är en känd infrastrukturfil eller <kategori>/<ID>.ts;
// - att regelfiler bara är data: importen av defineRule och
//   export default defineRule({...}) med literaler (AST-analys);
// - att infrastrukturen bara importerar inom rules/ och vitlistade rena
//   funktioner i lib/time/stockholm.ts, utan cirkulära importer;
// - att regler är skapade med defineRule, med unikt id lika med filnamnet och
//   en känd utvärderare;
// - källa per period och perioder utan överlapp;
// - att genererade regler (generated/*.json) står i manifestet med rätt sha256
//   och klarar validateRule, och att overrides har granskare och källa;
// - att require() bara används i index.generated.ts för ./generated/*.json;
// - att indexet och utgåvans hash är aktuella.
// Regelkod laddas bara när den statiska kontrollen är grön.

const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const {
  ALLOWED_EXTERNAL,
  GENERATED_FILE,
  INFRA_FILES,
  INDEX_FILE,
  RULES_DIR,
  createLoader,
  loadRules,
  renderIndex,
  scanRuleTree,
} = require('./generate-ediel-rule-index.cjs')

// Rena funktioner med uttrycklig tidpunkt eller datum som infrastrukturen får
// importera från lib/time/stockholm.ts.
const STOCKHOLM_ALLOWED = new Set([
  'addCalendarDays',
  'dateObjectTimeMs',
  'stockholmDateForInstant',
  'stockholmDayEndUtc',
  'strictIsoDate',
])

const REGEL_FEL = "regelfilen får bara innehålla import { defineRule } from '../defineRule' och export default defineRule({...})"

/** Bara literaler: strängar, tal, booleans, null, undefined, listor och objekt. */
function checkLiteral(node, report) {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isNumericLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(node) && node.text === 'undefined')
  ) {
    return
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return
  if (ts.isArrayLiteralExpression(node)) {
    for (const element of node.elements) checkLiteral(element, report)
    return
  }
  if (ts.isObjectLiteralExpression(node)) {
    for (const property of node.properties) {
      const name = property.name
      const okName = name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
      if (!ts.isPropertyAssignment(property) || !okName) {
        report(property, `bara literaler är tillåtna i en regel (${ts.SyntaxKind[property.kind]})`)
      } else if (name.text === '__proto__') {
        report(property, 'nyckeln __proto__ är inte tillåten i en regel')
      } else {
        checkLiteral(property.initializer, report)
      }
    }
    return
  }
  report(node, `bara literaler är tillåtna i en regel (${ts.SyntaxKind[node.kind]})`)
}

/** Regelfil: exakt importen av defineRule och export default defineRule(<objektliteral med literaler>). */
function checkRuleFile(source, report) {
  let exports = 0
  let imports = 0
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      imports += 1
      const clause = statement.importClause
      const named = clause?.namedBindings
      const ok =
        !statement.attributes &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === '../defineRule' &&
        clause &&
        !clause.isTypeOnly &&
        !clause.name &&
        named &&
        ts.isNamedImports(named) &&
        named.elements.length === 1 &&
        !named.elements[0].propertyName &&
        !named.elements[0].isTypeOnly &&
        named.elements[0].name.text === 'defineRule'
      if (!ok) report(statement, REGEL_FEL)
      continue
    }
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      exports += 1
      const call = statement.expression
      const ok =
        ts.isCallExpression(call) &&
        ts.isIdentifier(call.expression) &&
        call.expression.text === 'defineRule' &&
        !call.typeArguments &&
        !call.questionDotToken &&
        call.arguments.length === 1 &&
        ts.isObjectLiteralExpression(call.arguments[0])
      if (!ok) report(statement, REGEL_FEL)
      else checkLiteral(call.arguments[0], report)
      continue
    }
    report(statement, REGEL_FEL)
  }
  if (exports !== 1 || imports !== 1) report(source, REGEL_FEL)
}

/**
 * AST-kontroll av varje .ts under rules/.
 *
 * Regelfiler (<kategori>/<ID>.ts) är data: se checkRuleFile. Allt annat ger fel.
 *
 * Infrastrukturen (känd fil i INFRA_FILES) granskas som vanlig kod; här
 * kontrolleras bara importgränsen: inom rules/ och vitlistade, namngivna rena
 * funktioner från lib/time/stockholm.ts, och inga cirkulära importer av registret.
 */
function checkSources(root = path.resolve(__dirname, '..')) {
  const violations = []
  const rulesRoot = path.join(root, RULES_DIR)
  const external = new Set(ALLOWED_EXTERNAL.map((file) => path.join(root, file)))
  for (const relativeToRules of scanRuleTree(root).files) {
    const absolute = path.join(rulesRoot, relativeToRules)
    const relative = `${RULES_DIR}/${relativeToRules}`
    const source = ts.createSourceFile(absolute, fs.readFileSync(absolute, 'utf8'), ts.ScriptTarget.Latest, true)
    const report = (node, text) => {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      violations.push(`${relative}:${line}: ${text}`)
    }
    if (!INFRA_FILES.has(relativeToRules) && source.parseDiagnostics.length > 0) {
      violations.push(`${relative}: regelfilen kan inte tolkas (${source.parseDiagnostics.length} syntaxfel)`)
      continue
    }
    if (!INFRA_FILES.has(relativeToRules)) {
      checkRuleFile(source, report)
      continue
    }

    const isRegistry = relativeToRules === 'registry.ts' || relativeToRules === 'index.generated.ts'
    const checkModule = (node, specifier, clause, exportClause) => {
      const name = specifier.text
      const target = name.startsWith('@/')
        ? path.join(root, name.slice(2))
        : name.startsWith('.')
          ? path.resolve(path.dirname(absolute), name)
          : null
      const file = target === null ? null : `${target.replace(/\.ts$/, '')}.ts`
      if (file !== null && file.startsWith(rulesRoot + path.sep)) {
        const targetRel = path.relative(rulesRoot, file).replaceAll('\\', '/')
        if (!isRegistry && (targetRel === 'registry.ts' || targetRel === 'index.generated.ts')) {
          report(node, 'importerar registret (cirkulärt beroende)')
        }
        return
      }
      if (file === null || !external.has(file)) {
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
      if (ts.isImportDeclaration(node)) checkModule(node, node.moduleSpecifier, node.importClause, undefined)
      else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
        checkModule(node, node.moduleSpecifier, undefined, node.exportClause ?? null)
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        report(node, 'dynamisk import() är inte tillåten')
      } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        const [arg] = node.arguments
        const target = arg && ts.isStringLiteral(arg) ? arg.text : null
        const ok =
          relativeToRules === 'index.generated.ts' &&
          node.arguments.length === 1 &&
          target !== null &&
          target.startsWith('./') &&
          GENERATED_FILE.test(target.slice(2))
        if (!ok) report(node, 'require() är bara tillåtet i index.generated.ts för ./generated/*.json')
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(source, visit)
  }
  return violations
}

function checkEdielRuleRegistry(root = path.resolve(__dirname, '..')) {
  // Kod som inte klarar den statiska kontrollen körs aldrig: regler laddas
  // bara när AST-kontrollen är grön (laddning kör modulens toppnivå).
  const sourceViolations = checkSources(root)
  if (sourceViolations.length) return [...sourceViolations, ...scanRuleTree(root).violations]
  const violations = []
  let loaded
  try {
    loaded = loadRules(root)
  } catch (error) {
    return [...violations, `regler kunde inte laddas: ${error.message}`]
  }
  const { entries, sources, generatedFiles, collisions } = loaded
  violations.push(...loaded.violations)
  // Overrides prövas här också, så att en ogranskad override aldrig ligger i trädet.
  violations.push(...require('./generate-ediel-rules.cjs').readOverrides(root, `${RULES_DIR}/overrides`).fel)

  const { validateRule } = createLoader(root)(path.join(root, RULES_DIR, 'defineRule.ts'))
  const seen = new Map()
  for (const { file, rule } of entries) {
    if (seen.has(rule.id)) violations.push(`${file}: id ${rule.id} finns redan i ${seen.get(rule.id)}`)
    seen.set(rule.id, file)
    for (const fel of validateRule(rule)) violations.push(`${file}: ${fel}`)
  }

  const indexPath = path.join(root, INDEX_FILE)
  const current = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : ''
  if (current !== renderIndex(entries, sources, generatedFiles, collisions)) {
    violations.push(`${INDEX_FILE}: inte aktuell, kör node scripts/generate-ediel-rule-index.cjs`)
    return violations
  }

  return violations
}

module.exports = { checkEdielRuleRegistry, checkSources }

if (require.main === module) {
  const violations = checkEdielRuleRegistry()
  for (const { id, handskriven, genererad } of loadRules(path.resolve(__dirname, '..')).collisions) {
    console.warn(`ID-krock: ${id} finns i ${handskriven} och ${genererad}; den handskrivna regeln gäller.`)
  }
  if (violations.length) {
    console.error(`Ediel-regelregistret: ${violations.length} fel`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log('Ediel-regelregistret är giltigt.')
}
