/* eslint-disable @typescript-eslint/no-require-imports */
// Byggspärr efter next build. Provar den KOPIERADE openssl-binären med bara dess egna bibliotek:
// ett giltigt certifikat ska godkännas och ett spärrat ska nekas. Kontrollerar också att mappen
// följer med varje route som kan starta openssl. Utan detta faller certifikatkontrollen först i drift.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const ROOT = path.resolve(__dirname, '..')

function checkBundle(bundle = path.join(ROOT, '.openssl-runtime')) {
  const env = { PATH: '/nonexistent', LD_LIBRARY_PATH: bundle, OPENSSL_CONF: path.join(bundle, 'openssl.cnf'), OPENSSL_MODULES: bundle }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'openssl-check-'))
  const copied = (args, input) => execFileSync(path.join(bundle, 'openssl'), args, { cwd: work, env, input, encoding: 'utf8', timeout: 30_000, stdio: ['pipe', 'pipe', 'pipe'] })
  try {
    const version = copied(['version']).trim()
    // Biblioteken måste komma ur mappen. Annars bevisar provet bara byggmiljön.
    const maps = execFileSync('ldd', [path.join(bundle, 'openssl')], { env: { PATH: process.env.PATH, LD_LIBRARY_PATH: bundle }, encoding: 'utf8' })
    for (const name of fs.readdirSync(bundle).filter((file) => file.includes('.so'))) if (!maps.includes(path.join(bundle, name))) throw new Error(`${name} läses inte ur mappen`)
    fs.writeFileSync(path.join(work, 'ca.cnf'), `[req]
distinguished_name=dn
[dn]
[ca]
default_ca=own
[own]
database=index.txt
new_certs_dir=.
serial=serial
default_md=sha256
default_days=2
default_crl_days=1
policy=any
x509_extensions=leaf
[any]
commonName=supplied
[root]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[leaf]
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=emailProtection
`)
    fs.writeFileSync(path.join(work, 'index.txt'), '')
    fs.writeFileSync(path.join(work, 'serial'), '1001\n')
    copied(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Byggprov CA', '-config', 'ca.cnf', '-extensions', 'root'])
    copied(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=Byggprov', '-config', 'ca.cnf'])
    copied(['ca', '-batch', '-notext', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-in', 'leaf.csr', '-out', 'leaf.pem'])
    const list = () => copied(['ca', '-gencrl', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-out', 'crl.pem'])
    const verify = () => spawnSync(path.join(bundle, 'openssl'), ['verify', '-no-CApath', '-no-CAstore', '-CAfile', 'ca.pem', '-CRLfile', 'crl.pem', '-crl_check_all', '-purpose', 'smimeencrypt', 'leaf.pem'], { cwd: work, env, encoding: 'utf8', timeout: 30_000 })
    list()
    if (verify().status !== 0) throw new Error('ett giltigt certifikat godkändes inte')
    copied(['ca', '-config', 'ca.cnf', '-cert', 'ca.pem', '-keyfile', 'ca.key', '-revoke', 'leaf.pem'])
    list()
    const revoked = verify()
    if (revoked.status === 0 || !/^error 23 at/m.test(revoked.stdout + revoked.stderr)) throw new Error('ett spärrat certifikat nekades inte')
    return version
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

/** Routes som kan starta openssl men som saknar någon av filerna i byggets spårning. */
function untracedRoutes(root = ROOT) {
  const { opensslRoutes } = JSON.parse(fs.readFileSync(path.join(root, 'scripts/ediel-rule-traced-routes.json'), 'utf8'))
  const names = fs.readdirSync(path.join(root, '.openssl-runtime'))
  const app = path.join(root, '.next/server/app')
  const traces = new Map()
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/^(page|route)\.js\.nft\.json$/.test(entry.name)) {
        const route = '/' + path.relative(app, directory).split(path.sep).filter((part) => part && !/^\(.*\)$/.test(part)).join('/')
        traces.set(route, new Set(JSON.parse(fs.readFileSync(file, 'utf8')).files.map((name) => path.resolve(directory, name))))
      }
    }
  }
  walk(app)
  return opensslRoutes.filter((route) => !names.every((name) => traces.get(route)?.has(path.join(root, '.openssl-runtime', name))))
}
module.exports = { checkBundle, untracedRoutes }

if (require.main === module) {
  try {
    console.log(`openssl till funktionerna fungerar: ${checkBundle()}`)
    const missing = untracedRoutes()
    if (missing.length) throw new Error(`filerna följer inte med: ${missing.slice(0, 10).join(', ')} (${missing.length})`)
  } catch (error) {
    console.error(`openssl till funktionerna går inte att använda: ${error && error.message}`)
    process.exit(1)
  }
}
