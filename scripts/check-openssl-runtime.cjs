/* eslint-disable @typescript-eslint/no-require-imports */
// Build gate (steg 4 spår B): the Ediel trust path still calls `openssl verify`
// (lib/ediel/security/certificateTrust.ts, lib/ediel/transport/exception/previousCrl.ts).
// CRL signature checks are pure JS. Fail the build when the binary is missing or
// cannot verify, instead of failing closed at the first live send. The function
// runtime is probed separately by the CRL refresh cron (opensslRuntimeStatus).
const { execFileSync } = require('child_process')
try {
  const version = execFileSync('openssl', ['version'], { encoding: 'utf8', timeout: 10000 }).trim()
  execFileSync('openssl', ['verify', '-help'], { stdio: 'ignore', timeout: 10000 })
  console.log(`openssl available: ${version}`)
} catch (error) {
  console.error(`openssl missing or unusable in build image: ${error && error.message}`)
  process.exit(1)
}
