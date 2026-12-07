import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { verifiedServedAlias } = require('../scripts/gridex-staging-preview-identity.cjs')

const ORIGIN = 'https://gridex-ops-platform-env-staging-div3rsa.vercel.app'
const HEAD = 'e7d9a844d9e31c66828c02fc6873202c52153fbb'

function page(deployment: string) {
  return `<html><script src="/_next/static/chunks/a.js?dpl=${deployment}"></script>` +
    `<link href="/_next/static/css/b.css?dpl=${deployment}"></html>`
}

function fakeAlias({ pages, commit }: { pages: string[]; commit: string }) {
  const requested: string[] = []
  const fetchImpl = async (url: string, init: { redirect?: string; cache?: string }) => {
    requested.push(url)
    expect(init.redirect).toBe('error')
    expect(init.cache).toBe('no-store')
    if (url === `${ORIGIN}/login`) return new Response(pages.shift() ?? '', { status: 200 })
    if (url === `${ORIGIN}/api/v1/openapi/release-manifest.json`) {
      return new Response(JSON.stringify({ build_commit: commit }), { status: 200 })
    }
    return new Response('', { status: 404 })
  }
  return { fetchImpl, requested }
}

describe('served-alias staging identity', () => {
  it('binds the served deployment id to the tested revision', async () => {
    const { fetchImpl, requested } = fakeAlias({ pages: [page('dpl_AbC123'), page('dpl_AbC123')], commit: HEAD })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl })).resolves.toBe('dpl_AbC123')
    expect(requested).toEqual([
      `${ORIGIN}/login`,
      `${ORIGIN}/api/v1/openapi/release-manifest.json`,
      `${ORIGIN}/login`,
    ])
  })

  it('fails with the served and tested revisions when the alias serves another commit', async () => {
    const other = 'd451a1cf8000000000000000000000000000beef'
    const { fetchImpl } = fakeAlias({ pages: [page('dpl_AbC123'), page('dpl_AbC123')], commit: other })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl })).rejects.toThrow(
      `staging_preview_serving_revision_mismatch: the staging alias serves ${other} but this job tested ${HEAD}.`,
    )
  })

  it('fails closed when the alias swaps deployment during the check', async () => {
    const { fetchImpl } = fakeAlias({ pages: [page('dpl_AbC123'), page('dpl_Zz999')], commit: HEAD })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl }))
      .rejects.toThrow('staging_alias_deployment_changed_during_check')
  })

  it('fails closed when the page does not identify exactly one deployment', async () => {
    const none = fakeAlias({ pages: ['<html></html>'], commit: HEAD })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl: none.fetchImpl }))
      .rejects.toThrow('staging_alias_deployment_unidentified')
    const two = fakeAlias({ pages: [page('dpl_A1') + page('dpl_B2')], commit: HEAD })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl: two.fetchImpl }))
      .rejects.toThrow('staging_alias_deployment_unidentified')
  })

  it('refuses an unqualified origin and a missing manifest', async () => {
    const { fetchImpl } = fakeAlias({ pages: [page('dpl_AbC123')], commit: HEAD })
    await expect(verifiedServedAlias({ head: HEAD, origin: 'https://evil.example.com', fetchImpl }))
      .rejects.toThrow('staging_alias_origin_unqualified')
    const missing = async (url: string) => url.endsWith('/login')
      ? new Response(page('dpl_AbC123'), { status: 200 })
      : new Response('', { status: 500 })
    await expect(verifiedServedAlias({ head: HEAD, origin: ORIGIN, fetchImpl: missing }))
      .rejects.toThrow('staging_preview_manifest_unavailable')
  })
})
