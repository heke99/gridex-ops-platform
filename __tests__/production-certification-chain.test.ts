// Certifieringens steg i produktion hör ihop: samma bolag, samma version och samma adress.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { assertSameChain, deployedCommit, previousReceipt } from '../e2e/production/helpers/chain.mjs'

const commit = 'a'.repeat(40), companyId = '10000000-0000-4000-8000-000000000001', origin = 'https://app.example.invalid'
const write = (tenant: object, release: object) => {
  const directory = mkdtempSync(join(tmpdir(), 'kedja-'))
  writeFileSync(join(directory, 'gridex-production-tenant-bootstrap.json'), JSON.stringify(tenant))
  writeFileSync(join(directory, 'gridex-production-release.json'), JSON.stringify(release))
  return directory
}
const tenant = { run_id: 'prod-1', status: 'waiting_external', synthetic_tenant: { company_id: companyId } }
const release = { build_commit: commit, ops_origin: origin }

it('godtar samma bolag, version och adress', () => {
  const previous = previousReceipt(write(tenant, release))
  expect(previous).toEqual({ runId: 'prod-1', companyId, buildCommit: commit, origin })
  expect(() => assertSameChain(previous, { companyId, buildCommit: commit, origin })).not.toThrow()
})
it.each([[{ companyId: 'annat' }, 'company'], [{ buildCommit: 'b'.repeat(40) }, 'release'], [{ origin: 'https://annan.invalid' }, 'origin'], [{ companyId: null }, 'company']])(
  'stoppar när %o skiljer sig', (change, label) => {
    expect(() => assertSameChain(previousReceipt(write(tenant, release)), { companyId, buildCommit: commit, origin, ...change })).toThrow(label)
  })
it('godtar inte ett misslyckat eller ofullständigt kvitto', () => {
  expect(() => previousReceipt(write({ ...tenant, status: 'failed' }, release))).toThrow('tenant-bootstrap')
  expect(() => previousReceipt(write(tenant, { ...release, build_commit: 'unknown' }))).toThrow('release')
})
it('läser versionen ur det öppna beskedet och stoppar när den saknas', async () => {
  const answer = (body: object) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch
  expect(await deployedCommit(origin, answer({ build_commit: commit.toUpperCase() }))).toBe(commit)
  await expect(deployedCommit(origin, answer({ build_commit: 'unknown' }))).rejects.toThrow('commit')
})
it('kontrollsteget i arbetsflödet använder kvittot från det tidigare steget', () => {
  const workflow = readFileSync('.github/workflows/production-certification-e2e.yml', 'utf8')
  const verify = workflow.slice(workflow.indexOf('\n  tenant-admin-verify:\n'), workflow.indexOf('\n  live-customer-preflight:\n'))
  expect(verify).toContain('run-id: ${{ inputs.bootstrap_run_id }}')
  expect(verify).toContain('GRIDEX_E2E_PREVIOUS_RECEIPT_DIR')
})
