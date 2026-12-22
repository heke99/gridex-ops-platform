/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Company-table open-read ratchet (C2-BRP-RLS).
 *
 * A permissive SELECT or ALL policy for authenticated, anon or PUBLIC whose
 * USING predicate does not bind rows to the caller's companies (USING (true),
 * (1 = 1), auth.uid() IS NOT NULL, CASE ... THEN true, company_id <> ...,
 * an unknown function, ...) lets a client read every company's rows of a table
 * that carries company_id, unless a restrictive company guard narrows it.
 *
 * The checked state is the captured canonical schema (supabase/schema.sql)
 * with every migration newer than the capture (newer than latest_migration in
 * scripts/supabase-types-manifest.json) applied on top: their literal
 * CREATE/ALTER/DROP POLICY, CREATE TABLE and ADD COLUMN company_id statements,
 * with SQL comments removed. Policy SQL built at run time (EXECUTE of a
 * string, format('%I')) in such a migration fails the check for manual
 * review until the schema capture shows its effect.
 *
 * Every open read must be listed in scripts/company-rls-using-true-ratchet.json
 * with reason "restrictive_company_guard", accepted only while a restrictive
 * SELECT/ALL guard with the exact canonical company predicate (or a
 * restrictive deny) covers every client role of the policy. The list may only
 * shrink: maxExceptions in the JSON must equal the number of entries and
 * MAX_EXCEPTIONS_CEILING below, so the count cannot be raised through the JSON
 * alone, and the test pins the set of entries. A listed entry that is no
 * longer an open read fails until removed; --prune removes stale entries and
 * lowers both the JSON and the ceiling in this file. It never adds an entry.
 */
const fs = require('fs')
const path = require('path')

const MAX_EXCEPTIONS_CEILING = 50
const CLIENT_ROLES = ['authenticated', 'anon', 'public']
const READ_COMMANDS = new Set(['ALL', 'SELECT'])
const KNOWN_REASONS = new Set(['restrictive_company_guard'])
const CEILING_PATTERN = /^const MAX_EXCEPTIONS_CEILING = \d+$/m

function unquote(identifier) {
  const trimmed = identifier.trim()
  return /^"/.test(trimmed)
    ? trimmed.replace(/"((?:[^"]|"")+)"/g, (_, inner) => inner.replace(/""/g, '"'))
    : trimmed.toLowerCase()
}

/** schema.table with unquoted, case-folded parts; the default schema is public. */
function qualifiedName(identifier) {
  const parts = identifier.trim().match(/"(?:[^"]|"")+"|[^.\s]+/g) ?? []
  const names = parts.map(unquote)
  return names.length === 1 ? `public.${names[0]}` : names.join('.')
}

/** SQL without -- and block comments; literals and quoted identifiers are kept. */
function stripComments(sql) {
  let out = ''
  let quote = null
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]
    if (quote) {
      out += char
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      out += char
    } else if (char === '-' && sql[index + 1] === '-') {
      while (index < sql.length && sql[index] !== '\n') index += 1
      out += '\n'
    } else if (char === '/' && sql[index + 1] === '*') {
      let depth = 0
      for (; index < sql.length; index += 1) {
        if (sql[index] === '/' && sql[index + 1] === '*') { depth += 1; index += 1 }
        else if (sql[index] === '*' && sql[index + 1] === '/') { depth -= 1; index += 1; if (depth === 0) break }
      }
      out += ' '
    } else {
      out += char
    }
  }
  return out
}

/** Index of the parenthesis closing the one that opens at `open`, or -1. */
function closingParen(text, open) {
  let depth = 0
  let quote = null
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"') quote = char
    else if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function balanced(text, open) {
  if (text[open] !== '(') return null
  const close = closingParen(text, open)
  return close < 0 ? null : text.slice(open + 1, close)
}

/** Lower-case, whitespace-normalized predicate without its outer parentheses. */
function normalizeExpression(expression) {
  let text = stripComments(expression).replace(/\s+/g, ' ').trim().toLowerCase().replace(/\( /g, '(').replace(/ \)/g, ')')
  for (;;) {
    if (text.startsWith('(') && closingParen(text, 0) === text.length - 1) {
      text = text.slice(1, -1).trim()
      continue
    }
    // ( SELECT f() [AS f] ) initplan wrappers are the same predicate as f().
    const wrapped = /^select (.+?)(?: as [a-z_][a-z0-9_]*)?$/.exec(text)
    if (wrapped && !/\bfrom\b/.test(wrapped[1])) {
      text = wrapped[1].trim()
      continue
    }
    return text
  }
}

const wordAt = (text, index, word) => text.startsWith(word, index)
  && !/[\w$]/.test(text[index - 1] ?? '') && !/[\w$]/.test(text[index + word.length] ?? '')

/** Split at a top-level separator, outside parentheses, CASE ... END and literals. */
function splitTop(text, token) {
  const parts = []
  let depth = 0
  let quote = null
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"') quote = char
    else if (char === '(' || wordAt(text, index, 'case')) depth += 1
    else if (char === ')' || wordAt(text, index, 'end')) depth -= 1
    else if (depth === 0 && text.startsWith(token, index)) {
      parts.push(text.slice(start, index))
      start = index + token.length
      index += token.length - 1
    }
  }
  parts.push(text.slice(start))
  return parts
}

const PRIVILEGE_GATES = [
  /^public\.gridex_user_is_platform_admin\(\)$/,
  /^(?:\(select auth\.role\(\)(?: as role)?\)|auth\.role\(\)) = 'service_role'(?:::text)?$/,
  /^public\.gridex_portfolio_actor_is_superadmin\((?:\(select auth\.uid\(\)(?: as uid)?\)|auth\.uid\(\))\)$/,
  /^public\.gridex_has_permission\((?:\(select auth\.uid\(\)(?: as uid)?\)|auth\.uid\(\)), '[a-z0-9_.:-]+'(?:::text)?\)$/,
]
// Functions that bind a row to the caller's company, membership or delegation.
const COMPANY_BINDING_FUNCTIONS = new Set([
  'public.gridex_can_read_company', 'public.gridex_can_write_company', 'public.gridex_user_company_ids',
  'gridex_user_company_ids', 'public.gridex_user_can_manage_company', 'public.gridex_portfolio_actor_has_permission',
])
// Caller identity and session helpers; they bind nothing on their own.
const CALLER_FUNCTIONS = new Set(['auth.uid', 'auth.jwt', 'auth.role', 'public.gridex_is_current_session_allowed',
  'public.gridex_user_is_platform_admin'])
// SQL keywords that may precede a parenthesis without being a call.
const SQL_KEYWORDS = new Set(['exists', 'in', 'any', 'all', 'some', 'array', 'and', 'or', 'not', 'when', 'then', 'else',
  'from', 'on', 'where', 'select', 'as', 'values', 'is', 'using', 'join'])

function calledFunctions(atom) {
  const text = atom.replace(/'(?:[^']|'')*'/g, "''")
  return [...text.matchAll(/([a-z_][a-z0-9_$]*(?:\.[a-z_][a-z0-9_$]*)?)\s*\(/g)]
    .map((match) => match[1]).filter((name) => !SQL_KEYWORDS.has(name))
}

/** A name as literal text in a regular expression. */
function escapeRegExp(name) {
  return name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
}

function referencesRow(atom, columns, table) {
  const text = atom.replace(/'(?:[^']|'')*'/g, "''")
  const short = escapeRegExp(table.split('.').pop().toLowerCase())
  return [...columns].some((column) => {
    const name = escapeRegExp(column.toLowerCase())
    return new RegExp(`(?<![\\w.$])(?:(?:[a-z_][a-z0-9_]*\\.)?${short}\\.)?${name}(?![\\w$(])`).test(text)
  })
}

/** The file's text, or null when it does not exist. */
function readIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/** Result expressions (THEN and ELSE branches) of a whole-atom CASE, or null. */
function caseResults(atom) {
  if (!/^case\b/.test(atom) || !/\bend$/.test(atom)) return null
  const body = atom.slice(4, -3).trim()
  const [branches, otherwise] = splitTop(body, ' else ')
  const results = splitTop(` ${branches}`, ' when ').slice(1).map((branch) => splitTop(branch, ' then ')[1])
  if (results.some((result) => result === undefined)) return null
  return otherwise === undefined ? results : [...results, otherwise]
}

/**
 * True when the predicate admits rows of every company to every caller it
 * admits at all: a disjunction with one open branch, a conjunction of open
 * terms, or a CASE with an open result. A term is restrictive only when it is
 * false or NULL, one exact platform-admin, service-role, superadmin or
 * named-permission gate, company_id IS NULL (company-less rows), or a positive
 * condition that reads a column of the row and binds it to the caller through
 * auth.uid()/auth.jwt() or a known company-binding function. A negation
 * (<>, IS DISTINCT FROM, NOT), an unknown function or a nested CASE is open.
 */
function isOpenPredicate(expression, columns, table) {
  const text = normalizeExpression(expression)
  const disjuncts = splitTop(text, ' or ')
  if (disjuncts.length > 1) return disjuncts.some((term) => isOpenPredicate(term, columns, table))
  const conjuncts = splitTop(text, ' and ')
  if (conjuncts.length > 1) return conjuncts.every((term) => isOpenPredicate(term, columns, table))
  const results = caseResults(text)
  if (results) return results.some((result) => isOpenPredicate(result, columns, table))
  if (text === 'false' || text === 'null') return false
  if (/^(?:[a-z_][a-z0-9_]*\.){0,2}company_id is null$/.test(text)) return false
  if (PRIVILEGE_GATES.some((gate) => gate.test(text))) return false
  const literalFree = text.replace(/'(?:[^']|'')*'/g, "''")
  if (/<>|!=|\bis distinct from\b|\bnot\b(?! null\b)|\bcase\b/.test(literalFree)) return true
  const functions = calledFunctions(text)
  if (functions.some((name) => !COMPANY_BINDING_FUNCTIONS.has(name) && !CALLER_FUNCTIONS.has(name))) return true
  const bindsCaller = functions.some((name) => COMPANY_BINDING_FUNCTIONS.has(name))
    || functions.includes('auth.uid') || functions.includes('auth.jwt')
  return !(referencesRow(text, columns, table) && bindsCaller)
}

// A restrictive deny (USING (false)) is the strictest guard.
const CANONICAL_GUARDS = new Set([
  'false',
  '(select public.gridex_is_current_session_allowed() as gridex_is_current_session_allowed) and ((select public.gridex_user_is_platform_admin() as gridex_user_is_platform_admin) or (company_id in (select public.gridex_user_company_ids() as gridex_user_company_ids)))',
  'public.gridex_can_read_company(company_id)',
].map(normalizeExpression))

function isCompanyGuard(policy) {
  return !policy.permissive
    && READ_COMMANDS.has(policy.command)
    && typeof policy.using === 'string'
    && CANONICAL_GUARDS.has(normalizeExpression(policy.using))
}

/** Parse CREATE POLICY in pg_dump or migration form (any case, spacing and comments). */
function parsePolicy(statement) {
  const text = stripComments(statement).replace(/\s+/g, ' ').trim()
  const head = /^create policy ("(?:[^"]|"")+"|[^\s]+) on ((?:"(?:[^"]|"")+"|[^\s".]+)(?:\.(?:"(?:[^"]|"")+"|[^\s".]+))?)/i.exec(text)
  if (!head) throw new Error(`Unparsed policy statement: ${text.slice(0, 160)}`)
  const rest = text.slice(head[0].length)
  const usingAt = rest.search(/ using ?\(/i)
  const checkAt = rest.search(/ with check ?\(/i)
  const clauseEnd = [usingAt, checkAt].filter((at) => at >= 0).sort((a, b) => a - b)[0] ?? rest.length
  const clauses = rest.slice(0, clauseEnd)
  const using = usingAt >= 0 ? balanced(rest, rest.indexOf('(', usingAt)) : null
  if (usingAt >= 0 && using === null) throw new Error(`Unbalanced USING in policy ${head[1]}`)
  const roles = /\bto (.+?)\s*;?$/i.exec(clauses.trim())?.[1]
  return {
    name: unquote(head[1]),
    table: qualifiedName(head[2]),
    permissive: !/\bas restrictive\b/i.test(clauses),
    command: (/\bfor (all|select|insert|update|delete)\b/i.exec(clauses)?.[1] ?? 'ALL').toUpperCase(),
    roles: roles ? roles.split(',').map((role) => unquote(role).toLowerCase()) : ['public'],
    using: using === null ? null : using.trim(),
  }
}

/** Tables (schema.table) with their column names, and every policy, from a pg_dump schema. */
function parseSchema(sql) {
  const tables = new Map()
  const policies = []
  const lines = sql.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const table = /^CREATE (?:UNLOGGED )?TABLE (\S+) \($/.exec(lines[index])
    if (table) {
      const columns = new Set()
      for (index += 1; index < lines.length && !/^\)/.test(lines[index]); index += 1) {
        const column = /^\s+("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*) /.exec(lines[index])
        if (column && column[1] !== 'CONSTRAINT') columns.add(unquote(column[1]))
      }
      tables.set(qualifiedName(table[1]), columns)
      continue
    }
    if (lines[index].startsWith('CREATE POLICY ')) {
      let statement = lines[index]
      while (!statement.trimEnd().endsWith(';') && index + 1 < lines.length) {
        index += 1
        statement += `\n${lines[index]}`
      }
      policies.push(parsePolicy(statement))
    }
  }
  return { tables, policies }
}

/** Statement text from `start` to its terminating semicolon outside literals and parentheses. */
function statementAt(sql, start) {
  let depth = 0
  let quote = null
  for (let index = start; index < sql.length; index += 1) {
    const char = sql[index]
    if (quote) {
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"') quote = char
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    else if (char === ';' && depth <= 0) return sql.slice(start, index)
  }
  return sql.slice(start)
}

/** Offsets that lie inside single-quoted literals. */
function literalRanges(sql) {
  const ranges = []
  let quote = null
  let start = 0
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]
    if (quote) {
      if (char === quote) {
        if (quote === "'") ranges.push([start, index])
        quote = null
      }
      continue
    }
    if (char === "'" || char === '"') { quote = char; start = index }
  }
  return ranges
}

const IDENT = '(?:"(?:[^"]|"")+"|[^\\s".;(),]+)'
const TABLE = `${IDENT}(?:\\.${IDENT})?`

/** Literal policy and company-table statements of one migration, in order. */
function parseMigration(source) {
  const sql = stripComments(source)
  const literals = literalRanges(sql)
  const statements = []
  const pattern = /\b(?:create|alter|drop)\s+policy\b|\bcreate\s+(?:unlogged\s+)?table\b|\balter\s+table\b/gi
  for (let match = pattern.exec(sql); match; match = pattern.exec(sql)) {
    const policyKeyword = /policy$/i.test(match[0])
    if (literals.some(([from, to]) => match.index > from && match.index < to)) {
      if (policyKeyword) statements.push({ kind: 'dynamic', text: match[0] })
      continue
    }
    const text = statementAt(sql, match.index).replace(/\s+/g, ' ').trim()
    if (/%[ILs]/.test(text)) {
      if (policyKeyword) statements.push({ kind: 'dynamic', text: text.slice(0, 120) })
      continue
    }
    const lower = text.toLowerCase()
    if (lower.startsWith('create policy')) {
      try {
        statements.push({ kind: 'create', policy: parsePolicy(text) })
      } catch {
        statements.push({ kind: 'unparsed', text: text.slice(0, 120) })
      }
    } else if (lower.startsWith('drop policy')) {
      const drop = new RegExp(`^drop policy (?:if exists )?(${IDENT}) on (${TABLE})`, 'i').exec(text)
      statements.push(drop ? { kind: 'drop', name: unquote(drop[1]), table: qualifiedName(drop[2]) }
        : { kind: 'unparsed', text: text.slice(0, 120) })
    } else if (lower.startsWith('alter policy')) {
      const alter = new RegExp(`^alter policy (${IDENT}) on (${TABLE})(.*)$`, 'i').exec(text)
      if (!alter) {
        statements.push({ kind: 'unparsed', text: text.slice(0, 120) })
        continue
      }
      const rest = alter[3]
      if (/^ rename to /i.test(rest)) {
        const renamed = new RegExp(`^ rename to (${IDENT})$`, 'i').exec(rest)
        statements.push(renamed ? { kind: 'rename', name: unquote(alter[1]), table: qualifiedName(alter[2]), to: unquote(renamed[1]) }
          : { kind: 'unparsed', text: text.slice(0, 120) })
        continue
      }
      const usingAt = rest.search(/ using ?\(/i)
      const roles = /^ to (.+?)(?= using ?\(| with check ?\(|$)/i.exec(rest)?.[1]
      statements.push({ kind: 'alter', name: unquote(alter[1]), table: qualifiedName(alter[2]),
        using: usingAt >= 0 ? balanced(rest, rest.indexOf('(', usingAt)) : undefined,
        roles: roles ? roles.split(',').map((role) => unquote(role).toLowerCase()) : undefined })
    } else if (/^create (?:unlogged )?table/.test(lower)) {
      const table = new RegExp(`^create (?:unlogged )?table (?:if not exists )?(${TABLE}) ?\\(`, 'i').exec(text)
      if (!table) continue
      const body = balanced(text, table[0].length - 1) ?? ''
      const columns = new Set(splitTop(body, ',')
        .map((element) => /^\s*("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)/i.exec(element)?.[1])
        .filter((name) => name && !/^(constraint|primary|unique|foreign|check|exclude|like)$/i.test(name))
        .map(unquote))
      statements.push({ kind: 'table', table: qualifiedName(table[1]), columns })
    } else if (/^alter table/.test(lower)) {
      const add = new RegExp(`^alter table (?:if exists )?(?:only )?(${TABLE}) .*\\badd (?:column )?(?:if not exists )?("?company_id"?)\\b`, 'i').exec(text)
      if (add) statements.push({ kind: 'column', table: qualifiedName(add[1]), column: 'company_id' })
    }
  }
  return statements
}

/**
 * The captured schema with newer migrations' literal statements applied in
 * order. `issues` lists policy SQL that could not be applied literally.
 */
function applyMigrations(schema, migrations) {
  const tables = new Map([...schema.tables].map(([name, columns]) => [name, new Set(columns)]))
  const policies = new Map(schema.policies.map((policy) => [`${policy.table}|${policy.name}`, { ...policy }]))
  const issues = []
  for (const migration of migrations) {
    for (const statement of parseMigration(migration.sql)) {
      if (statement.kind === 'dynamic') {
        issues.push(`${migration.name}: policy SQL built at run time (${statement.text}); review it manually or capture the schema first`)
      } else if (statement.kind === 'unparsed') {
        issues.push(`${migration.name}: unparsed policy statement (${statement.text})`)
      } else if (statement.kind === 'table') tables.set(statement.table, statement.columns)
      else if (statement.kind === 'column') tables.set(statement.table, new Set([...(tables.get(statement.table) ?? []), statement.column]))
      else if (statement.kind === 'create') policies.set(`${statement.policy.table}|${statement.policy.name}`, statement.policy)
      else if (statement.kind === 'drop') policies.delete(`${statement.table}|${statement.name}`)
      else if (statement.kind === 'rename') {
        const current = policies.get(`${statement.table}|${statement.name}`)
        policies.delete(`${statement.table}|${statement.name}`)
        if (current) policies.set(`${statement.table}|${statement.to}`, { ...current, name: statement.to })
      } else if (statement.kind === 'alter') {
        const key = `${statement.table}|${statement.name}`
        const current = policies.get(key) ?? { name: statement.name, table: statement.table, permissive: true,
          command: 'ALL', roles: ['public'], using: null }
        policies.set(key, { ...current, ...(statement.using !== undefined ? { using: statement.using } : {}),
          ...(statement.roles ? { roles: statement.roles } : {}) })
      }
    }
  }
  return { tables, policies: [...policies.values()], issues }
}

function coversRole(policy, role) {
  return policy.roles.includes(role) || policy.roles.includes('public')
}

/** Permissive open reads for client roles on tables that carry company_id. */
function findOpenCompanyReads(schema) {
  const open = []
  for (const policy of schema.policies) {
    const clientRoles = policy.roles.filter((role) => CLIENT_ROLES.includes(role))
    if (!policy.permissive || !READ_COMMANDS.has(policy.command) || clientRoles.length === 0) continue
    const columns = schema.tables.get(policy.table)
    if (!columns?.has('company_id') || policy.using === null) continue
    if (!isOpenPredicate(policy.using, columns, policy.table)) continue
    const guards = schema.policies.filter((candidate) => candidate.table === policy.table && isCompanyGuard(candidate))
    const guarded = clientRoles.every((role) => (role === 'public'
      ? ['authenticated', 'anon'].every((client) => guards.some((guard) => coversRole(guard, client)))
      : guards.some((guard) => coversRole(guard, role))))
    open.push({ table: policy.table, policy: policy.name, command: policy.command, roles: clientRoles,
      predicate: normalizeExpression(policy.using), guarded })
  }
  return open.sort((a, b) => `${a.table}|${a.policy}`.localeCompare(`${b.table}|${b.policy}`))
}

const key = (entry) => `${entry.table}|${entry.policy}`

/** Compare the open reads with the ratchet. */
function evaluateRatchet(openReads, ratchet, ceiling = MAX_EXCEPTIONS_CEILING) {
  const failures = []
  const exceptions = Array.isArray(ratchet.exceptions) ? ratchet.exceptions : []
  const max = ratchet.maxExceptions
  if (!Number.isSafeInteger(max) || max < 0) {
    failures.push('maxExceptions must be a non-negative integer')
  } else {
    if (max !== ceiling) failures.push(`maxExceptions ${max} must equal MAX_EXCEPTIONS_CEILING ${ceiling} in scripts/check-company-rls-using-true.cjs`)
    if (exceptions.length > max) failures.push(`exception list grew to ${exceptions.length}, above maxExceptions ${max}`)
    if (exceptions.length < max) failures.push(`maxExceptions ${max} is above the ${exceptions.length} listed exceptions; lower it (--prune)`)
  }
  const listed = new Map()
  for (const entry of exceptions) {
    if (listed.has(key(entry))) failures.push(`duplicate exception ${entry.table} (${entry.policy})`)
    listed.set(key(entry), entry)
    if (!KNOWN_REASONS.has(entry.reason)) {
      failures.push(`exception ${entry.table} (${entry.policy}) has unknown reason "${entry.reason}"`)
    }
  }
  const openByKey = new Map(openReads.map((read) => [key(read), read]))
  for (const read of openReads) {
    const entry = listed.get(key(read))
    if (!entry) {
      failures.push(`new open company read: ${read.table} policy ${read.policy} (${read.command} TO ${read.roles.join(', ')} USING (${read.predicate}))`)
      continue
    }
    if (entry.reason === 'restrictive_company_guard' && !read.guarded) {
      failures.push(`${read.table} (${read.policy}) is listed as guarded, but no canonical restrictive company guard covers ${read.roles.join(', ')}`)
    }
  }
  const stale = exceptions.filter((entry) => !openByKey.has(key(entry)))
  for (const entry of stale) {
    failures.push(`stale exception ${entry.table} (${entry.policy}) is no longer an open read; remove it (--prune)`)
  }
  return { failures, stale }
}

function main() {
  const root = process.cwd()
  const ratchetPath = path.join(root, 'scripts', 'company-rls-using-true-ratchet.json')
  const scriptPath = path.join(root, 'scripts', 'check-company-rls-using-true.cjs')
  const migrationsDir = path.join(root, 'supabase', 'migrations')
  const captured = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'supabase-types-manifest.json'), 'utf8')).latest_migration
  if (typeof captured !== 'string' || !/^\d{14}_.+\.sql$/.test(captured)) {
    console.error('Company RLS ratchet: latest_migration of the schema capture is missing.')
    process.exit(1)
  }
  // The ceiling is read from the checked-out script, so --prune and the check agree.
  const scriptSource = readIfPresent(scriptPath)
  const ceilingSource = scriptSource === null ? null : CEILING_PATTERN.exec(scriptSource)?.[0]
  const ceiling = ceilingSource ? Number(ceilingSource.split('=')[1]) : MAX_EXCEPTIONS_CEILING
  const pending = fs.readdirSync(migrationsDir).filter((name) => /^\d{14}_.+\.sql$/.test(name) && name > captured).sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), 'utf8') }))
  const schema = applyMigrations(parseSchema(fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8')), pending)
  const ratchet = JSON.parse(fs.readFileSync(ratchetPath, 'utf8'))
  const openReads = findOpenCompanyReads(schema)
  const { failures, stale } = evaluateRatchet(openReads, ratchet, ceiling)
  failures.push(...schema.issues)

  if (process.argv.includes('--prune')) {
    const remove = new Set(stale.map(key))
    ratchet.exceptions = (ratchet.exceptions ?? []).filter((entry) => !remove.has(key(entry)))
    ratchet.maxExceptions = Math.min(ratchet.maxExceptions, ratchet.exceptions.length)
    fs.writeFileSync(ratchetPath, `${JSON.stringify(ratchet, null, 2)}\n`)
    if (ceilingSource && ratchet.maxExceptions < ceiling) {
      fs.writeFileSync(scriptPath, scriptSource.replace(CEILING_PATTERN, `const MAX_EXCEPTIONS_CEILING = ${ratchet.maxExceptions}`))
    } else if (!ceilingSource) {
      console.log(`Set MAX_EXCEPTIONS_CEILING to ${ratchet.maxExceptions} in scripts/check-company-rls-using-true.cjs.`)
    }
    console.log(`Company RLS ratchet: pruned ${stale.length} stale exception(s); maxExceptions and the ceiling are ${ratchet.maxExceptions}.`)
    return
  }

  if (failures.length > 0) {
    console.error(`Company RLS ratchet failed (${failures.length} issue(s)):`)
    for (const failure of failures) console.error(`- ${failure}`)
    console.error('')
    console.error('A permissive read that does not bind rows to the caller\'s companies must be replaced by a company-scoped policy.')
    console.error('The exception list in scripts/company-rls-using-true-ratchet.json may only shrink.')
    process.exit(1)
  }
  console.log(`Company RLS ratchet: ${openReads.length} listed open read(s) on company tables (${pending.length} migration(s) newer than the capture applied), none new.`)
}

module.exports = {
  MAX_EXCEPTIONS_CEILING, parseSchema, parsePolicy, parseMigration, applyMigrations, isOpenPredicate,
  findOpenCompanyReads, evaluateRatchet, stripComments,
}
if (require.main === module) main()
