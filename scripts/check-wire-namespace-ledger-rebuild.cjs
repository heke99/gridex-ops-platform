#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// S1-C (A-NAMNRYMD-TRIGGER): gridex_ediel_wire_namespace.reserve() trusts the
// legacy ledger only while it was built with the current definitions of the
// three key-deciding functions (keys_fingerprint_v1). A later migration that
// changes one of them must rebuild the ledger in the same file, after the
// change, with gridex_ediel_wire_namespace.inspect_legacy_v1(). Otherwise every
// new outbound reservation stops with ediel_wire_reference_legacy_ledger_stale.
//
// Checks every migration after 20261208530000. A file changes a key-deciding
// definition when, outside SQL comments, it
//   - CREATEs [OR REPLACE] or ALTERs one of the three functions (any ALTER,
//     including SET options, RENAME and SET SCHEMA), schema-qualified, quoted or
//     unqualified (an unqualified name may resolve through search_path);
//   - renames any function TO one of the three names, or moves any function
//     (SET SCHEMA) into one of the three schemas;
//   - rebuilds one of them from pg_get_functiondef, named as a regprocedure
//     literal (the pattern of 20261002233500 and 20261123204302);
//   - uses EXECUTE and names one of the functions, or builds a name by string
//     concatenation (conservative: dynamic SQL is not evaluated);
//   - mutates gridex_ediel_ack_guide.editions, which utilts_reference_constraints_v1
//     reads (the table also rejects UPDATE/DELETE/TRUNCATE by trigger).
// The rebuild call counts only outside comments and single-quoted literals and
// after the last change. A call that never runs (inside a function body that
// is not invoked, in a dollar-quoted literal, or rolled back) is not detected;
// such a migration still fails closed at runtime with
// ediel_wire_reference_legacy_ledger_stale, which is accepted.
const fs = require('node:fs')
const path = require('node:path')

const LEDGER_MIGRATION = '20261208530000'
const TARGETS = [
  { schema: 'gridex_ediel_wire_namespace', name: 'keys' },
  { schema: 'gridex_utilts_binding', name: 'wire_tokens_v1' },
  { schema: 'gridex_ediel_ack_guide', name: 'utilts_reference_constraints_v1' },
]

const ident = (value) => `(?:"${value}"|\\b${value}\\b)`
const qualified = (target) => `${ident(target.schema)}\\s*\\.\\s*${ident(target.name)}`
const anyName = `(?:${TARGETS.map((target) => ident(target.name)).join('|')})`
const anySchema = `(?:${TARGETS.map((target) => ident(target.schema)).join('|')})`

// Removes -- and /* */ comments outside single-quoted literals (E'' literals
// honour backslash escapes). Dollar-quoted bodies are code here, so comments
// inside function bodies are removed too. With blankStrings, the contents of
// single-quoted literals are replaced by spaces.
function stripComments(sql, { blankStrings = false } = {}) {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const two = sql.slice(i, i + 2)
    if (two === '--') {
      const end = sql.indexOf('\n', i)
      i = end === -1 ? sql.length : end
    } else if (two === '/*') {
      let depth = 1
      i += 2
      while (i < sql.length && depth > 0) {
        if (sql.slice(i, i + 2) === '/*') { depth += 1; i += 2 } else if (sql.slice(i, i + 2) === '*/') { depth -= 1; i += 2 } else i += 1
      }
      out += ' '
    } else if (sql[i] === "'") {
      const escapes = /[eE]/.test(sql[i - 1] ?? '') && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? '')
      let j = i + 1
      while (j < sql.length) {
        if (escapes && sql[j] === '\\') j += 2
        else if (sql[j] === "'" && sql[j + 1] === "'") j += 2
        else if (sql[j] === "'") break
        else j += 1
      }
      out += blankStrings ? `'${' '.repeat(Math.max(0, j - i - 1))}'` : sql.slice(i, j + 1)
      i = j + 1
    } else {
      out += sql[i]
      i += 1
    }
  }
  return out
}

function lastIndex(regex, text) {
  let last = -1
  for (const match of text.matchAll(regex)) last = match.index
  return last
}

function changeOffset(code) {
  const patterns = []
  const fn = '\\bFUNCTION\\s+'
  for (const target of TARGETS) {
    // CREATE [OR REPLACE] / ALTER FUNCTION on the function, qualified or not.
    patterns.push(new RegExp(`\\b(?:CREATE\\s+(?:OR\\s+REPLACE\\s+)?|ALTER\\s+)${fn}(?:${ident(target.schema)}\\s*\\.\\s*)?${ident(target.name)}\\s*\\(`, 'gi'))
    // Body replacement through pg_get_functiondef for the same function.
    if (/\bpg_get_functiondef\s*\(/i.test(code) && new RegExp(`'\\s*${qualified(target)}\\s*\\(`, 'i').test(code)) {
      patterns.push(/\bpg_get_functiondef\s*\(/gi)
    }
  }
  // Any function renamed to one of the names, or moved into one of the schemas.
  patterns.push(new RegExp(`\\bALTER\\s+${fn}[^;]*?\\bRENAME\\s+TO\\s+${anyName}`, 'gi'))
  patterns.push(new RegExp(`\\bALTER\\s+${fn}[^;]*?\\bSET\\s+SCHEMA\\s+${anySchema}`, 'gi'))
  // Dynamic SQL anywhere in a file that names one of the functions or schemas,
  // also when the name is split over concatenated literals ('a.'||'keys').
  const joined = code.replace(/'\s*\|\|\s*'/g, '')
  if (/\bEXECUTE\b/i.test(code) && new RegExp(`${anyName}|${anySchema}`, 'i').test(joined)) {
    patterns.push(/\bEXECUTE\b/gi)
  }
  // Data read by utilts_reference_constraints_v1().
  patterns.push(/\b(?:UPDATE|DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?|ALTER\s+TABLE|INSERT\s+INTO)\s+(?:ONLY\s+)?(?:"gridex_ediel_ack_guide"|\bgridex_ediel_ack_guide\b)\s*\.\s*(?:"editions"|\beditions\b)/gi)
  return Math.max(-1, ...patterns.map((pattern) => lastIndex(pattern, code)))
}

const REBUILD = new RegExp(`${ident('gridex_ediel_wire_namespace')}\\s*\\.\\s*${ident('inspect_legacy_v1')}\\s*\\(\\s*\\)`, 'gi')

/** @param {{name:string,sql:string}[]} files */
function findViolations(files) {
  const violations = []
  for (const file of files) {
    const version = /^(\d{14})_/.exec(file.name)?.[1]
    if (!version || version <= LEDGER_MIGRATION) continue
    const changed = changeOffset(stripComments(file.sql))
    if (changed < 0) continue
    const rebuilt = lastIndex(REBUILD, stripComments(file.sql, { blankStrings: true }))
    if (rebuilt < changed) {
      violations.push(`${file.name}: changes a key-deciding definition (keys, wire_tokens_v1, utilts_reference_constraints_v1 or its editions) `
        + 'without a later SELECT gridex_ediel_wire_namespace.inspect_legacy_v1(); in the same file')
    }
  }
  return violations
}

function main() {
  const directory = path.join(process.cwd(), 'supabase', 'migrations')
  const files = fs.readdirSync(directory).filter((name) => name.endsWith('.sql')).sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(directory, name), 'utf8') }))
  const violations = findViolations(files)
  if (violations.length > 0) {
    console.error(`Wire-namespace ledger rebuild check failed (${violations.length}):`)
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
  console.log(`Wire-namespace ledger rebuild check passed (${files.length} migrations; changes after ${LEDGER_MIGRATION} rebuild the ledger).`)
}

module.exports = { findViolations, stripComments }
if (require.main === module) main()
