function normalizeDump(dump) {
  return `${dump
    .split('\n')
    .filter((line) => !/^-- Dumped (from database version|by pg_dump version)/.test(line))
    .map((line) => line.replace(/^\\(restrict|unrestrict)\s+\S+$/, `\\$1 ${RESTRICT_TOKEN}`))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()}\n`
}
const RESTRICT_TOKEN = 'gridex_canonical_schema_snapshot'
const fs = require('fs')
const files = ['gridex_certificate_trust.local','public.ediel_certificates.local']
process.stdout.write(files.map(f=>normalizeDump(fs.readFileSync(f,'utf8'))).join('\n'))
