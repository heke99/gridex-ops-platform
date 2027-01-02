/* eslint-disable @typescript-eslint/no-require-imports */
// Körs före next build i Vercel (vercel.json). Byggmiljön har openssl men inte funktionernas miljö.
// Kopierar programmet och dess bibliotek till .openssl-runtime. next.config.ts skickar med mappen
// till de routes som når lib/ediel/security/opensslExec.ts. glibc tas inte med, det finns i körmiljön.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const GLIBC = /^(linux-vdso|ld-linux|libc\.so|libm\.so|libdl\.so|libpthread\.so|librt\.so|libresolv\.so)/
const MAX_BYTES = 20 * 1024 * 1024

function bundleOpenssl(target = path.resolve(__dirname, '..', '.openssl-runtime')) {
  const run = (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 10_000 })
  const source = fs.realpathSync(run('/bin/sh', ['-c', 'command -v openssl']).trim())
  const listed = run('ldd', [source])
  if (/not found/.test(listed)) throw new Error('openssl saknar ett bibliotek i byggmiljön')
  const libraries = [...listed.matchAll(/^\s*(\S+) => (\/\S+)/gm)].filter(([, name]) => !GLIBC.test(name))
  if (!libraries.some(([, name]) => name.startsWith('libcrypto'))) throw new Error('libcrypto hittades inte')
  fs.rmSync(target, { recursive: true, force: true })
  fs.mkdirSync(target, { recursive: true })
  fs.copyFileSync(source, path.join(target, 'openssl'))
  fs.chmodSync(path.join(target, 'openssl'), 0o755)
  for (const [, name, file] of libraries) fs.copyFileSync(fs.realpathSync(file), path.join(target, name))
  // Egen tom inställningsfil. Värdens fil kan peka på moduler som inte följer med.
  fs.writeFileSync(path.join(target, 'openssl.cnf'), '# Inga egna inställningar.\n')
  const bytes = fs.readdirSync(target).reduce((sum, name) => sum + fs.statSync(path.join(target, name)).size, 0)
  if (bytes > MAX_BYTES) throw new Error(`openssl är för stort för funktionerna: ${bytes} byte`)
  return { target, files: fs.readdirSync(target).sort(), bytes }
}
module.exports = { bundleOpenssl }

if (require.main === module) {
  const { files, bytes } = bundleOpenssl()
  console.log(`openssl till funktionerna: ${files.join(', ')} (${bytes} byte)`)
}
