// Two real PostgreSQL transactions. Never use a configured project or its
// credentials. The normal native suite and GRIDEX_POA_NATIVE_TEST=1 both use a
// new private cluster with no TCP listener and only the synthetic POA fixture.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { poaEndedStateFixture } from './helpers/poa-ended-state-fixture'

const env = { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, LC_ALL: 'C', TZ: 'UTC' }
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
      expect(writer).toMatch(/^\d+$/)
      expect(blocker).toMatch(/^\d+$/)
      expect(writer).not.toBe(blocker)
      portal.finish(insert(18) + ' COMMIT')
      // Observe the actual lock dependency before releasing the revoker.
      await vi.waitFor(() => {
        expect(sql(`SELECT ${blocker}=ANY(pg_blocking_pids(${writer}));`)).toBe('t')
      }, { timeout: 5000, interval: 25 })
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
