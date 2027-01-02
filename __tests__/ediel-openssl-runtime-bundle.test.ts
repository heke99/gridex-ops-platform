// Servern saknar openssl. Provar att det medskickade programmet används av certifikatkontrollen,
// och att ett saknat program aldrig blir ett omdöme om nätägarens certifikat. Påhittade nycklar.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import nextConfig from '../next.config'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: vi.fn() } }))

const load = createRequire(import.meta.url)
const { bundleOpenssl } = load('../scripts/bundle-openssl.cjs') as { bundleOpenssl: (target: string) => { files: string[]; bytes: number } }
const { checkBundle } = load('../scripts/check-openssl-runtime.cjs') as { checkBundle: (target: string) => string }
const { opensslRoutes } = load('../scripts/ediel-rule-traced-routes.json') as { opensslRoutes: string[] }
const picomatch = load('picomatch') as (glob: string) => (route: string) => boolean

let work: string, empty: string, sent: string, bundle: string
const path = (name: string) => join(work, name)
const openssl = (...args: string[]) => execFileSync('openssl', args, { stdio: 'pipe', cwd: work })
const read = (name: string) => readFileSync(path(name), 'utf8')
const scope = { companyId: 'prov', environment: 'test' as const, receiverEdielId: '34001' }
const input = (leaf: string, crl: string) => ({ scope, leafPem: read(leaf), authority: { ...scope, registrationId: 'r', registerVersion: 'v', originalReference: 'o', originalSha256: 'a'.repeat(64),
  authorizationReference: 'a', validFrom: new Date(Date.now() - 60_000).toISOString(), validTo: new Date(Date.now() + 86_400_000).toISOString(),
  recipientFingerprints: [new X509Certificate(read(leaf)).fingerprint256.replaceAll(':', '').toLowerCase()], anchors: [read('ca.pem')], intermediates: [], crls: [read(crl)] } })
/** En ny process på servern: inget openssl i PATH och en egen arbetsmapp. */
async function server(directory: string) {
  vi.resetModules()
  vi.stubEnv('PATH', empty); vi.spyOn(process, 'cwd').mockReturnValue(directory)
  return { ...await import('@/lib/ediel/security/certificateTrust'), ...await import('@/lib/ediel/security/opensslRuntime'), ...await import('@/lib/ediel/security/opensslExec') }
}

beforeAll(() => {
  [work, empty, sent] = ['work', 'empty', 'sent'].map(name => mkdtempSync(join(tmpdir(), `openssl-${name}-`)))
  bundle = join(sent, '.openssl-runtime')
  bundleOpenssl(bundle)
  writeFileSync(path('index.txt'), ''); writeFileSync(path('serial'), '1000')
  writeFileSync(path('ca.cnf'), '[ca]\ndefault_ca=m\n[m]\ndatabase=index.txt\nnew_certs_dir=.\nserial=serial\ndefault_days=30\ndefault_crl_days=1\ndefault_md=sha256\npolicy=p\nx509_extensions=e\n[p]\ncommonName=supplied\n[e]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,keyEncipherment\nextendedKeyUsage=emailProtection\n')
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '30', '-subj', '/CN=Prov CA', '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
  for (const [name, bits] of [['good', 2048], ['weak', 1024]] as const) {
    openssl('req', '-new', '-newkey', `rsa:${bits}`, '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`)
    openssl('ca', '-batch', '-notext', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-in', `${name}.csr`, '-out', `${name}.pem`)
  }
  const list = (name: string) => openssl('ca', '-gencrl', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-out', name)
  list('clean.crl')
  openssl('ca', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-revoke', 'good.pem'); list('revoked.crl')
}, 60_000)
beforeEach(() => vi.stubEnv('LD_LIBRARY_PATH', ''))
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })
afterAll(() => { for (const directory of [work, empty, sent]) rmSync(directory, { recursive: true, force: true }) })

it('utan program: kontrollen stoppar men säger att felet är vårt', async () => {
  const { verifyEdielCertificateTrust, opensslRuntimeStatus, CERTIFICATE_CHECK_UNAVAILABLE } = await server(empty)
  expect(await opensslRuntimeStatus()).toEqual({ available: false, code: 'openssl_runtime_missing' })
  for (const crl of ['clean.crl', 'revoked.crl']) expect(await verifyEdielCertificateTrust(input('good.pem', crl))).toEqual({ verified: false, code: CERTIFICATE_CHECK_UNAVAILABLE })
})
it('med det medskickade programmet: giltigt godtas, spärrat och svag nyckel nekas', async () => {
  const { verifyEdielCertificateTrust, opensslRuntimeStatus } = await server(sent)
  expect(await opensslRuntimeStatus()).toMatchObject({ available: true })
  expect(await verifyEdielCertificateTrust(input('good.pem', 'clean.crl'))).toMatchObject({ verified: true })
  expect(await verifyEdielCertificateTrust(input('good.pem', 'revoked.crl'))).toMatchObject({ verified: false, revoked: true })
  expect(await verifyEdielCertificateTrust(input('weak.pem', 'clean.crl'))).toEqual({ verified: false, code: 'certificate_policy_key_not_rsa_2048_or_4096' })
})
it('fungerar även om filen har tappat rätten att köras', async () => {
  chmodSync(join(bundle, 'openssl'), 0o644)
  try { expect(await (await server(sent)).verifyEdielCertificateTrust(input('good.pem', 'clean.crl'))).toMatchObject({ verified: true }) } finally { chmodSync(join(bundle, 'openssl'), 0o755) }
})
it('bara ett svar från openssl räknas som ett nej', async () => {
  const { opensslRefused } = await server(sent)
  expect([{ code: 2 }, { code: 1 }].map(opensslRefused)).toEqual([true, true])
  expect([{ code: 'ENOENT' }, { code: 'EACCES' }, { code: 127 }, { code: 126 }, { code: null, killed: true, signal: 'SIGTERM' }, Error(), null].map(opensslRefused)).toEqual(Array(7).fill(false))
})
it('byggspärren godkänner mappen och faller när ett bibliotek saknas', () => {
  expect(checkBundle(bundle)).toMatch(/^OpenSSL 3/)
  const broken = join(empty, 'trasig')
  bundleOpenssl(broken)
  writeFileSync(join(broken, 'libcrypto.so.3'), '')
  expect(() => checkBundle(broken)).toThrow()
  rmSync(broken, { recursive: true })
}, 60_000)
it('programmet följer med alla routes som kan starta det, och bygget kör stegen i rätt ordning', () => {
  const keys = Object.entries(nextConfig.outputFileTracingIncludes ?? {}).filter(([, files]) => files.includes('./.openssl-runtime/*')).map(([key]) => picomatch(key))
  expect(opensslRoutes).toEqual(expect.arrayContaining(['/api/cron/ediel/recipient-checks', '/api/cron/ediel/crl-refresh', '/admin/ediel/certificate-trust/platform', '/api/internal/inbound-mail/cron']))
  expect(opensslRoutes.filter(route => !keys.some(match => match(route)))).toEqual([])
  const { buildCommand } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { buildCommand: string }
  expect(buildCommand).toMatch(/^node scripts\/bundle-openssl\.cjs && npm run build && .*node scripts\/check-openssl-runtime\.cjs$/)
  expect(buildCommand.length).toBeLessThanOrEqual(256)
})
