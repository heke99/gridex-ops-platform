/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Company-table open-read ratchet (C2-BRP-RLS).
 *
 * A permissive SELECT or ALL policy for authenticated, anon or PUBLIC whose
 * USING predicate does not depend on the row (USING (true), (1 = 1),
 * auth.uid() IS NOT NULL, ...) lets a client read every company's rows of a
 * table that carries company_id, unless a restrictive company guard narrows it.
 *
 * The checked state is the captured canonical schema (supabase/schema.sql)
 * with every migration newer than the capture (newer than latest_migration in
 * scripts/supabase-types-manifest.json) applied on top: their literal
 * CREATE/ALTER/DROP POLICY, CREATE TABLE and ADD COLUMN company_id statements.
 * Dynamic SQL is not interpreted; the schema capture required before merge
 * shows its effect.
 *
 * Every open read must be listed in scripts/company-rls-using-true-ratchet.json,
 * and the list may only shrink:
 *  - an unlisted open read fails;
 *  - a listed entry that is no longer an open read fails until it is removed
 *    (--prune removes stale entries, lowers maxExceptions and never adds);
 *  - the list may not exceed maxExceptions, maxExceptions may not exceed the
 *    entries or MAX_EXCEPTIONS_CEILING below;
 *  - only the two reasons below are accepted, whatever the JSON declares:
 *    "restrictive_company_guard" while a restrictive SELECT/ALL guard with the
 *    exact canonical company predicate covers every client role of the policy;
 *    "pending_schema_capture" while the named migration drops exactly that
 *    policy and does not create it again afterwards.
 */
const fs = require('fs')
const path = require('path')

const MAX_EXCEPTIONS_CEILING = 72
const CLIENT_ROLES = ['authenticated', 'anon', 'public']
const READ_COMMANDS = new Set(['ALL', 'SELECT'])
const KNOWN_REASONS = new Set(['restrictive_company_guard', 'pending_schema_capture'])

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
  let text = expression.replace(/\s+/g, ' ').trim().toLowerCase().replace(/\( /g, '(').replace(/ \)/g, ')')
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

/** Split at a top-level separator, outside parentheses and literals. */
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
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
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

function referencesRow(atom, columns, table) {
  const text = atom.replace(/'(?:[^']|'')*'/g, "''")
  const short = table.split('.').pop().toLowerCase()
  return [...columns].some((column) => {
    const name = column.toLowerCase().replace(/[$]/g, '\\$')
    return new RegExp(`(?<![\\w.$])(?:(?:[a-z_][a-z0-9_]*\\.)?${short.replace(/[$]/g, '\\$')}\\.)?${name}(?![\\w$(])`).test(text)
  })
}

/** The caller's identity or session enters the predicate (auth.*, settings, helper functions). */
function dependsOnCaller(atom) {
  return /\bauth\.[a-z_]+\(|\bcurrent_setting\(|\bcurrent_user\b|\bsession_user\b|\bpublic\.[a-z_0-9]+\(/.test(atom)
}

/**
 * True when the predicate admits rows of every company to every caller it
 * admits at all: a disjunction with one open branch, or a conjunction of open
 * terms. A term is restrictive only when it is one exact platform-admin,
 * service-role, superadmin or named-permission gate, or when it reads a column
 * of the row and also depends on the caller, or admits only company-less
 * rows (company_id IS NULL). USING (true), (1 = 1), auth.uid() IS NOT NULL and
 * company_id IS NOT NULL are open.
 */
function isOpenPredicate(expression, columns, table) {
  const text = normalizeExpression(expression)
  const disjuncts = splitTop(text, ' or ')
  if (disjuncts.length > 1) return disjuncts.some((term) => isOpenPredicate(term, columns, table))
  const conjuncts = splitTop(text, ' and ')
  if (conjuncts.length > 1) return conjuncts.every((term) => isOpenPredicate(term, columns, table))
  if (text === 'false' || text === 'null') return false
  // Company-less (platform shared) rows are no other company's rows.
  if (/^(?:[a-z_][a-z0-9_]*\.){0,2}company_id is null$/.test(text)) return false
  if (PRIVILEGE_GATES.some((gate) => gate.test(text))) return false
  return !(referencesRow(text, columns, table) && dependsOnCaller(text))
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

/** Parse CREATE POLICY in pg_dump or migration form (any case and spacing). */
function parsePolicy(statement) {
  const text = statement.replace(/\s+/g, ' ').trim()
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

const IDENT = '(?:"(?:[^"]|"")+"|[^\\s".;(),]+)'
const TABLE = `${IDENT}(?:\\.${IDENT})?`

/** Literal policy and company-table statements of one migration, in order. */
function parseMigration(sql) {
  const statements = []
  const pattern = /\b(?:create|alter|drop)\s+policy\b|\bcreate\s+(?:unlogged\s+)?table\b|\balter\s+table\b/gi
  for (let match = pattern.exec(sql); match; match = pattern.exec(sql)) {
    const text = statementAt(sql, match.index).replace(/\s+/g, ' ').trim()
    // format('... %I ...') templates and other dynamic SQL are not interpreted.
    if (/%[ILs]/.test(text)) continue
    const lower = text.toLowerCase()
    if (lower.startsWith('create policy')) {
      statements.push({ kind: 'create', policy: parsePolicy(text) })
    } else if (lower.startsWith('drop policy')) {
      const drop = new RegExp(`^drop policy (?:if exists )?(${IDENT}) on (${TABLE})`, 'i').exec(text)
      if (drop) statements.push({ kind: 'drop', name: unquote(drop[1]), table: qualifiedName(drop[2]) })
    } else if (lower.startsWith('alter policy')) {
      const alter = new RegExp(`^alter policy (${IDENT}) on (${TABLE})(.*)$`, 'i').exec(text)
      if (!alter || /^ rename /i.test(alter[3])) continue
      const rest = alter[3]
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

/** The captured schema with newer migrations' literal statements applied in order. */
function applyMigrations(schema, migrations) {
  const tables = new Map([...schema.tables].map(([name, columns]) => [name, new Set(columns)]))
  const policies = new Map(schema.policies.map((policy) => [`${policy.table}|${policy.name}`, { ...policy }]))
  for (const migration of migrations) {
    for (const statement of parseMigration(migration.sql)) {
      if (statement.kind === 'table') tables.set(statement.table, statement.columns)
      else if (statement.kind === 'column') tables.set(statement.table, new Set([...(tables.get(statement.table) ?? []), statement.column]))
      else if (statement.kind === 'create') policies.set(`${statement.policy.table}|${statement.policy.name}`, statement.policy)
      else if (statement.kind === 'drop') policies.delete(`${statement.table}|${statement.name}`)
      else if (statement.kind === 'alter') {
        const key = `${statement.table}|${statement.name}`
        const current = policies.get(key) ?? { name: statement.name, table: statement.table, permissive: true,
          command: 'ALL', roles: ['public'], using: null }
        policies.set(key, { ...current, ...(statement.using !== undefined ? { using: statement.using } : {}),
          ...(statement.roles ? { roles: statement.roles } : {}) })
      }
    }
  }
  return { tables, policies: [...policies.values()] }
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
const normalizeSql = (text) => text.replace(/\s+/g, ' ').toLowerCase()

/**
 * Compare the open reads with the ratchet. `readMigration(name)` returns a
 * migration's text or null when it does not exist.
 */
function evaluateRatchet(openReads, ratchet, readMigration) {
  const failures = []
  const exceptions = Array.isArray(ratchet.exceptions) ? ratchet.exceptions : []
  const max = ratchet.maxExceptions
  if (!Number.isSafeInteger(max) || max < 0) {
    failures.push('maxExceptions must be a non-negative integer')
  } else {
    if (max > MAX_EXCEPTIONS_CEILING) failures.push(`maxExceptions ${max} exceeds the locked ceiling ${MAX_EXCEPTIONS_CEILING}; the list may only shrink`)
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
    if (entry.reason === 'pending_schema_capture') {
      const text = entry.migration ? readMigration(entry.migration) : null
      const sql = text ? normalizeSql(text) : ''
      const drop = sql.indexOf(normalizeSql(`DROP POLICY IF EXISTS ${read.policy} ON ${read.table};`))
      const recreate = drop >= 0 && sql.indexOf(normalizeSql(`CREATE POLICY ${read.policy} ON ${read.table}`), drop) >= 0
      if (drop < 0 || recreate) {
        failures.push(`${read.table} (${read.policy}) is pending capture, but migration ${entry.migration ?? '(none)'} does not drop it for good`)
      }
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
  const migrationsDir = path.join(root, 'supabase', 'migrations')
  const captured = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'supabase-types-manifest.json'), 'utf8')).latest_migration
  if (typeof captured !== 'string' || !/^\d{14}_.+\.sql$/.test(captured)) {
    console.error('Company RLS ratchet: latest_migration of the schema capture is missing.')
    process.exit(1)
  }
  const pending = fs.readdirSync(migrationsDir).filter((name) => /^\d{14}_.+\.sql$/.test(name) && name > captured).sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), 'utf8') }))
  const schema = applyMigrations(parseSchema(fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8')), pending)
  const ratchet = JSON.parse(fs.readFileSync(ratchetPath, 'utf8'))
  const openReads = findOpenCompanyReads(schema)
  const readMigration = (name) => {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/i.test(name)) return null
    const file = path.join(migrationsDir, name)
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  }
  const { failures, stale } = evaluateRatchet(openReads, ratchet, readMigration)

  if (process.argv.includes('--prune')) {
    const remove = new Set(stale.map(key))
    ratchet.exceptions = (ratchet.exceptions ?? []).filter((entry) => !remove.has(key(entry)))
    ratchet.maxExceptions = Math.min(ratchet.maxExceptions, ratchet.exceptions.length)
    fs.writeFileSync(ratchetPath, `${JSON.stringify(ratchet, null, 2)}\n`)
    console.log(`Company RLS ratchet: pruned ${stale.length} stale exception(s); maxExceptions ${ratchet.maxExceptions}.`)
    return
  }

  if (failures.length > 0) {
    console.error(`Company RLS ratchet failed (${failures.length} issue(s)):`)
    for (const failure of failures) console.error(`- ${failure}`)
    console.error('')
    console.error('A permissive read that does not depend on the row must be replaced by a company-scoped policy.')
    console.error('The exception list in scripts/company-rls-using-true-ratchet.json may only shrink.')
    process.exit(1)
  }
  console.log(`Company RLS ratchet: ${openReads.length} listed open read(s) on company tables (${pending.length} migration(s) newer than the capture applied), none new.`)
}

module.exports = {
  MAX_EXCEPTIONS_CEILING, parseSchema, parsePolicy, parseMigration, applyMigrations, isOpenPredicate,
  findOpenCompanyReads, evaluateRatchet,
}
if (require.main === module) main()
