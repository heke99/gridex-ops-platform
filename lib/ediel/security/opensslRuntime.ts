import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

export type OpensslRuntimeStatus = { available: true; version: string } | { available: false; code: 'openssl_runtime_missing' }
type Exec = (file: string, args: string[], options: { timeout: number; maxBuffer: number }) => Promise<{ stdout: string }>

/** Runtime probe for the remaining `openssl verify` callers. The build gate
 * (scripts/check-openssl-runtime.cjs) only proves the build image. */
export async function opensslRuntimeStatus(exec: Exec = promisify(execFile) as unknown as Exec): Promise<OpensslRuntimeStatus> {
  try {
    const { stdout } = await exec('openssl', ['version'], { timeout: 5000, maxBuffer: 4096 })
    const version = String(stdout).trim()
    return /^OpenSSL \d/.test(version) ? { available: true, version } : { available: false, code: 'openssl_runtime_missing' }
  } catch { return { available: false, code: 'openssl_runtime_missing' } }
}
