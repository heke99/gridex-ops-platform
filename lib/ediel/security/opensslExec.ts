import { execFile } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

/** The only place that starts OpenSSL. The function runtime has no `openssl` of its own, so the
 * build copies the program and its libraries (scripts/bundle-openssl.cjs), and next.config.ts
 * sends them with every route that reaches this file. A program on the host goes first. */
export const OPENSSL_BUNDLE = '.openssl-runtime'
const execute = promisify(execFile)
type Options = { timeout?: number; maxBuffer?: number }
type Program = { file: string; env?: NodeJS.ProcessEnv; version: string }

/** OpenSSL could not be started here. Never a verdict on a certificate or a message. */
export class OpensslUnavailableError extends Error {
  readonly code = 'openssl_runtime_missing'
  constructor() { super('openssl_runtime_missing') }
}

/** True only when OpenSSL ran to the end and said no. 126 and 127 come from the system loader. */
export function opensslRefused(error: unknown): boolean {
  const { code, killed, signal } = (error ?? {}) as { code?: unknown; killed?: unknown; signal?: unknown }
  return typeof code === 'number' && code !== 126 && code !== 127 && killed !== true && !signal
}

async function probe(file: string, directory?: string): Promise<Program | null> {
  // The libraries and the settings file concern this child process only.
  const env = directory ? { ...process.env, LD_LIBRARY_PATH: directory, OPENSSL_CONF: join(directory, 'openssl.cnf'), OPENSSL_MODULES: directory } : undefined
  try {
    const { stdout } = await execute(file, ['version'], { timeout: 5_000, maxBuffer: 4_096, ...(env ? { env } : {}) })
    const version = String(stdout).trim()
    return /^OpenSSL \d/.test(version) ? { file, env, version } : null
  } catch { return null }
}

async function find(): Promise<Program | null> {
  const host = await probe('openssl')
  if (host) return host
  const bundle = join(/* turbopackIgnore: true */ process.cwd(), OPENSSL_BUNDLE)
  const sent = await probe(join(bundle, 'openssl'), bundle)
  if (sent) return sent
  // The deployed file may have lost its permission to run. A private copy gets it back.
  let copy: string | null = null
  try {
    const names = await readdir(bundle)
    await mkdir(tmpdir(), { recursive: true })
    copy = await mkdtemp(join(tmpdir(), 'openssl-runtime-'))
    for (const name of names) await copyFile(join(bundle, name), join(copy, name))
    await chmod(join(copy, 'openssl'), 0o700)
    const own = await probe(join(copy, 'openssl'), copy)
    if (own) return own
  } catch { /* No bundle here. */ }
  if (copy) await rm(copy, { recursive: true, force: true })
  return null
}

let found: Promise<Program | null> | null = null
/** Kept for the life of the process once found. A miss is looked for again. */
async function program(): Promise<Program> {
  const current = found ??= find()
  const result = await current
  if (result) return result
  if (found === current) found = null
  throw new OpensslUnavailableError()
}

export async function opensslVersion(): Promise<string> { return (await program()).version }

/** Same answers and errors as execFile('openssl', ...). */
export async function runOpenssl(args: string[], options: Options = {}): Promise<{ stdout: string; stderr: string }> {
  const { file, env } = await program()
  return execute(file, args, { ...options, encoding: 'utf8', ...(env ? { env } : {}) })
}
