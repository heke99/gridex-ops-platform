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
//   - renames any function TO one of the three names, or moves a function with
//     one of the three names from any schema (SET SCHEMA) into one of the three
//     schemas (other functions moved there cannot become one of the three);
//   - rebuilds one of them from pg_get_functiondef, named as a regprocedure
//     literal (the pattern of 20261002233500 and 20261123204302);
//   - uses EXECUTE and names one of the functions (wire_tokens_v1 and
//     utilts_reference_constraints_v1 anywhere; keys only as keys(, "keys",
//     .keys or 'keys'), also when the name is split over concatenated
//     literals. Dynamic SQL is not evaluated; a schema name alone does not count;
//   - can change the pinned gridex_ediel_ack_guide.editions row that
//     utilts_reference_constraints_v1 reads: UPDATE, DELETE, TRUNCATE,
//     INSERT ... ON CONFLICT DO UPDATE, or ALTER TABLE ... ALTER/DROP COLUMN,
//     DROP CONSTRAINT, RENAME (the table also rejects UPDATE/DELETE/TRUNCATE
//     by trigger; RLS, grants and plain INSERT do not change the row).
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
// The two distinctive names anywhere; the generic "keys" only where it looks
// like a function name: keys(, "keys", .keys, or the literal 'keys'.
const DYNAMIC_NAME = /\bwire_tokens_v1\b|\butilts_reference_constraints_v1\b|\bkeys\s*\(|"keys"|\.\s*keys\b|'keys'/i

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

function changeOffset(code, blanked) {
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
  // Any function renamed to one of the names, or a function with one of the
  // names (from any schema) moved into one of the schemas.
  patterns.push(new RegExp(`\\bALTER\\s+${fn}[^;]*?\\bRENAME\\s+TO\\s+${anyName}`, 'gi'))
  patterns.push(new RegExp(`\\bALTER\\s+${fn}(?:(?:"[^"]+"|\\w+)\\s*\\.\\s*)?${anyName}\\s*\\([^;]*?\\bSET\\s+SCHEMA\\s+${anySchema}`, 'gi'))
  // Dynamic SQL anywhere in a file that names one of the functions, also when
  // the name is split over concatenated literals ('a.'||'ke'||'ys('). A schema
  // name alone does not count (SET SCHEMA into one has its own rule above).
  // Only dynamic-SQL EXECUTE counts: not inside a literal ('EXECUTE' privilege
  // names), not GRANT/REVOKE EXECUTE ON, not a trigger's EXECUTE FUNCTION.
  const joined = code.replace(/'\s*\|\|\s*'/g, '')
  const dynamic = /\bEXECUTE\b(?!\s+(?:ON|FUNCTION|PROCEDURE)\b)/gi
  if (lastIndex(dynamic, blanked) >= 0 && DYNAMIC_NAME.test(joined)) patterns.push({ regex: dynamic, text: blanked })
  // The pinned editions row read by utilts_reference_constraints_v1(): writes
  // that can change or remove it, or the table guards that keep it immutable.
  // A plain INSERT cannot (source_version is the primary key and the pinned
  // edition already exists); INSERT ... ON CONFLICT DO UPDATE can.
  const editions = '(?:ONLY\\s+)?(?:"gridex_ediel_ack_guide"|\\bgridex_ediel_ack_guide\\b)\\s*\\.\\s*(?:"editions"|\\beditions\\b)'
  patterns.push(new RegExp(`\\b(?:UPDATE|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+${editions}`, 'gi'))
  patterns.push(new RegExp(`\\bALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${editions}[^;]*?\\b(?:ALTER\\s+COLUMN|DROP\\s+COLUMN|DROP\\s+CONSTRAINT|RENAME)\\b`, 'gi'))
  patterns.push(new RegExp(`\\bINSERT\\s+INTO\\s+${editions}[^;]*?\\bON\\s+CONFLICT\\b[^;]*?\\bDO\\s+UPDATE\\b`, 'gi'))
  return Math.max(-1, ...patterns.map((pattern) => pattern instanceof RegExp ? lastIndex(pattern, code) : lastIndex(pattern.regex, pattern.text)))
}

const REBUILD = new RegExp(`${ident('gridex_ediel_wire_namespace')}\\s*\\.\\s*${ident('inspect_legacy_v1')}\\s*\\(\\s*\\)`, 'gi')

/** @param {{name:string,sql:string}[]} files */
function findViolations(files) {
  const violations = []
  for (const file of files) {
    const version = /^(\d{14})_/.exec(file.name)?.[1]
    if (!version || version <= LEDGER_MIGRATION) continue
    // Same length: literals are blanked in place, so offsets are comparable.
    const blanked = stripComments(file.sql, { blankStrings: true })
    const changed = changeOffset(stripComments(file.sql), blanked)
    if (changed < 0) continue
    const rebuilt = lastIndex(REBUILD, blanked)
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
