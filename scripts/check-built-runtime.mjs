// GRIDEX_RUNTIME_PACKAGE=1 npm run build && node scripts/check-built-runtime.mjs
// Test the shipped files in isolation. No parent node_modules or build tools.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

const json = file => JSON.parse(readFileSync(file, 'utf8'))
const worker = 'lib/inbound-mail/manualMailDocumentParserWorker.cjs'
const mail = ['/api/internal/manual-inbound/cron', '/api/webhooks/manual-inbound',
  '/api/internal/customer-operations/cron', '/admin/customers/[id]']
const rules = json('scripts/ediel-rule-traced-routes.json').routes
const ruleDir = 'lib/ediel/rules/generated'
const all = readdirSync(ruleDir).filter(name => name.endsWith('.json'))
const fields = all.filter(name => name === 'index.json' || name.startsWith('falt.'))
assert(fields.length > 1)
const paths = json('.next/server/app-paths-manifest.json')
const routes = new Set([...mail, ...(process.argv.includes('--sample') ? ['/admin/ediel/agt'] : rules)])
for (const route of routes) {
  const match = Object.keys(paths).find(key => key.replace(/\/(page|route)$/, '').replace(/\/\([^/]+?\)/g, '') === route)
  assert(match, 'Missing route ' + route)
  const trace = join('.next/server', paths[match] + '.nft.json')
  const files = new Set(json(trace).files.map(path => relative(process.cwd(), resolve(dirname(trace), path)).split(sep).join('/')))
  const required = mail.includes(route) ? [worker, 'node_modules/pdf-lib/package.json', 'node_modules/xlsx/package.json'] : []
  if (rules.includes(route)) {
    for (const name of route.startsWith('/admin/ediel/') ? all : fields) required.push(ruleDir + '/' + name)
  }
  for (const name of required) assert(files.has(name), route + ' missing ' + name)
}
const root = mkdtempSync(join(tmpdir(), 'gridex-package-'))
const pkg = join(root, 'package')
const empty = join(root, 'bin')
const scratch = join(root, 'scratch')
const args = ['--no-global-search-paths', '--require', join(root, 'boundary.cjs')]
const env = { PATH: empty, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', HOSTNAME: '127.0.0.1', TMPDIR: scratch }
let server
try {
  mkdirSync(empty)
  mkdirSync(scratch)
  cpSync('.next/standalone', pkg, { recursive: true, verbatimSymlinks: true, filter: path => !/(^|\/)\.env(\.|$)/.test(path) })
  cpSync('.next/static', join(pkg, '.next/static'), { recursive: true })
  if (existsSync('public')) cpSync('public', join(pkg, 'public'), { recursive: true })
  cpSync('scripts/lib/unit-loopback-network-boundary.cjs', join(root, 'boundary.cjs'))
  for (const entry of readdirSync(pkg, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) assert(realpathSync(join(entry.parentPath, entry.name)).startsWith(pkg + sep), 'External package symlink')
  }
  const buildId = readFileSync('.next/BUILD_ID', 'utf8')
  assert(buildId.trim() && Buffer.byteLength(buildId) <= 1024 && !/[\u0000-\u001f\u007f]/.test(buildId.trim()))
  assert.equal(readFileSync(join(pkg, '.next/BUILD_ID'), 'utf8'), buildId)
  for (const file of all) assert.deepEqual(json(join(pkg, ruleDir, file)), json(join(ruleDir, file)))
  const run = name => spawn(process.execPath, [...args, name], { env, cwd: pkg, stdio: 'inherit' })
  cpSync('scripts/lib/runtime-document-probe.cjs', join(pkg, 'probe.cjs'))
  const check = run('probe.cjs')
  const timer = setTimeout(() => check.kill(), 20000)
  try { assert.equal((await once(check, 'exit'))[0], 0, 'Document probe failed') } finally { clearTimeout(timer) }
  const socket = createServer().listen(0, env.HOSTNAME)
  await once(socket, 'listening')
  env.PORT = String(socket.address().port)
  await new Promise(resolve => socket.close(resolve))
  server = run('server.js')
  const base = 'http://127.0.0.1:' + env.PORT
  let response
  for (let i = 0; i < 80; i++) {
    assert(server.exitCode === null && !server.signalCode, 'Server exited')
    try {
      response = await fetch(base + '/api/v1/openapi/customer-portal-v1.json', { redirect: 'manual', signal: AbortSignal.timeout(10000) })
      break
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED') throw error
      await wait(250)
    }
  }
  assert.equal(response?.status, 200)
  const spec = await response.json()
  assert(spec.openapi && Object.keys(spec.paths).length > 0)
  const login = await fetch(base + '/login', { redirect: 'manual', signal: AbortSignal.timeout(10000) })
  assert.equal(login.status, 200)
  assert.match(await login.text(), /<form\b/i)
  console.log('Runtime OK', { routes: routes.size, rules: all.length, workers: mail.length })
} finally {
  if (server && server.exitCode === null && !server.signalCode) {
    const stopped = once(server, 'exit')
    server.kill('SIGTERM')
    const timer = setTimeout(() => server.kill('SIGKILL'), 5000)
    try { await stopped } finally { clearTimeout(timer) }
  }
  rmSync(root, { force: true, recursive: true })
}
