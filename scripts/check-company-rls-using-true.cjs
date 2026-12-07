/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Company-table open-read ratchet (C2-BRP-RLS).
 *
 * A permissive SELECT or ALL policy with USING (true) for authenticated, anon
 * or PUBLIC lets a client read every company's rows of a table that carries
 * company_id, unless a restrictive company guard narrows it. This check reads
 * the captured canonical schema (supabase/schema.sql) and fails when such a
 * policy is not listed in scripts/company-rls-using-true-ratchet.json.
 *
 * The list may only shrink:
 *  - an unlisted open read fails;
 *  - a listed entry that is no longer an open read fails until it is removed
 *    (node scripts/check-company-rls-using-true.cjs --prune removes stale
 *    entries and never adds one);
 *  - reason "restrictive_company_guard" is accepted only while a restrictive
 *    SELECT/ALL guard on company_id covers every client role of the policy;
 *  - reason "pending_schema_capture" is accepted only while the named
 *    migration drops exactly that policy, until the schema capture shows it.
 */
const fs = require('fs')
const path = require('path')

const CLIENT_ROLES = ['authenticated', 'anon', 'public']
const READ_COMMANDS = new Set(['ALL', 'SELECT'])
const MEMBERSHIP_HELPERS = /\b(?:gridex_user_company_ids|gridex_can_read_company|gridex_can_write_company)\s*\(/

function unquote(identifier) {
  return identifier.replace(/"((?:[^"]|"")+)"/g, (_, inner) => inner.replace(/""/g, '"'))
}

/** Text inside the parenthesis that opens at `open`, or null when unbalanced. */
function balanced(text, open) {
  if (text[open] !== '(') return null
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
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  return null
}

function parsePolicy(statement) {
  const head = /^CREATE POLICY ("(?:[^"]|"")+"|\S+) ON ("(?:[^"]|"")+"(?:\."(?:[^"]|"")+"|\.\S+)?|\S+)/.exec(statement)
  if (!head) throw new Error(`Unparsed policy statement: ${statement.slice(0, 160)}`)
  let rest = statement.slice(head[0].length)
  const usingAt = rest.search(/ USING \(/)
  const checkAt = rest.search(/ WITH CHECK \(/)
  const clauseEnd = [usingAt, checkAt].filter((at) => at >= 0).sort((a, b) => a - b)[0] ?? rest.length
  const clauses = rest.slice(0, clauseEnd)
  const using = usingAt >= 0 ? balanced(rest, usingAt + ' USING '.length) : null
  if (usingAt >= 0 && using === null) throw new Error(`Unbalanced USING in policy ${head[1]}`)
  const roles = /\bTO (.+?)\s*;?$/.exec(clauses.trim())?.[1]
  return {
    name: unquote(head[1]),
    table: unquote(head[2]),
    permissive: !/\bAS RESTRICTIVE\b/.test(clauses),
    command: /\bFOR (ALL|SELECT|INSERT|UPDATE|DELETE)\b/.exec(clauses)?.[1] ?? 'ALL',
    roles: roles ? roles.split(',').map((role) => unquote(role.trim()).toLowerCase()) : ['public'],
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
      tables.set(unquote(table[1]), columns)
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

function coversRole(policy, role) {
  return policy.roles.includes(role) || policy.roles.includes('public')
}

function isCompanyGuard(policy) {
  return !policy.permissive
    && READ_COMMANDS.has(policy.command)
    && typeof policy.using === 'string'
    && /\bcompany_id\b/.test(policy.using)
    && MEMBERSHIP_HELPERS.test(policy.using)
}

/** Permissive open reads for client roles on tables that carry company_id. */
function findOpenCompanyReads(schema) {
  const open = []
  for (const policy of schema.policies) {
    const clientRoles = policy.roles.filter((role) => CLIENT_ROLES.includes(role))
    if (!policy.permissive || !READ_COMMANDS.has(policy.command) || clientRoles.length === 0) continue
    if (policy.using !== 'true') continue
    if (!schema.tables.get(policy.table)?.has('company_id')) continue
    const guards = schema.policies.filter((candidate) => candidate.table === policy.table && isCompanyGuard(candidate))
    const guarded = clientRoles.every((role) => (role === 'public'
      ? ['authenticated', 'anon'].every((client) => guards.some((guard) => coversRole(guard, client)))
      : guards.some((guard) => coversRole(guard, role))))
    open.push({ table: policy.table, policy: policy.name, command: policy.command, roles: clientRoles, guarded })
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
  const reasons = ratchet.reasons ?? {}
  const exceptions = ratchet.exceptions ?? []
  const listed = new Map()
  for (const entry of exceptions) {
    if (listed.has(key(entry))) failures.push(`duplicate exception ${entry.table} (${entry.policy})`)
    listed.set(key(entry), entry)
    if (!(typeof reasons[entry.reason] === 'string' && reasons[entry.reason].trim())) {
      failures.push(`exception ${entry.table} (${entry.policy}) has no declared reason "${entry.reason}"`)
    }
  }
  const openByKey = new Map(openReads.map((read) => [key(read), read]))
  for (const read of openReads) {
    const entry = listed.get(key(read))
    if (!entry) {
      failures.push(`new open company read: ${read.table} policy ${read.policy} (${read.command} TO ${read.roles.join(', ')} USING (true))`)
      continue
    }
    if (entry.reason === 'restrictive_company_guard' && !read.guarded) {
      failures.push(`${read.table} (${read.policy}) is listed as guarded, but no restrictive company guard covers ${read.roles.join(', ')}`)
    }
    if (entry.reason === 'pending_schema_capture') {
      const text = entry.migration ? readMigration(entry.migration) : null
      const drop = normalizeSql(`DROP POLICY IF EXISTS ${read.policy} ON ${read.table};`)
      if (!text || !normalizeSql(text).includes(drop)) {
        failures.push(`${read.table} (${read.policy}) is pending capture, but migration ${entry.migration ?? '(none)'} does not drop it`)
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
  const schema = parseSchema(fs.readFileSync(path.join(root, 'supabase', 'schema.sql'), 'utf8'))
  const ratchet = JSON.parse(fs.readFileSync(ratchetPath, 'utf8'))
  const openReads = findOpenCompanyReads(schema)
  const readMigration = (name) => {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/i.test(name)) return null
    const file = path.join(root, 'supabase', 'migrations', name)
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  }
  const { failures, stale } = evaluateRatchet(openReads, ratchet, readMigration)

  if (process.argv.includes('--prune')) {
    if (stale.length === 0) {
      console.log('Company RLS ratchet: nothing to prune.')
      return
    }
    const remove = new Set(stale.map(key))
    ratchet.exceptions = ratchet.exceptions.filter((entry) => !remove.has(key(entry)))
    fs.writeFileSync(ratchetPath, `${JSON.stringify(ratchet, null, 2)}\n`)
    console.log(`Company RLS ratchet: pruned ${stale.length} stale exception(s): ${stale.map((entry) => entry.table).join(', ')}`)
    return
  }

  if (failures.length > 0) {
    console.error(`Company RLS ratchet failed (${failures.length} issue(s)):`)
    for (const failure of failures) console.error(`- ${failure}`)
    console.error('')
    console.error('A permissive USING (true) read on a table with company_id must be replaced by a company-scoped policy.')
    console.error('The exception list in scripts/company-rls-using-true-ratchet.json may only shrink.')
    process.exit(1)
  }
  console.log(`Company RLS ratchet: ${openReads.length} listed open read(s) on company tables, none new.`)
}

module.exports = { parseSchema, parsePolicy, findOpenCompanyReads, evaluateRatchet }
if (require.main === module) main()
