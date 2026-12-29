// Two real PostgreSQL transactions. Never use a configured project or its
// credentials. The normal native suite and GRIDEX_POA_NATIVE_TEST=1 both use a
// new private cluster with no TCP listener and only the synthetic POA fixture.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { poaEndedStateFixture } from './helpers/poa-ended-state-fixture'

const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: 'C', TZ: 'UTC' }
let directory: string
let started = false
let bin = ''
const program = (name: string) => join(bin, name)
const args = () => [
  '-XAtq', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
  '-h', directory, '-U', 'poa_test', '-d', 'postgres',
]
const sql = (input: string) =>
  execFileSync(program('psql'), args(), { input, env, encoding: 'utf8', timeout: 10000 }).trim()

beforeAll(() => {
  if (process.env.GRIDEX_POA_NATIVE_TEST !== '1' && !process.env.GRIDEX_NATIVE_STATUS) {
    throw new Error('explicit_local_poa_test_required')
  }
  if (spawnSync('initdb', ['--version'], { env }).status !== 0) {
    bin = execFileSync('pg_config', ['--bindir'], { env, encoding: 'utf8' }).trim()
    if (!existsSync(program('initdb'))) throw new Error('local_postgresql_required')
  }
  directory = mkdtempSync('/tmp/gridex-poa-')
  const data = join(directory, 'db')
  execFileSync(program('initdb'), [
    '-D', data, '-U', 'poa_test', '--encoding=UTF8', '--no-sync', '--auth-local=trust', '--auth-host=reject',
  ], { env })
  execFileSync(program('pg_ctl'), [
    '-D', data, '-l', join(directory, 'postgres.log'), '-o', `-k ${directory} -c listen_addresses=''`, '-w', 'start',
  ], { env })
  started = true
  sql(poaEndedStateFixture())
}, 30000)

afterAll(() => {
  if (started) execFileSync(program('pg_ctl'), ['-D', join(directory, 'db'), '-m', 'fast', '-w', 'stop'], { env })
  if (directory) rmSync(directory, { recursive: true, force: true })
}, 30000)

function transaction() {
  const child = spawn(program('psql'), args(), { env, stdio: ['pipe', 'pipe', 'pipe'] })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let errors = ''
  child.stderr.on('data', chunk => { errors += String(chunk) })
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  child.stdin.write(`SET ROLE service_role; BEGIN ISOLATION LEVEL READ COMMITTED;
    SET LOCAL idle_in_transaction_session_timeout='15s'; SET LOCAL statement_timeout='10s';\n`)
  return {
    async read(command: string) {
      child.stdin.write(command + ';\n')
      const line = await lines.next()
      if (line.done) throw new Error('psql failed ' + errors)
      return line.value
    },
    finish(command: string) {
      if (!child.stdin.writableEnded) child.stdin.end(command + ';\n')
    },
    closed,
    errors: () => errors,
  }
}

// Observe the lock dependency before allowing the first writer to commit.
async function waitForLock(writer: string, blocker: string) {
  expect(writer).toMatch(/^\d+$/)
  expect(blocker).toMatch(/^\d+$/)
  expect(writer).not.toBe(blocker)
  await vi.waitFor(() => {
    expect(sql(`SELECT ${blocker}=ANY(pg_blocking_pids(${writer}));`)).toBe('t')
  }, { timeout: 5000, interval: 25 })
}

it.each(['COMMIT', 'ROLLBACK'])(
  'waits for the pending revocation before inserting a different reference (%s)',
  async (decision) => {
    const company = decision === 'COMMIT' ? 100 : 200
    sql(`SET ROLE service_role;
      INSERT INTO powers_of_attorney(id,company_id,customer_id,contract_id,scope,reference,status,evidence_payload)
      VALUES(${company},${company},5,9,'supplier_switch','original','signed',
        '{"legal_bundle_version_document_id":"00000000-0000-4000-8000-0000000000a1","scopes":["supplier_switch"]}');`)
    const insert = (day: number) => `INSERT INTO powers_of_attorney(id,company_id,customer_id,contract_id,scope,
        reference,status,accepted_source,accepted_at,fullmakt_snapshot)
      VALUES(${company+1},${company},5,9,'supplier_switch','different','signed','customer_portal',
        '2001-12-${day}T08:00:00Z',
        '{"legal_bundle_version_document_id":"00000000-0000-4000-8000-0000000000a1","scopes":["supplier_switch"]}');`
    const state = () => sql(`SELECT reference,status FROM powers_of_attorney WHERE company_id=${company} ORDER BY id;`)
    const portal = transaction()
    const revoke = transaction()
    try {
      const [writer, status] = (await portal.read(
        `SELECT pg_backend_pid(),status FROM powers_of_attorney WHERE company_id=${company} AND id=${company}`,
      )).split('|')
      expect(status).toBe('signed')
      const blocker = await revoke.read(`UPDATE powers_of_attorney SET status='revoked',revoked_at='2001-12-19T08:00:00Z'
        WHERE company_id=${company} AND id=${company} RETURNING pg_backend_pid()`)
      portal.finish(insert(18) + ' COMMIT')
      await waitForLock(writer, blocker)
      revoke.finish(decision)
      expect(await revoke.closed).toBe(0)
      if (decision === 'COMMIT') {
        expect(await portal.closed).toBe(3)
        expect(portal.errors()).toContain('55000: power_of_attorney_reference_conflict')
        expect(state()).toBe('original|revoked')
        sql('SET ROLE service_role; ' + insert(20))
        expect(state()).toBe('original|revoked\ndifferent|signed')
      } else {
        expect(await portal.closed).toBe(0)
        expect(state()).toBe('original|signed\ndifferent|signed')
      }
    } finally {
      revoke.finish('ROLLBACK')
      portal.finish('ROLLBACK')
      await Promise.all([revoke.closed, portal.closed])
    }
  },
  30000,
)

function signedMandate(id: number, draft = false) {
  sql(`SET ROLE service_role;
    INSERT INTO powers_of_attorney(id,company_id,customer_id,scope,reference,status)
      VALUES(${id},${id},5,'supplier_switch','original','signed');
    INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id)
      VALUES(${id},${id},5,${id});
    ${draft ? `INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,metadata)
      VALUES(${id},${id},5,${id},'draft','{"power_of_attorney_id":"${id}"}');` : ''}`)
}

const grant = (company: number, id = company) =>
  `INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,metadata)
     VALUES(${id},${company},5,${id},'active','{"powerOfAttorneyId":"${id}"}')`
const revokeMandate = (id: number) =>
  `UPDATE powers_of_attorney SET status='revoked',revoked_at='2001-12-19T08:00:00Z' WHERE company_id=${id} AND id=${id}`
const grants = (company: number) =>
  sql(`SELECT id,status,revoked_at IS NOT NULL FROM authorization_scopes WHERE company_id=${company} ORDER BY id;`)

it.each([
  ['insert', 'COMMIT', 300], ['insert', 'ROLLBACK', 400],
  ['activate', 'COMMIT', 500], ['activate', 'ROLLBACK', 600],
] as const)('checks a cached signed mandate again at scope %s after %s', async (kind, decision, id) => {
  signedMandate(id, kind === 'activate')
  const portal = transaction()
  const revoke = transaction()
  try {
    const [writer, status] = (await portal.read(
      `SELECT pg_backend_pid(),status FROM powers_of_attorney WHERE company_id=${id} AND id=${id}`,
    )).split('|')
    expect(status).toBe('signed')
    const blocker = await revoke.read(revokeMandate(id) + ' RETURNING pg_backend_pid()')
    const action = kind === 'insert' ? grant(id) :
      `UPDATE authorization_scopes SET status='active',metadata=metadata||'{"powerOfAttorneyId":"${id}"}' WHERE id=${id}`
    portal.finish(action + '; COMMIT')
    await waitForLock(writer, blocker)
    revoke.finish(decision)
    expect(await revoke.closed).toBe(0)
    if (decision === 'ROLLBACK') {
      expect(await portal.closed).toBe(0)
      expect(grants(id)).toBe(`${id}|active|f`)
      return
    }
    expect(await portal.closed).toBe(3)
    expect(portal.errors()).toContain('55000: power_of_attorney_reference_conflict')
    const prior = kind === 'insert' ? '' : `${id}|revoked|t`
    expect(grants(id)).toBe(prior)
    // Only a genuinely new decision can have a new active grant.
    sql(`SET ROLE service_role;
      INSERT INTO powers_of_attorney(id,company_id,customer_id,scope,reference,status,accepted_source,accepted_at)
        VALUES(${id+1},${id},5,'supplier_switch','different','signed','customer_portal','2001-12-20T08:00:00Z');
      INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id)
        VALUES(${id+1},${id},5,${id+1});
      ${grant(id, id+1)};`)
    expect(grants(id)).toBe([prior, `${id+1}|active|f`].filter(Boolean).join('\n'))
  } finally {
    portal.finish('ROLLBACK')
    revoke.finish('ROLLBACK')
    await Promise.all([portal.closed, revoke.closed])
  }
}, 30000)

it('a revocation waiting for an earlier grant also revokes the just-committed scope', async () => {
  const id = 700
  signedMandate(id)
  const portal = transaction()
  const revoke = transaction()
  try {
    const blocker = await portal.read(grant(id) + ' RETURNING pg_backend_pid()')
    const writer = await revoke.read('SELECT pg_backend_pid()')
    revoke.finish(revokeMandate(id) + '; COMMIT')
    await waitForLock(writer, blocker)
    portal.finish('COMMIT')
    expect(await portal.closed).toBe(0)
    expect(await revoke.closed).toBe(0)
    expect(grants(id)).toBe('700|revoked|t')
  } finally {
    portal.finish('ROLLBACK')
    revoke.finish('ROLLBACK')
    await Promise.all([portal.closed, revoke.closed])
  }
}, 30000)

it('a locked mandate cannot be used to activate a draft ahead of revocation', async () => {
  const id = 800
  signedMandate(id, true)
  const portal = transaction()
  const revoke = transaction()
  try {
    expect(await portal.read('SELECT status FROM powers_of_attorney WHERE company_id=800 AND id=800')).toBe('signed')
    expect(await revoke.read('SELECT id FROM powers_of_attorney WHERE company_id=800 AND id=800 FOR UPDATE')).toBe('800')
    portal.finish("UPDATE authorization_scopes SET status='active' WHERE id=800; COMMIT")
    expect(await portal.closed).toBe(3)
    expect(portal.errors()).toContain('55000: power_of_attorney_reference_conflict')
    revoke.finish(revokeMandate(id) + '; COMMIT')
    expect(await revoke.closed).toBe(0)
    expect(grants(id)).toBe('800|revoked|t')
  } finally {
    portal.finish('ROLLBACK')
    revoke.finish('ROLLBACK')
    await Promise.all([portal.closed, revoke.closed])
  }
}, 30000)

it.each(['COMMIT', 'ROLLBACK'] as const)(
  'serializes repeated workflow inserts on the same document after %s',
  async decision => {
    const id = decision === 'COMMIT' ? 900 : 1000
    signedMandate(id)
    const insert = (key: number) => `INSERT INTO authorization_scopes
      (id,company_id,customer_id,authorization_document_id,status,scope_type,valid_from,valid_to,metadata)
      VALUES(${key},${id},5,${id},'active','supplier_switch_data','2020-03-29','2099-01-15',
        '{"powerOfAttorneyId":"${id}","updatedFrom":"power_of_attorney_workflow"}')`
    const first = transaction()
    const second = transaction()
    try {
      const blocker = await first.read(insert(id) + ' RETURNING pg_backend_pid()')
      const writer = await second.read('SELECT pg_backend_pid()')
      second.finish(insert(id + 1) + '; COMMIT')
      await waitForLock(writer, blocker)
      first.finish(decision)
      expect(await first.closed).toBe(0)
      if (decision === 'COMMIT') {
        expect(await second.closed).toBe(3)
        expect(second.errors()).toContain('55000: power_of_attorney_reference_conflict')
        expect(grants(id)).toBe(`${id}|active|f`)
      } else {
        expect(await second.closed).toBe(0)
        expect(grants(id)).toBe(`${id + 1}|active|f`)
      }
    } finally {
      first.finish('ROLLBACK')
      second.finish('ROLLBACK')
      await Promise.all([first.closed, second.closed])
    }
  }, 30000,
)
