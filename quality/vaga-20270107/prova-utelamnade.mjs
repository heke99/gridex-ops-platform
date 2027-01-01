// Kör med Node 22 från projektroten på Claudes version efter att patchen lagts på en kopia.
// Provet använder bara den lilla urvalsfunktionen och syntetiska svar.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const source = readFileSync(process.argv[2] ?? 'lib/ediel/security/expisoftCertificateDirectory.ts', 'utf8')
const block = source.match(/^function withoutExpired\(found: Buffer\[\]\): Buffer\[\] \{[\s\S]*?^\}/m)
assert.ok(block)
const logs = []
const filter = runInNewContext(ts.transpile(block[0], { target: ts.ScriptTarget.ES2022 }) + '\nwithoutExpired', {
  console: { info: (...args) => logs.push(JSON.parse(JSON.stringify(args))) },
  X509Certificate: class { constructor(value) { if (value === 'bad') throw Error('unreadable'); this.status = value } },
  certStatus: cert => cert.status,
}, { timeout: 1000 })
for (const items of [[], ['valid'], ['bad'], ['expired', 'expired']]) assert.deepEqual(filter(items), items)
assert.deepEqual(logs, [])
assert.deepEqual(filter(['expired', 'valid', 'expired', 'bad']), ['valid', 'bad'])
assert.deepEqual(logs, [['[ediel-directory] Utgångna certifikat utelämnades', { omittedExpired: 2 }]])
