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
const STOCKHOLM_ALLOWED = new Set([
  'addCalendarDays',
  'dateObjectTimeMs',
  'stockholmDateForInstant',
  'stockholmDayEndUtc',
  'strictIsoDate',
])

// Tillåtelselista över globala identifierare i rules/**. Varje annan fri
// identifierare (inte deklarerad i filen och inte importerad) är ett fel.
// Värdet är null = alla egenskaper, annars ett predikat för den egenskap som läses.
const ALLOWED_GLOBALS = new Map([
  ['Array', null],
  ['Boolean', null],
  ['Error', null],
  ['Infinity', null],
  ['JSON', null],
  ['Map', null],
  ['Math', (name) => name !== 'random'],
  ['NaN', null],
  ['Number', null],
  ['Object', (name) => ['keys', 'values', 'entries', 'freeze', 'fromEntries'].includes(name)],
  ['RangeError', null],
  ['Set', null],
  ['String', null],
  ['Symbol', (name) => name === 'for'],
  ['TypeError', null],
  ['undefined', null],
])

// Egenskaper som når konstruktorer och prototyper, eller som läser värdens tidszon.
const DENIED_PROPERTIES = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'getDate',
  'getDay',
  'getFullYear',
  'getHours',
  'getMilliseconds',
  'getMinutes',
  'getMonth',
  'getSeconds',
  'getTimezoneOffset',
  'getYear',
  'setDate',
  'setFullYear',
  'setHours',
  'setMilliseconds',
  'setMinutes',
  'setMonth',
  'setSeconds',
  'toDateString',
  'toLocaleDateString',
  'toLocaleString',
  'toLocaleTimeString',
  'toString',
  'toTimeString',
])

// Namn som inte får deklareras lokalt, så att en lokal inte kan dölja en global.
const GLOBAL_NAMES = new Set([
  ...Object.getOwnPropertyNames(globalThis),
  'arguments',
  'document',
  'exports',
  'global',
  'module',
  'require',
  'self',
  'window',
])

const DECLARATION_KINDS = [
  ts.isVariableDeclaration,
  ts.isParameter,
  ts.isFunctionDeclaration,
  ts.isFunctionExpression,
  ts.isClassDeclaration,
  ts.isClassExpression,
  ts.isEnumDeclaration,
  ts.isImportClause,
  ts.isNamespaceImport,
  ts.isImportSpecifier,
  ts.isImportEqualsDeclaration,
]

/** Namn som deklareras i filen (variabler, parametrar, funktioner, klasser, importer m.m.). */
function declaredNames(source) {
  const names = new Map()
  const add = (name) => {
    if (ts.isIdentifier(name)) names.set(name.text, name)
    else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) if (ts.isBindingElement(element)) add(element.name)
    }
  }
  const visit = (node) => {
    if (node.name && DECLARATION_KINDS.some((is) => is(node))) add(node.name)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return names
}

const NAMED_PARENTS = [
  ...DECLARATION_KINDS,
  ts.isEnumMember,
  ts.isPropertyAssignment,
  ts.isPropertyDeclaration,
  ts.isPropertySignature,
  ts.isMethodDeclaration,
  ts.isMethodSignature,
  ts.isGetAccessorDeclaration,
  ts.isSetAccessorDeclaration,
  ts.isTypeAliasDeclaration,
  ts.isInterfaceDeclaration,
  ts.isTypeParameterDeclaration,
  ts.isLabeledStatement,
]

/** Identifieraren är ett namn (egenskap, deklaration, etikett), inte en referens till ett värde. */
function isNameOnly(node) {
  const parent = node.parent
  if (!parent) return false
  if ((ts.isPropertyAccessExpression(parent) || ts.isQualifiedName(parent)) && parent.name === node) return true
  if (ts.isBindingElement(parent) || ts.isExportSpecifier(parent)) return true
  if (ts.isBreakOrContinueStatement(parent) && parent.label === node) return true
  return parent.name === node && NAMED_PARENTS.some((is) => is(parent))
}

/** `new Date(x)` med exakt ett argument och utan spridning är den enda tillåtna användningen av Date. */
function isDateWithOneArgument(node) {
  const parent = node.parent
  return (
    ts.isNewExpression(parent) &&
    parent.expression === node &&
    parent.arguments !== undefined &&
    parent.arguments.length === 1 &&
    !ts.isSpreadElement(parent.arguments[0])
  )
}

/**
 * AST-kontroll av varje .ts under rules/ med tillåtelselistor: importgräns,
 * inga cirkulära importer, bara vitlistade namngivna importer från
 * lib/time/stockholm.ts, bara tillåtna globala identifierare, Date bara som
 * new Date(argument), inga konstruktor- eller prototypvägar, beräknad
 * egenskapsåtkomst bara med literaler och inga tidszonsberoende Date-metoder.
 */
function checkSources(root = path.resolve(__dirname, '..')) {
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
    const declared = declaredNames(source)
    for (const [name, node] of declared) {
      if (GLOBAL_NAMES.has(name) && !ALLOWED_GLOBALS.has(name)) report(node, `${name}: lokal deklaration döljer en global`)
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

    const checkProperty = (node, name) => {
      if (DENIED_PROPERTIES.has(name)) report(node, `egenskapen ${name} är inte tillåten`)
    }

    const checkIdentifier = (node) => {
      const name = node.text
      if (name === 'Date') {
        if (!isDateWithOneArgument(node)) report(node, 'Date får bara användas som new Date(argument) med ett argument')
        return
      }
      if (declared.has(name)) return
      if (!ALLOWED_GLOBALS.has(name)) {
        report(node, `${name} är inte en tillåten global`)
        return
      }
      const member = ALLOWED_GLOBALS.get(name)
      const parent = node.parent
      const access = ts.isPropertyAccessExpression(parent) && parent.expression === node ? parent.name.text : null
      if (member && (access === null || !member(access))) {
        report(node, `${name}${access ? `.${access}` : ''} är inte tillåtet`)
      }
    }

    const visit = (node) => {
      // Rena typnoder hoppas över. Arv (`extends X`) är ett värde och besöks.
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return
      if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return
      if (ts.isImportDeclaration(node)) {
        checkModule(node, node.moduleSpecifier, node.importClause, undefined)
        return
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
        if (!node.isTypeOnly) checkModule(node, node.moduleSpecifier, undefined, node.exportClause ?? null)
        return
      }
      if (ts.isImportEqualsDeclaration(node)) report(node, 'import = require är inte tillåtet')
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        report(node, 'dynamisk import() är inte tillåten')
      }
      if (ts.isMetaProperty(node)) report(node, 'import.meta är inte tillåtet')
      if (ts.isPropertyAccessExpression(node)) checkProperty(node, node.name.text)
      if (ts.isBindingElement(node)) {
        const key = node.propertyName ?? node.name
        if (ts.isIdentifier(key) || ts.isStringLiteral(key)) checkProperty(node, key.text)
        else if (ts.isComputedPropertyName(key)) report(node, 'beräknad egenskap i destrukturering är inte tillåten')
      }
      if (ts.isElementAccessExpression(node)) {
        const key = node.argumentExpression
        if (ts.isStringLiteral(key)) checkProperty(node, key.text)
        else if (!ts.isNumericLiteral(key)) report(node, 'beräknad egenskapsåtkomst får bara ha en sträng- eller talliteral')
      }
      if (ts.isIdentifier(node) && !isNameOnly(node)) checkIdentifier(node)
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

module.exports = { checkEdielRuleRegistry, checkSources }

if (require.main === module) {
  const violations = checkEdielRuleRegistry()
  if (violations.length) {
    console.error(`Ediel-regelregistret: ${violations.length} fel`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log('Ediel-regelregistret är giltigt.')
}
