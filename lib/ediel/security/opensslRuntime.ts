import { opensslVersion } from '@/lib/ediel/security/opensslExec'

export type OpensslRuntimeStatus = { available: true; version: string } | { available: false; code: 'openssl_runtime_missing' }

/** Runtime probe for the callers of OpenSSL. It asks for the same program as they use. */
export async function opensslRuntimeStatus(version: () => Promise<string> = opensslVersion): Promise<OpensslRuntimeStatus> {
  try { return { available: true, version: await version() } } catch { return { available: false, code: 'openssl_runtime_missing' } }
}
