import fs from 'node:fs'
import path from 'node:path'

const COMMIT = /^[0-9a-f]{40}$/

/** Versionen som svarar just nu, ur det öppna versionsbeskedet. */
export async function deployedCommit(baseUrl, get = fetch) {
  const response = await get(`${baseUrl}/api/v1/openapi/release-manifest.json`, { redirect: 'error' })
  if (!response.ok) throw new Error(`Release manifest could not be read: ${response.status}`)
  const body = await response.json()
  const commit = String(body?.build_commit ?? body?.data?.build_commit ?? '').trim().toLowerCase()
  if (!COMMIT.test(commit)) throw new Error('Release manifest lacks a deployed commit.')
  return commit
}

const read = (directory, name) => JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8'))

/** Föregående stegs kvitton. Saknas något stoppas kontrollen. */
export function previousReceipt(directory) {
  const bootstrap = read(directory, 'gridex-production-tenant-bootstrap.json')
  const release = read(directory, 'gridex-production-release.json')
  if (bootstrap?.status !== 'waiting_external' || !bootstrap?.synthetic_tenant?.company_id) throw new Error('Previous tenant-bootstrap receipt is not usable.')
  if (!COMMIT.test(String(release?.build_commit ?? '')) || !release?.ops_origin) throw new Error('Previous release receipt is not usable.')
  return { runId: bootstrap.run_id, companyId: bootstrap.synthetic_tenant.company_id, buildCommit: release.build_commit, origin: release.ops_origin }
}

/** Samma bolag, samma version och samma adress som i föregående steg. */
export function assertSameChain(previous, current) {
  for (const [key, label] of [['companyId', 'company'], ['buildCommit', 'release'], ['origin', 'origin']]) {
    if (!previous?.[key] || String(previous[key]).toLowerCase() !== String(current?.[key] ?? '').toLowerCase())
      throw new Error(`Certification chain mismatch: ${label} differs from the tenant-bootstrap receipt.`)
  }
}
