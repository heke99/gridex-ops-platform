#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// S1-C (A-NAMNRYMD-TRIGGER): gridex_ediel_wire_namespace.reserve() trusts the
// legacy ledger only while it was built with the current bodies of the three
// key-deciding functions (keys_fingerprint_v1). A later migration that
// redefines one of them must rebuild the ledger in the same file, after the
// redefinition, with gridex_ediel_wire_namespace.inspect_legacy_v1(). Otherwise
// every new outbound reservation stops with ediel_wire_reference_legacy_ledger_stale.
//
// Checks every migration after 20261208530000. A redefinition is
//   - CREATE [OR REPLACE] FUNCTION / ALTER FUNCTION on one of the three, also
//     with quoted identifiers, or unqualified when the file names the schema;
//   - or a file that rebuilds one of them from pg_get_functiondef (the
//     replace-the-body pattern of 20261002233500 and 20261123204302).
// SQL comments are ignored for both the redefinition and the rebuild call.
const fs = require('node:fs')
const path = require('node:path')

const LEDGER_MIGRATION = '20261208530000'
const TARGETS = [
  { schema: 'gridex_ediel_wire_namespace', name: 'keys' },
  { schema: 'gridex_utilts_binding', name: 'wire_tokens_v1' },
  { schema: 'gridex_ediel_ack_guide', name: 'utilts_reference_constraints_v1' },
]

const ident = (value) => `(?:"${value}"|${value})`
const qualified = (target) => `${ident(target.schema)}\\s*\\.\\s*${ident(target.name)}`

// Removes -- and /* */ comments outside single-quoted literals. Dollar-quoted
// bodies are code here, so comments inside function bodies are removed too.
function stripComments(sql) {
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
      let j = i + 1
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") j += 2
        else if (sql[j] === "'") break
        else j += 1
      }
      out += sql.slice(i, j + 1)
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

function redefinitionOffset(code) {
  let last = -1
  for (const target of TARGETS) {
    const head = '\\b(?:CREATE\\s+(?:OR\\s+REPLACE\\s+)?|ALTER\\s+)FUNCTION\\s+'
    const patterns = [new RegExp(`${head}${qualified(target)}\\s*\\(`, 'gi')]
    // Unqualified names only count when the file names the schema (search_path).
    if (new RegExp(`\\b${target.schema}\\b`, 'i').test(code)) {
      patterns.push(new RegExp(`${head}${ident(target.name)}\\s*\\(`, 'gi'))
    }
    // Body replacement through pg_get_functiondef for the same function, named
    // as a regprocedure literal ('schema.name(...)'::regprocedure or to_regprocedure).
    if (/\bpg_get_functiondef\s*\(/i.test(code) && new RegExp(`'\\s*${qualified(target)}\\s*\\(`, 'i').test(code)) {
      patterns.push(/\bpg_get_functiondef\s*\(/gi)
    }
    for (const pattern of patterns) last = Math.max(last, lastIndex(pattern, code))
  }
  return last
}

const REBUILD = new RegExp(`${ident('gridex_ediel_wire_namespace')}\\s*\\.\\s*${ident('inspect_legacy_v1')}\\s*\\(\\s*\\)`, 'gi')

/** @param {{name:string,sql:string}[]} files */
function findViolations(files) {
  const violations = []
  for (const file of files) {
    const version = /^(\d{14})_/.exec(file.name)?.[1]
    if (!version || version <= LEDGER_MIGRATION) continue
    const code = stripComments(file.sql)
    const redefined = redefinitionOffset(code)
    if (redefined < 0) continue
    const rebuilt = lastIndex(REBUILD, code)
    if (rebuilt < redefined) {
      violations.push(`${file.name}: redefines a key-deciding function (keys, wire_tokens_v1, utilts_reference_constraints_v1) `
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
  console.log(`Wire-namespace ledger rebuild check passed (${files.length} migrations; redefinitions after ${LEDGER_MIGRATION} rebuild the ledger).`)
}

module.exports = { findViolations, stripComments }
if (require.main === module) main()
