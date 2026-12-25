// Run only against a disposable local schema-test cluster. Uses a new
// database per run and two distinct transactions, never a hosted service.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const host = process.env.R4456_NATIVE_SOCKET ?? ''
const port = Number(process.env.R4456_NATIVE_PORT)
assert.ok(
  /^\/tmp\/[a-zA-Z0-9_-]+$/.test(host) &&
    realpathSync(host) === host &&
    lstatSync(host).uid === process.getuid() &&
    (lstatSync(host).mode & 0o077) === 0,
)
assert.ok(
  Number.isInteger(port) && port >= 1024 && port < 65536 && lstatSync(join(host, '.s.PGSQL.' + port)).isSocket(),
)
const { Client } = createRequire(import.meta.url)('pg')
const name = 'issuer_probe_' + randomUUID().replaceAll('-', '')
async function connect(database) {
  const c = new Client({ host, port, user: 'agent', database, password: 'local-test-only', ssl: false })
  await c.connect()
  await c.query("set role postgres;set statement_timeout='30s';set search_path=public,extensions")
  return c
}
const sql = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const admin = await connect('postgres')
let created = false,
  first,
  other
try {
  await admin.query('create database ' + name + ' template c1_stable13')
  created = true
  first = await connect(name)
  other = await connect(name)
  await first.query(sql('supabase/migrations/20270120638001_utilts_received_sender_history.sql'))
  const rules = sql('supabase/migrations/20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql')
  await first.query(rules.match(/DO \$register_swedish_utilts25a5\$[\s\S]*?END \$register_swedish_utilts25a5\$;/)[0])
  await first.query(sql('supabase/migrations/20261022100000_ediel_swedish_utilts25a5_inbound_state_capability.sql'))
  await first.query(sql('__tests__/helpers/utiltsReceivedIssuer.sql'))
  for (const rollback of [false, true]) {
    const n = rollback ? 300 : 200
    const receive = (db, id, tenant) =>
      db
        .query('select probe_issuer_receive($1,$2,$3,$4) as facts', [id, tenant, 'DOC' + n, 'TX' + n])
        .then((r) => r.rows[0].facts)
    await first.query('begin')
    const own = await receive(first, n, 1)
    assert.equal(own.status, 'qualified')
    assert.equal(own.messageReferenceCollision, false)
    assert.deepEqual(own.transactionReferenceCollisions, [])
    const second = receive(other, n + 1, 2).then(
      (facts) => ({ facts }),
      (error) => ({ error }),
    )
    let blocked = false
    for (let i = 0; i < 100 && !blocked; i++) {
      blocked = (await first.query('select pg_backend_pid()=any(pg_blocking_pids($1)) as blocked', [other.processID]))
        .rows[0].blocked
      if (!blocked) await delay(20)
    }
    await first.query(rollback ? 'rollback' : 'commit')
    const result = await second
    if (result.error) throw result.error
    assert.ok(blocked, 'Expected concurrent insert to wait on the first observation')
    assert.equal(result.facts.status, 'qualified')
    assert.equal(result.facts.messageReferenceCollision, !rollback)
    assert.deepEqual(
      result.facts.transactionReferenceCollisions,
      rollback ? [] : [{ transactionIndex: 0, transactionId: 'TX' + n }],
    )
  }
  console.log('Passed both commit and rollback races for UTILTS 203 and 505')
} finally {
  await first?.end()
  await other?.end()
  try {
    if (created) await admin.query('drop database ' + name)
  } finally {
    await admin.end()
  }
}
