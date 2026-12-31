import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import { nativeLockProcess, nativeLockProcessEnv } from './helpers/native-lock-process'

// SIM-28. Bara låsordningen prövas, i två egna databasanslutningar mot den lokala provdatabasen.
// Uppgifterna är påhittade och varje transaktion rullas tillbaka.
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const open: { dispose: () => Promise<void> }[] = []
afterEach(async () => { await Promise.all(open.splice(0).map(x => x.dispose())) })

function run(name: string, statements: string) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321') throw Error('owned_native_local_only')
  const child = spawn('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=0'], { stdio: ['pipe', 'pipe', 'pipe'], env: nativeLockProcessEnv() })
  let out = ''
  child.stdout.on('data', x => { out += String(x) }); child.stderr.on('data', x => { out += String(x) })
  const closed = new Promise<string>(resolve => child.once('close', () => resolve(out)))
  child.stdin.end(`SET application_name='${name}';\n${statements}\n`)
  return closed
}
async function waits(name: string) {
  for (let i = 0; i < 200; i++) {
    const answer = await run('vakt', `SELECT count(*) FROM pg_stat_activity WHERE application_name='${name}' AND wait_event_type='Lock';`)
    if (answer.trim() === '1') return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw Error(name + ' väntar inte på något lås')
}

it.each([
  ['v6', 'prodat_source_function_facets', "'{}',NULL,NULL,NULL,NULL,NULL", 'prodat_v6_same_original_required'],
  ['v5', 'prodat_application_facets', "'{}',NULL,NULL,NULL,NULL", 'prodat_v5_same_original_required'],
])('PRODAT %s och sparande av mätvärden kan köras samtidigt utan att låsa varandra', async (version, last, rest, refusal) => {
  const key = randomUUID().slice(0, 8), prodat = 'prodat-' + key, utilts = 'utilts-' + key
  // Håller PRODAT mitt i sina egna tabellås. Då hinner UTILTS ta sina lås under tiden, varje gång.
  const child = spawn('psql', [DB, '-XAtq', '-v', 'ON_ERROR_STOP=1'], { stdio: ['pipe', 'pipe', 'pipe'], env: nativeLockProcessEnv() })
  const gate = nativeLockProcess(child, { marker: 'HALLER', markerError: 'grinden_togs_inte' })
  open.push(gate)
  child.stdin.write(`BEGIN;LOCK TABLE gridex_received_sources.${last} IN ROW EXCLUSIVE MODE;SELECT 'HALLER';\n`)
  await gate.ready
  // Okänt original: anropet tar alla sina lås och nekas sedan utan att spara något.
  const first = run(prodat, `BEGIN;SELECT gridex_received_sources.append_prodat_validation_${version}('${randomUUID()}','test','${randomUUID()}','x',${rest});ROLLBACK;`)
  await waits(prodat)
  const second = run(utilts, `BEGIN;SELECT gridex_utilts_binding.lock_storage_graph_v1();SELECT 'UTILTS KLAR';ROLLBACK;`)
  await waits(utilts)
  await gate.release('ROLLBACK')
  const [a, b] = await Promise.all([first, second])
  expect(a + b).not.toContain('deadlock detected')
  expect(a).toContain(refusal)
  expect(b).toContain('UTILTS KLAR')
}, 60_000)

it('två PRODAT samtidigt väntar på varandra och blir båda klara', async () => {
  const key = randomUUID().slice(0, 8)
  const call = () => `BEGIN;SELECT gridex_received_sources.append_prodat_validation_v6('${randomUUID()}','test','${randomUUID()}','x','{}',NULL,NULL,NULL,NULL,NULL);ROLLBACK;`
  const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => run(`par-${i}-${key}`, call().repeat(5))))
  for (const answer of answers) {
    expect(answer).not.toContain('deadlock detected')
    expect(answer.match(/prodat_v6_same_original_required/g)).toHaveLength(5)
  }
}, 60_000)
