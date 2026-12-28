/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Company filter on service-role queries in lib/ediel and lib/inbound-mail
 * (rättningsplan steg 1: "Noll tjänsterollsfrågor utan bolagsfilter i
 * lib/ediel och lib/inbound-mail, kontrollerat i CI").
 *
 * The application runs on service_role, which bypasses RLS, so every
 * `supabaseService.from(...)` chain carries tenant isolation on its own. This
 * check parses every TypeScript file under the two roots (TypeScript AST, not
 * text) and requires each chain to be bound to a company:
 *
 *   select/update/delete  .eq('company_id', …), .in('company_id', …),
 *                         .filter('company_id', 'eq'|'in', …),
 *                         .match({ company_id … }) or an .or(...) list whose
 *                         every term names company_id
 *   insert/upsert         a payload that carries company_id (object literal,
 *                         array or .map() of them, or a local constant that
 *                         resolves to one)
 *
 * A chain stored in a variable (`let query = supabaseService.from(…)…`) also
 * counts the calls made on that variable in the same function. A filter that
 * is only added inside an if/else/?: branch is NOT a filter: the query runs
 * unscoped on the other branch. RPC calls are not `.from` chains and are not
 * checked here; the function owns its scope.
 *
 * Known limits, on purpose reported as unfiltered rather than guessed: a
 * payload built elsewhere (parameter, imported helper), a table name that is
 * not a literal, a builder returned to or received from another function.
 * Not detected: a builder that is returned early, before the filter is added.
 * The service client handed to another module as an argument is not followed.
 *
 * Every chain without a filter must be listed in
 * scripts/ediel-service-role-company-filter-baseline.json by file + table with
 * a count and a reason. There are two ceilings, and neither rises:
 *
 *   MAX_EXCEPTIONS_CEILING   the first baseline: every query listed by `count`.
 *                            A new file/table pair, a higher count, an unknown
 *                            reason or a total above the ceiling fails.
 *   MAX_ATT_RATTA_CEILING    the part of it with reason ATT_RATTA (defects
 *                            waiting for a fix, not accepted exceptions). No
 *                            new ATT_RATTA query can be added.
 *
 * A new query that legitimately has no company filter (a platform job over
 * every company, a table without company_id, tenant resolution before the
 * company is known, an explicit company_id IS NULL read) is accepted only when
 * both of these hold, and never under ATT_RATTA:
 *
 *   1. the call carries the reason in the code, in a comment directly above
 *      the statement:
 *        // service-role-undantag PLATTFORMSJOBB_ALLA_BOLAG: <why, in words>
 *   2. the baseline lists the file + table with that reason, a `note`, and the
 *      number of such commented queries in `kommenterade`.
 *
 * A commented query without a baseline entry, a baseline entry without the
 * comment, a comment whose reason differs from the entry, or an entry without
 * a note fails. Commented queries do not count against the two ceilings.
 *
 * A lower count passes with a notice; --prune locks it in (removes or lowers
 * entries, lowers maxExceptions and the ceilings in this file). --prune never
 * adds an entry. Two reasons are checked
 * against the code and supabase/schema.sql: PLATTFORMSTABELL_UTAN_COMPANY_ID
 * (the relation must not expose company_id, and a relation without it can
 * carry no other reason) and COMPANY_ID_NULL_UTTRYCKLIGT (every listed query
 * must carry .is('company_id', null)).
 *
 *   node scripts/check-ediel-service-role-company-filter.cjs            check
 *   node scripts/check-ediel-service-role-company-filter.cjs --list     every unfiltered chain with line
 *   node scripts/check-ediel-service-role-company-filter.cjs --prune    lock in a lower count
 */
const fs = require('fs')
const path = require('path')

const MAX_EXCEPTIONS_CEILING = 203
const CEILING_PATTERN = /^const MAX_EXCEPTIONS_CEILING = \d+$/m
// Queries listed with reason ATT_RATTA. Never rises; --prune lowers it.
const MAX_ATT_RATTA_CEILING = 104
const ATT_RATTA_CEILING_PATTERN = /^const MAX_ATT_RATTA_CEILING = \d+$/m
const ROOTS = ['lib/ediel', 'lib/inbound-mail']
const SERVICE_CLIENT = 'supabaseService'
const BASELINE = 'scripts/ediel-service-role-company-filter-baseline.json'
// cleanObject/compactRecord/stripUndefined style helpers: one object in, the same keys out minus empty values.
const KEY_PRESERVING_HELPERS = /^(?:clean|compact|strip|prune|omit(?:Undefined|Null|Empty)|removeUndefined|withoutUndefined)/
const OPERATIONS = new Set(['select', 'insert', 'upsert', 'update', 'delete'])
const KNOWN_REASONS = new Set([
  'PLATTFORMSTABELL_UTAN_COMPANY_ID',
  'COMPANY_ID_NULL_UTTRYCKLIGT',
  'BOLAGSUPPLOSNING_FORE_KANT_BOLAG',
  'PLATTFORMSJOBB_ALLA_BOLAG',
  'ATT_RATTA',
])
// Reasons a new query may carry, with the reason in a comment at the call.
const LEGITIMATE_REASONS = new Set([...KNOWN_REASONS].filter((reason) => reason !== 'ATT_RATTA'))
// At least ten characters of explanation after the reason.
const MARKER_PATTERN = /service-role-undantag ([A-Z_]+):[ \t]*\S[^\n]{9,}/

let typescript = null
function ts() {
  if (!typescript) typescript = require('typescript')
  return typescript
}

function walkFiles(dir, files = []) {
  if (!fs.existsSync(dir)) return files
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      walkFiles(full, files)
    } else if (/\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

/** The expression without parentheses, casts, `satisfies` and non-null assertions. */
function unwrap(node) {
  const t = ts()
  let current = node
  while (current && (t.isParenthesizedExpression(current) || t.isAsExpression(current) || t.isNonNullExpression(current)
    || t.isSatisfiesExpression(current) || t.isTypeAssertionExpression(current))) {
    current = current.expression
  }
  return current
}

/** The outermost wrapper (parentheses, casts) around a node. */
function wrapTop(node) {
  const t = ts()
  let current = node
  while (current.parent && (t.isParenthesizedExpression(current.parent) || t.isAsExpression(current.parent)
    || t.isNonNullExpression(current.parent) || t.isSatisfiesExpression(current.parent)
    || t.isTypeAssertionExpression(current.parent)) && current.parent.expression === current) {
    current = current.parent
  }
  return current
}

function enclosingFunction(node) {
  const t = ts()
  let current = node.parent
  while (current && !t.isFunctionLike(current) && !t.isSourceFile(current)) current = current.parent
  return current
}

function stringValue(node) {
  const t = ts()
  const inner = node && unwrap(node)
  if (!inner) return null
  if (t.isStringLiteral(inner) || t.isNoSubstitutionTemplateLiteral(inner)) return inner.text
  return null
}

function propertyName(name) {
  const t = ts()
  if (!name) return null
  if (t.isIdentifier(name) || t.isStringLiteral(name) || t.isNoSubstitutionTemplateLiteral(name)) return name.text
  if (t.isComputedPropertyName(name)) return stringValue(name.expression)
  return null
}

/** Declaration initializer of a `const` identifier visible from `at`, or null. */
function constInitializer(identifier, at) {
  const t = ts()
  let scope = at
  while (scope) {
    let found = null
    const visit = (node) => {
      if (found) return
      if (node !== scope && t.isFunctionLike(node)) return
      if (t.isVariableDeclaration(node) && t.isIdentifier(node.name) && node.name.text === identifier.text
        && node.initializer && t.isVariableDeclarationList(node.parent) && (node.parent.flags & t.NodeFlags.Const)) {
        found = node.initializer
        return
      }
      t.forEachChild(node, visit)
    }
    if (t.isFunctionLike(scope) || t.isSourceFile(scope)) {
      // A parameter of that name shadows any outer constant: unknown.
      if (t.isFunctionLike(scope) && scope.parameters.some((p) => t.isIdentifier(p.name) && p.name.text === identifier.text)) return null
      visit(scope)
      if (found) return found
    }
    scope = scope.parent
  }
  return null
}

/** 'yes' | 'no' | 'unknown': does the insert/upsert payload carry company_id on every row? */
function payloadHasCompany(node, depth = 0) {
  const t = ts()
  const inner = node && unwrap(node)
  if (!inner || depth > 6) return 'unknown'
  if (t.isObjectLiteralExpression(inner)) {
    let spread = 'no'
    for (const property of inner.properties) {
      if (t.isSpreadAssignment(property)) {
        const result = payloadHasCompany(property.expression, depth + 1)
        if (result === 'yes') return 'yes'
        if (result === 'unknown') spread = 'unknown'
        continue
      }
      if (propertyName(property.name) === 'company_id') return 'yes'
    }
    return spread
  }
  // A null/undefined entry is no row (rows.filter(Boolean)); it decides nothing.
  const isNothing = (expression) => {
    const value = unwrap(expression)
    return value.kind === t.SyntaxKind.NullKeyword || (t.isIdentifier(value) && value.text === 'undefined')
  }
  const combine = (results) => {
    if (results.length > 0 && results.every((result) => result === 'yes')) return 'yes'
    return results.includes('no') ? 'no' : 'unknown'
  }
  if (t.isArrayLiteralExpression(inner)) {
    return combine(inner.elements.filter((element) => !isNothing(element))
      .map((element) => payloadHasCompany(t.isSpreadElement(element) ? element.expression : element, depth + 1)))
  }
  if (t.isConditionalExpression(inner)) {
    return combine([inner.whenTrue, inner.whenFalse].filter((branch) => !isNothing(branch))
      .map((branch) => payloadHasCompany(branch, depth + 1)))
  }
  // rows.filter(...) keeps a subset of the same rows.
  if (t.isCallExpression(inner) && t.isPropertyAccessExpression(inner.expression) && inner.expression.name.text === 'filter') {
    return payloadHasCompany(inner.expression.expression, depth + 1)
  }
  // Helpers that only drop undefined/null values keep the keys that are set.
  if (t.isCallExpression(inner) && t.isIdentifier(inner.expression) && KEY_PRESERVING_HELPERS.test(inner.expression.text)
    && inner.arguments.length === 1) {
    return payloadHasCompany(inner.arguments[0], depth + 1)
  }
  if (t.isCallExpression(inner) && t.isPropertyAccessExpression(inner.expression)
    && ['map', 'flatMap'].includes(inner.expression.name.text) && inner.arguments.length > 0) {
    const callback = unwrap(inner.arguments[0])
    if (t.isArrowFunction(callback) || t.isFunctionExpression(callback)) {
      if (!t.isBlock(callback.body)) return payloadHasCompany(callback.body, depth + 1)
      const returns = []
      const visit = (child) => {
        if (child !== callback && t.isFunctionLike(child)) return
        if (t.isReturnStatement(child) && child.expression) returns.push(payloadHasCompany(child.expression, depth + 1))
        t.forEachChild(child, visit)
      }
      visit(callback.body)
      if (returns.length > 0 && returns.every((result) => result === 'yes')) return 'yes'
      return returns.includes('no') ? 'no' : 'unknown'
    }
    return 'unknown'
  }
  if (t.isIdentifier(inner)) {
    const initializer = constInitializer(inner, inner)
    if (!initializer) return 'unknown'
    const value = unwrap(initializer)
    // const rows = []; rows.push({ … }) in the same function.
    if (t.isArrayLiteralExpression(value) && value.elements.length === 0) {
      const pushed = []
      const scope = enclosingFunction(initializer)
      const visit = (child) => {
        if (t.isCallExpression(child) && t.isPropertyAccessExpression(child.expression) && child.expression.name.text === 'push'
          && t.isIdentifier(unwrap(child.expression.expression)) && unwrap(child.expression.expression).text === inner.text) {
          for (const argument of child.arguments) {
            pushed.push(payloadHasCompany(t.isSpreadElement(argument) ? argument.expression : argument, depth + 1))
          }
        }
        t.forEachChild(child, visit)
      }
      visit(scope)
      return combine(pushed)
    }
    return payloadHasCompany(initializer, depth + 1)
  }
  return 'unknown'
}

function splitTerms(list) {
  const terms = []
  let depth = 0
  let current = ''
  for (const char of list) {
    if (char === ',' && depth === 0) { terms.push(current); current = ''; continue }
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    current += char
  }
  return [...terms, current].map((term) => term.trim()).filter(Boolean)
}

/** A template substitution as or()-term text: postgrestEq('company_id', id) is the term company_id.eq.<id>. */
function spanText(expression) {
  const t = ts()
  const inner = unwrap(expression)
  if (t.isCallExpression(inner) && t.isIdentifier(inner.expression) && /eq$/i.test(inner.expression.text)
    && stringValue(inner.arguments[0]) === 'company_id' && inner.arguments.length === 2) return 'company_id.eq.x'
  return 'x'
}

/** True when every term of a PostgREST or() list binds company_id (eq, in or is.null). */
function orListBindsCompany(node) {
  const t = ts()
  const inner = node && unwrap(node)
  if (!inner) return false
  let text = null
  if (t.isStringLiteral(inner) || t.isNoSubstitutionTemplateLiteral(inner)) text = inner.text
  else if (t.isTemplateExpression(inner)) {
    // Substitutions are values; a placeholder keeps the term structure readable.
    text = inner.head.text + inner.templateSpans.map((span) => `${spanText(span.expression)}${span.literal.text}`).join('')
  }
  if (text === null) return false
  const terms = splitTerms(text)
  const binds = (term) => {
    const group = /^and\((.*)\)$/s.exec(term)
    if (group) return splitTerms(group[1]).some(binds)
    return /^company_id\.(?:eq|in)\./.test(term)
  }
  const companyLess = (term) => /^company_id\.is\.null$/.test(term)
    || (/^and\((.*)\)$/s.test(term) && splitTerms(/^and\((.*)\)$/s.exec(term)[1]).some((inner2) => /^company_id\.is\.null$/.test(inner2)))
  return terms.length > 0 && terms.some(binds) && terms.every((term) => binds(term) || companyLess(term))
}

/** 'company' | 'null' | null for one builder call. */
function filterOfCall(method, args, table, operation) {
  const first = stringValue(args[0])
  // companies owns the tenant identifier. Accept only a direct equality with
  // the current companyId for this table, never an arbitrary primary key.
  if (table === 'companies' && operation === 'select' && method === 'eq' && first === 'id' &&
    args.length === 2 && ts().isIdentifier(args[1]) && args[1].text === 'companyId') return 'company'
  if ((method === 'eq' || method === 'in') && first === 'company_id') return 'company'
  if (method === 'filter' && first === 'company_id' && ['eq', 'in'].includes(stringValue(args[1]) ?? '')) return 'company'
  if (method === 'filter' && first === 'company_id' && stringValue(args[1]) === 'is') return 'null'
  if (method === 'is' && first === 'company_id') return 'null'
  if (method === 'match' && args[0] && payloadHasCompany(args[0]) === 'yes') return 'company'
  if (method === 'or' && orListBindsCompany(args[0])) return 'company'
  return null
}

/**
 * Method calls chained on `start` (an expression), innermost first, and the
 * outermost expression of the chain.
 */
function chainFrom(start) {
  const t = ts()
  const calls = []
  let current = wrapTop(start)
  for (;;) {
    const access = current.parent
    if (access && t.isPropertyAccessExpression(access) && access.expression === current
      && access.parent && t.isCallExpression(access.parent) && access.parent.expression === access) {
      calls.push({ method: access.name.text, args: [...access.parent.arguments], node: access.parent })
      current = wrapTop(access.parent)
      continue
    }
    // (cond ? builder.select(a) : builder.select(b)).eq(…): what follows applies to both branches.
    if (access && t.isConditionalExpression(access) && (access.whenTrue === current || access.whenFalse === current)) {
      current = wrapTop(access)
      continue
    }
    return { calls, top: current }
  }
}

/** Identifier the chain is stored in (declaration or assignment), or null. */
function storedIn(top) {
  const t = ts()
  const parent = top.parent
  if (!parent) return null
  if (t.isVariableDeclaration(parent) && parent.initializer === top && t.isIdentifier(parent.name)) return parent.name.text
  if (t.isBinaryExpression(parent) && parent.right === top && parent.operatorToken.kind === t.SyntaxKind.EqualsToken
    && t.isIdentifier(parent.left)) return parent.left.text
  return null
}

/** True when `node` sits in a branch (if/?:/&&/||/??/switch/loop/try) that does not contain `anchor`. */
function isConditional(node, anchor, boundary) {
  const t = ts()
  const holdsAnchor = (outer) => anchor.pos >= outer.pos && anchor.end <= outer.end
  for (let current = node; current.parent && current !== boundary; current = current.parent) {
    const parent = current.parent
    // A branch that also holds the query's origin is where the whole query lives.
    if (holdsAnchor(current)) continue
    if ((t.isIfStatement(parent) && parent.expression !== current)
      || (t.isConditionalExpression(parent) && parent.condition !== current)
      || (t.isBinaryExpression(parent) && parent.right === current && [t.SyntaxKind.AmpersandAmpersandToken,
        t.SyntaxKind.BarBarToken, t.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind))
      || t.isCaseClause(parent) || t.isDefaultClause(parent) || t.isCatchClause(parent)
      || t.isIterationStatement(parent, false)) return true
  }
  return false
}

/** The sibling branch of the nearest ?: or if/else around `node`, or null. */
function otherBranch(node) {
  const t = ts()
  let current = node
  while (current.parent && !t.isFunctionLike(current.parent)) {
    const parent = current.parent
    if (t.isConditionalExpression(parent) && parent.condition !== current) {
      return parent.whenTrue === current ? parent.whenFalse : parent.whenTrue
    }
    if (t.isIfStatement(parent) && parent.expression !== current) {
      return parent.thenStatement === current ? (parent.elseStatement ?? null) : parent.thenStatement
    }
    current = parent
  }
  return null
}

function analyzeSource(source, fileName = 'file.ts') {
  const t = ts()
  const file = t.createSourceFile(fileName, source, t.ScriptTarget.Latest, true,
    fileName.endsWith('.tsx') ? t.ScriptKind.TSX : t.ScriptKind.TS)

  // Local aliases of the service client: const db = supabaseService [as …].
  const clients = new Set([SERVICE_CLIENT])
  for (let grew = true; grew;) {
    grew = false
    const visit = (node) => {
      if (t.isVariableDeclaration(node) && t.isIdentifier(node.name) && node.initializer && !clients.has(node.name.text)) {
        const initializer = unwrap(node.initializer)
        if (t.isIdentifier(initializer) && clients.has(initializer.text)) { clients.add(node.name.text); grew = true }
      }
      t.forEachChild(node, visit)
    }
    visit(file)
  }

  // Calling unscoped() returns the service client. A normal tenantDb
  // receiver still supplies its own filter and is deliberately excluded.
  const tenantFactories = new Set(['tenantDb'])
  for (const statement of file.statements) {
    if (!t.isImportDeclaration(statement)) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !t.isNamedImports(bindings)) continue
    for (const binding of bindings.elements) {
      if (binding.propertyName?.text === 'tenantDb') tenantFactories.add(binding.name.text)
    }
  }
  function followLocal(node, seen = new Set()) {
    const inner = unwrap(node)
    if (!t.isIdentifier(inner) || seen.has(inner)) return inner
    seen.add(inner)
    const value = constInitializer(inner, inner)
    return value ? followLocal(value, seen) : inner
  }
  function isUnscoped(node) {
    const call = followLocal(node)
    if (!t.isCallExpression(call) || !t.isPropertyAccessExpression(call.expression)
        || call.expression.name.text !== 'unscoped') return false
    const tenant = followLocal(call.expression.expression)
    return t.isCallExpression(tenant) && t.isIdentifier(tenant.expression) && tenantFactories.has(tenant.expression.text)
  }

  const isClient = (node) => {
    let inner = unwrap(node)
    // supabaseService.schema('x').from(...)
    if (t.isCallExpression(inner) && t.isPropertyAccessExpression(inner.expression) && inner.expression.name.text === 'schema') {
      inner = unwrap(inner.expression.expression)
    }
    return (t.isIdentifier(inner) && clients.has(inner.text)) || isUnscoped(inner)
  }

  const chains = []
  const visit = (node) => {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'from' && isClient(node.expression.expression)) {
      chains.push(analyzeChain(node))
    }
    t.forEachChild(node, visit)
  }

  function tableOf(fromCall) {
    const argument = fromCall.arguments[0]
    const literal = stringValue(argument)
    let name = literal
    if (name === null && argument && t.isIdentifier(unwrap(argument))) {
      const initializer = constInitializer(unwrap(argument), fromCall)
      name = initializer ? stringValue(initializer) : null
    }
    if (name === null) return `(dynamisk: ${argument ? argument.getText(file).replace(/\s+/g, ' ').slice(0, 60) : ''})`
    const receiver = unwrap(fromCall.expression.expression)
    if (t.isCallExpression(receiver) && t.isPropertyAccessExpression(receiver.expression)
      && receiver.expression.name.text === 'schema') {
      const schema = stringValue(receiver.arguments[0])
      return `${schema ?? '(dynamiskt schema)'}.${name}`
    }
    return name
  }

  /** The reason in a `service-role-undantag <REASON>: …` comment directly above the statement of the call. */
  function markerOf(fromCall) {
    let statement = fromCall
    while (statement.parent && !t.isBlock(statement.parent) && !t.isSourceFile(statement.parent)
      && !t.isCaseClause(statement.parent) && !t.isDefaultClause(statement.parent)) statement = statement.parent
    for (const range of t.getLeadingCommentRanges(source, statement.getFullStart()) ?? []) {
      const match = MARKER_PATTERN.exec(source.slice(range.pos, range.end))
      if (match) return match[1]
    }
    return null
  }

  function analyzeChain(fromCall) {
    const first = chainFrom(fromCall)
    // const scope = () => supabaseService.from('t'): every scope() call is its own query.
    const factory = first.calls.length === 0 && first.top.parent && t.isArrowFunction(first.top.parent)
      && first.top.parent.body === first.top && first.top.parent.parameters.length === 0
      && t.isVariableDeclaration(first.top.parent.parent) && t.isIdentifier(first.top.parent.parent.name)
      ? first.top.parent.parent.name.text : null
    if (factory) {
      const outer = enclosingFunction(first.top.parent)
      const uses = []
      const collect = (node) => {
        if (t.isCallExpression(node) && t.isIdentifier(node.expression) && node.expression.text === factory
          && node.arguments.length === 0 && node.pos >= first.top.end) uses.push(node)
        t.forEachChild(node, collect)
      }
      collect(outer)
      const results = uses.map((use) => judge(fromCall, use, enclosingFunction(use), chainFrom(use)))
      const open = results.find((result) => !result.filtered)
      if (results.length > 0) return open ?? results[0]
    }
    return judge(fromCall, fromCall, enclosingFunction(fromCall), first)
  }

  function judge(fromCall, anchor, scope, first) {
    const steps = [] // { method, args, node, conditional }
    for (const call of first.calls) steps.push({ ...call, conditional: isConditional(call.node, anchor, scope) })
    // Follow the builder through the variables it is stored in, within the function.
    const names = new Set()
    const queue = []
    const store = (top) => {
      const name = storedIn(top)
      if (!name || names.has(name)) return
      names.add(name)
      // A declared variable lives in its block; a same-named variable in another block is another query.
      let block = scope
      if (t.isVariableDeclaration(top.parent)) {
        block = top.parent
        while (block !== scope && !t.isBlock(block) && !t.isSourceFile(block)) block = block.parent
      }
      queue.push({ name, block })
    }
    store(first.top)
    while (queue.length > 0) {
      const { name, block } = queue.shift()
      const uses = []
      const collect = (node) => {
        if (t.isIdentifier(node) && node.text === name && node.pos >= anchor.end
          && !(t.isVariableDeclaration(node.parent) && node.parent.name === node)
          && !(t.isPropertyAccessExpression(node.parent) && node.parent.name === node)
          && !(t.isPropertyAssignment(node.parent) && node.parent.name === node)) {
          uses.push(node)
        }
        t.forEachChild(node, collect)
      }
      collect(block)
      for (const use of uses) {
        const next = chainFrom(use)
        if (next.calls.length === 0) continue
        for (const call of next.calls) steps.push({ ...call, conditional: isConditional(call.node, anchor, scope) })
        store(next.top)
      }
    }

    const operation = steps.map((step) => step.method).find((method) => OPERATIONS.has(method)) ?? 'unknown'
    const line = file.getLineAndCharacterOfPosition(fromCall.getStart(file)).line + 1
    const result = { table: tableOf(fromCall), operation, line, filtered: false, detail: '', marker: markerOf(fromCall) }

    const filters = steps.map((step) => ({ kind: filterOfCall(step.method, step.args, result.table, operation), conditional: step.conditional, node: step.node }))
      .filter((filter) => filter.kind)
    // company ? q.eq('company_id', company) : q.is('company_id', null) (or if/else): both
    // branches scope the query, to one company or to company-less rows, never wider.
    for (const filter of filters) {
      if (!filter.conditional || filter.kind !== 'company') continue
      const other = otherBranch(filter.node)
      if (other && filters.some((candidate) => candidate !== filter && candidate.node.pos >= other.pos && candidate.node.end <= other.end)) {
        filter.conditional = false
      }
    }
    const write = steps.find((step) => step.method === 'insert' || step.method === 'upsert')
    if (write) {
      const payload = payloadHasCompany(write.args[0])
      if (payload === 'yes') return { ...result, filtered: true }
      return { ...result, detail: payload === 'no' ? 'payload utan company_id' : 'payload ej utläsbar (byggs utanför anropet)' }
    }
    if (filters.some((filter) => filter.kind === 'company' && !filter.conditional)) return { ...result, filtered: true }
    if (filters.some((filter) => filter.kind === 'company')) return { ...result, detail: 'bolagsfilter endast i villkorlig gren' }
    if (filters.some((filter) => filter.kind === 'null')) return { ...result, detail: 'company_id IS NULL' }
    return { ...result, detail: operation === 'unknown' ? 'kedjan lämnar funktionen utan filter' : 'inget bolagsfilter' }
  }

  visit(file)
  return chains
}

function scan(root = process.cwd()) {
  const chains = []
  for (const dir of ROOTS) {
    for (const file of walkFiles(path.join(root, dir)).sort()) {
      const rel = path.relative(root, file).split(path.sep).join('/')
      for (const chain of analyzeSource(fs.readFileSync(file, 'utf8'), rel)) chains.push({ file: rel, ...chain })
    }
  }
  return chains
}

/**
 * Relations of the captured schema and whether they expose company_id:
 * CREATE TABLE columns, and the select list of CREATE VIEW.
 */
function relationsWithCompany(schemaSql) {
  const relations = new Map()
  for (const match of schemaSql.matchAll(/^CREATE (?:UNLOGGED )?TABLE public\.("?[\w$]+"?) \(\n([\s\S]*?)^\);/gm)) {
    relations.set(match[1].replace(/"/g, ''), /^\s+"?company_id"? /m.test(match[2]))
  }
  for (const match of schemaSql.matchAll(/^CREATE (?:OR REPLACE )?(?:MATERIALIZED )?VIEW public\.("?[\w$]+"?)[^\n]*\n([\s\S]*?);$/gm)) {
    relations.set(match[1].replace(/"/g, ''), /\bcompany_id\b/.test(match[2].split(/\n\s*FROM\b/)[0]))
  }
  return relations
}

const key = (entry) => `${entry.file}|${entry.table}`

/** A query with a legitimate reason in a comment at the call. An ATT_RATTA or unknown marker is no marker. */
const isCommented = (chain) => !chain.filtered && LEGITIMATE_REASONS.has(chain.marker)

/** Unfiltered queries per file|table: those listed by `count` (no comment at the call). */
function countUnfiltered(chains) {
  const counts = new Map()
  for (const chain of chains) {
    if (chain.filtered || isCommented(chain)) continue
    counts.set(key(chain), (counts.get(key(chain)) ?? 0) + 1)
  }
  return counts
}

/** Unfiltered queries per file|table that carry their reason in a comment at the call. */
function countCommented(chains) {
  const counts = new Map()
  for (const chain of chains) {
    if (!isCommented(chain)) continue
    counts.set(key(chain), (counts.get(key(chain)) ?? 0) + 1)
  }
  return counts
}

const countOf = (entry) => entry.count ?? 0
const commentedOf = (entry) => entry.kommenterade ?? 0

/** Compare the unfiltered chains with the baseline. */
function evaluateBaseline(chains, baseline, ceiling = MAX_EXCEPTIONS_CEILING, relations = new Map(), attRattaCeiling = null) {
  const failures = []
  const notices = []
  const exceptions = Array.isArray(baseline.exceptions) ? baseline.exceptions : []
  const total = exceptions.reduce((sum, entry) => sum + (Number.isSafeInteger(entry.count) ? entry.count : 0), 0)
  const attRatta = exceptions.filter((entry) => entry.reason === 'ATT_RATTA')
    .reduce((sum, entry) => sum + (Number.isSafeInteger(entry.count) ? entry.count : 0), 0)
  if (attRattaCeiling !== null) {
    if (attRatta > attRattaCeiling) failures.push(`${attRatta} queries are listed with reason ATT_RATTA, but MAX_ATT_RATTA_CEILING is ${attRattaCeiling}; ATT_RATTA never grows`)
    else if (attRatta < attRattaCeiling) notices.push(`${attRatta} queries with reason ATT_RATTA, down from ${attRattaCeiling}`)
  }
  if (!Number.isSafeInteger(baseline.maxExceptions) || baseline.maxExceptions < 0) {
    failures.push('maxExceptions must be a non-negative integer')
  } else {
    if (baseline.maxExceptions !== ceiling) failures.push(`maxExceptions ${baseline.maxExceptions} must equal MAX_EXCEPTIONS_CEILING ${ceiling} in scripts/check-ediel-service-role-company-filter.cjs`)
    if (total !== baseline.maxExceptions) failures.push(`the listed counts add up to ${total}, but maxExceptions is ${baseline.maxExceptions}`)
  }
  const listed = new Map()
  for (const entry of exceptions) {
    if (listed.has(key(entry))) failures.push(`duplicate exception ${entry.file} (${entry.table})`)
    listed.set(key(entry), entry)
    if (!KNOWN_REASONS.has(entry.reason)) failures.push(`exception ${entry.file} (${entry.table}) has unknown reason "${entry.reason}"`)
    const commentedListed = entry.kommenterade
    const countValid = commentedListed === undefined
      ? Number.isSafeInteger(entry.count) && entry.count >= 1
      : (entry.count === undefined || (Number.isSafeInteger(entry.count) && entry.count >= 0))
    if (!countValid) failures.push(`exception ${entry.file} (${entry.table}) needs a positive count`)
    if (commentedListed !== undefined) {
      if (!Number.isSafeInteger(commentedListed) || commentedListed < 1) failures.push(`exception ${entry.file} (${entry.table}): kommenterade must be a positive integer`)
      if (!LEGITIMATE_REASONS.has(entry.reason)) failures.push(`exception ${entry.file} (${entry.table}): a commented query cannot have reason "${entry.reason}"`)
      if (typeof entry.note !== 'string' || entry.note.trim().length < 10) failures.push(`exception ${entry.file} (${entry.table}): a commented query needs a note that says why`)
    }
    // A reason is a claim about the code and the schema; the two that can be checked are checked.
    if (entry.reason === 'PLATTFORMSTABELL_UTAN_COMPANY_ID' && relations.get(entry.table) === true) {
      failures.push(`exception ${entry.file} (${entry.table}) says the table has no company_id, but supabase/schema.sql shows one`)
    }
    if (KNOWN_REASONS.has(entry.reason) && entry.reason !== 'PLATTFORMSTABELL_UTAN_COMPANY_ID' && relations.get(entry.table) === false) {
      failures.push(`exception ${entry.file} (${entry.table}) has reason ${entry.reason}, but the table has no company_id column; use PLATTFORMSTABELL_UTAN_COMPANY_ID`)
    }
    if (entry.reason === 'COMPANY_ID_NULL_UTTRYCKLIGT'
      && chains.some((chain) => !chain.filtered && key(chain) === key(entry) && chain.detail !== 'company_id IS NULL')) {
      failures.push(`exception ${entry.file} (${entry.table}) says every query is scoped with company_id IS NULL, but one is not`)
    }
  }
  const actual = countUnfiltered(chains)
  for (const [pair, count] of [...actual].sort()) {
    const entry = listed.get(pair)
    const lines = chains.filter((chain) => !chain.filtered && !isCommented(chain) && key(chain) === pair)
      .map((chain) => `${chain.line} ${chain.operation}: ${chain.detail}`).join('; ')
    const [file, table] = pair.split('|')
    // An entry that lists only commented queries allows no query without the comment.
    if (!entry || countOf(entry) === 0) failures.push(`service-role query without company filter: ${file} table ${table} (${lines})`)
    else if (count > entry.count) failures.push(`${file} table ${table}: ${count} queries without company filter, the baseline allows ${entry.count} (${lines})`)
    else if (count < entry.count) notices.push(`${file} table ${table}: ${count} unfiltered, down from ${entry.count}`)
  }
  for (const entry of exceptions) {
    if (countOf(entry) > 0 && !actual.has(key(entry))) notices.push(`${entry.file} table ${entry.table}: 0 unfiltered, down from ${entry.count}`)
  }
  // Queries with the reason in a comment at the call: listed one for one, with the same reason.
  const commented = countCommented(chains)
  for (const [pair, count] of [...commented].sort()) {
    const entry = listed.get(pair)
    const marked = chains.filter((chain) => isCommented(chain) && key(chain) === pair)
    const lines = marked.map((chain) => `${chain.line} ${chain.operation}: ${chain.marker}`).join('; ')
    const [file, table] = pair.split('|')
    if (!entry || commentedOf(entry) === 0) failures.push(`commented service-role query is not listed in the baseline: ${file} table ${table} (${lines}); add the pair with reason, note and kommenterade`)
    else {
      if (count > commentedOf(entry)) failures.push(`${file} table ${table}: ${count} commented queries without company filter, the baseline lists ${commentedOf(entry)} (${lines})`)
      else if (count < commentedOf(entry)) notices.push(`${file} table ${table}: ${count} commented, down from ${commentedOf(entry)}`)
      const other = marked.find((chain) => chain.marker !== entry.reason)
      if (other) failures.push(`${file} table ${table}: the comment at line ${other.line} says ${other.marker}, the baseline says ${entry.reason}`)
    }
  }
  for (const entry of exceptions) {
    if (commentedOf(entry) > 0 && !commented.has(key(entry))) {
      failures.push(`exception ${entry.file} (${entry.table}) lists ${commentedOf(entry)} commented queries, but no call carries a service-role-undantag comment`)
    }
  }
  return { failures, notices, actual, commented, attRatta }
}

/** The file's text, or null when it does not exist. */
function readOptional(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** Replaces the whole file in one step, so a reader never sees half of it. */
function replaceFile(file, text) {
  const next = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(next, text, { flag: 'wx' })
    fs.renameSync(next, file)
  } catch (error) {
    fs.rmSync(next, { force: true })
    throw error
  }
}

function main() {
  const root = process.cwd()
  const baselinePath = path.join(root, BASELINE)
  const scriptPath = path.join(root, 'scripts', 'check-ediel-service-role-company-filter.cjs')
  const chains = scan(root)
  const unfiltered = chains.filter((chain) => !chain.filtered)

  if (process.argv.includes('--list')) {
    for (const chain of unfiltered) console.log(`${chain.file}:${chain.line}\t${chain.table}\t${chain.operation}\t${chain.detail}`)
    console.log(`${unfiltered.length} of ${chains.length} supabaseService.from() chains have no company filter.`)
    return
  }

  const baselineText = readOptional(baselinePath)
  if (baselineText === null) {
    console.error(`Missing ${BASELINE}.`)
    process.exit(1)
  }
  const baseline = JSON.parse(baselineText)
  const scriptText = readOptional(scriptPath)
  const ceilingSource = scriptText === null ? null : CEILING_PATTERN.exec(scriptText)?.[0]
  const ceiling = ceilingSource ? Number(ceilingSource.split('=')[1]) : MAX_EXCEPTIONS_CEILING
  const schemaText = readOptional(path.join(root, 'supabase', 'schema.sql'))
  const relations = schemaText === null ? new Map() : relationsWithCompany(schemaText)
  const attSource = scriptText === null ? null : ATT_RATTA_CEILING_PATTERN.exec(scriptText)?.[0]
  const attCeiling = attSource ? Number(attSource.split('=')[1]) : MAX_ATT_RATTA_CEILING
  const { failures, notices, actual, commented, attRatta } = evaluateBaseline(chains, baseline, ceiling, relations, attCeiling)

  if (process.argv.includes('--prune')) {
    baseline.exceptions = (baseline.exceptions ?? [])
      .filter((entry) => actual.has(key(entry)) || commented.has(key(entry)))
      .map((entry) => {
        const { count: _count, kommenterade: _kommenterade, ...rest } = entry
        const count = Math.min(countOf(entry), actual.get(key(entry)) ?? 0)
        const kommenterade = Math.min(commentedOf(entry), commented.get(key(entry)) ?? 0)
        return { file: rest.file, table: rest.table, ...(count > 0 || kommenterade === 0 ? { count } : {}), ...(kommenterade > 0 ? { kommenterade } : {}),
          ...Object.fromEntries(Object.entries(rest).filter(([name]) => name !== 'file' && name !== 'table')) }
      })
      .filter((entry) => countOf(entry) + commentedOf(entry) > 0)
    const total = baseline.exceptions.reduce((sum, entry) => sum + countOf(entry), 0)
    baseline.maxExceptions = Math.min(baseline.maxExceptions, total)
    replaceFile(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`)
    const attAfter = baseline.exceptions.filter((entry) => entry.reason === 'ATT_RATTA').reduce((sum, entry) => sum + countOf(entry), 0)
    if (ceilingSource && (baseline.maxExceptions < ceiling || attAfter < attCeiling)) {
      let source = scriptText
      if (baseline.maxExceptions < ceiling) source = source.replace(CEILING_PATTERN, `const MAX_EXCEPTIONS_CEILING = ${baseline.maxExceptions}`)
      if (attSource && attAfter < attCeiling) source = source.replace(ATT_RATTA_CEILING_PATTERN, `const MAX_ATT_RATTA_CEILING = ${attAfter}`)
      replaceFile(scriptPath, source)
    }
    console.log(`Service-role company filter: baseline pruned to ${baseline.maxExceptions} unfiltered queries in ${baseline.exceptions.length} file/table pairs.`)
    return
  }

  if (failures.length > 0) {
    console.error(`Service-role company filter check failed (${failures.length} issue(s)):`)
    for (const failure of failures) console.error(`- ${failure}`)
    console.error('')
    console.error('service_role bypasses RLS. Add .eq(\'company_id\', companyId) (or .match/.in, or company_id in the insert payload),')
    console.error('use tenantDb(companyId) from lib/supabase/tenantDb, or move the access into an RPC that takes the company.')
    console.error(`The exception list in ${BASELINE} may only shrink. A new query that legitimately covers every company needs`)
    console.error('a "// service-role-undantag <REASON>: <why>" comment at the call and a baseline entry with reason, note and kommenterade.')
    process.exit(1)
  }
  for (const notice of notices) console.log(`Service-role company filter: ${notice}. Run with --prune to lock it in.`)
  const commentedTotal = [...commented.values()].reduce((sum, count) => sum + count, 0)
  console.log(`Service-role company filter: ${chains.length} supabaseService.from() chains in ${ROOTS.join(' and ')}, ${unfiltered.length} listed without company filter (${attRatta} marked ATT_RATTA, ${commentedTotal} with the reason in a comment at the call), none new.`)
}

module.exports = {
  MAX_EXCEPTIONS_CEILING, MAX_ATT_RATTA_CEILING, KNOWN_REASONS, LEGITIMATE_REASONS, ROOTS, analyzeSource, scan, evaluateBaseline, countUnfiltered,
  countCommented, relationsWithCompany,
}
if (require.main === module) main()
