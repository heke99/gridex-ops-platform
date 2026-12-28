// finding: OPS-1811C-15 (artefakthash bunden till lokal release; deployrevision ej bunden)
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  API_DOCUMENTATION_VERSION,
  WEBSITE_INTEGRATION_CONTRACT_VERSION,
} from '@/lib/integrations/websiteIntegrationContract'

const targetOrigin = 'https://release-check.example.invalid'
const expectedCommit = 'a'.repeat(40)
const websitePath = '/api/v1/openapi/website-integration-v1.json'
const immutableWebsitePath =
  `/api/v1/openapi/${API_DOCUMENTATION_VERSION}/website-integration-v1.json`

function verifyRelease(
  scenario: 'healthy' | 'other-build' | 'immutable-bytes' | 'immutable-url' | 'immutable-origin'
    | 'other-commit' | 'missing-commit' | 'manifest-redirect' | 'spec-redirect'
    | 'identity' | 'weak-manifest' | 'weak-companion' | 'changed-304' | 'missing-link-304' | 'compressed',
  options: { baseUrl?: string; args?: string[] } = {},
) {
  const preload = String.raw`
    import { createHash } from 'node:crypto'
    import { readFileSync } from 'node:fs'

    const version = ${JSON.stringify(API_DOCUMENTATION_VERSION)}
    const scenario = ${JSON.stringify(scenario)}
    const specifications = {
      website: 'website-integration-v1',
      customer_portal: 'customer-portal-v1',
      staff: 'staff-v1',
    }
    const manifest = {
      ...(scenario === 'missing-commit' ? {} : {
        build_commit: scenario === 'other-commit' ? 'b'.repeat(40) : ${JSON.stringify(expectedCommit)},
      }),
      release_version: version,
      guide_version: version,
      runtime_contract_version: ${JSON.stringify(WEBSITE_INTEGRATION_CONTRACT_VERSION)},
      specifications: {},
    }
    const responses = new Map()
    for (const [key, name] of Object.entries(specifications)) {
      const current = '/api/v1/openapi/' + name + '.json'
      const immutable = '/api/v1/openapi/' + version + '/' + name + '.json'
      const document = JSON.parse(readFileSync('docs/openapi/' + name + '.json', 'utf8'))
      const modifiedBody = JSON.stringify({ ...document, 'x-fixture-build': 'different' }, null, 2) + '\n'
      const body = key === 'website' && scenario === 'other-build'
        ? modifiedBody
        : JSON.stringify(document, null, 2) + '\n'
      manifest.specifications[key] = {
        contract_name: name,
        contract_version: version,
        url: 'https://app.gridex.se' + current,
        immutable_url: (key === 'website' && scenario === 'immutable-origin'
          ? 'https://other-release.example.invalid'
          : 'https://app.gridex.se') + (key === 'website' && scenario === 'immutable-url'
            ? '/api/v1/openapi/other-revision/' + name + '.json'
            : immutable),
        sha256: createHash('sha256').update(body).digest('hex'),
      }
      responses.set(current, body)
      responses.set(immutable, key === 'website' && scenario === 'immutable-bytes' ? modifiedBody : body)
    }
    const manifestBody = JSON.stringify(manifest)
    responses.set('/api/v1/openapi/release-manifest.json', manifestBody)
    const compatibilityPath = '/api/v1/openapi/legacy-compatibility.json'
    const compatibilityBody = JSON.stringify({
      build_commit: manifest.build_commit,
      release_version: version,
      runtime_contract_version: manifest.runtime_contract_version,
      legacy_compatibility: Object.values(JSON.parse(readFileSync('lib/integrations/legacyApiCompatibility.json', 'utf8'))),
    })
    responses.set(compatibilityPath, compatibilityBody)
    const etag = (body) => '"' + createHash('sha256').update(body).digest('base64url') + '"'
    const discovery = {
      link: '<' + compatibilityPath + '>; rel="related"; type="application/json"',
      'access-control-expose-headers': 'ETag, Link',
    }
    const extraHeaders = {
      '/api/v1/openapi/release-manifest.json': { ...discovery, etag: etag(manifestBody) },
      [compatibilityPath]: { 'cache-control': 'no-store', etag: etag(compatibilityBody) },
    }

    // URL.parse is unavailable at the supported Node 22.0.0 floor.
    URL.parse = undefined
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(input)
      // The verifier never follows redirects implicitly ('error' or an inspected 'manual').
      if (init.redirect !== 'error' && init.redirect !== 'manual') throw new Error('Verifier must reject redirects')
      const headers = { 'content-type': 'application/json', ...(extraHeaders[url.pathname] ?? {}) }
      const condition = new Headers(init.headers).get('if-none-match')
      const metadata = url.pathname === compatibilityPath || url.pathname.endsWith('/release-manifest.json')
      if (metadata && scenario === 'identity') {
        if (new Headers(init.headers).get('accept-encoding') !== 'identity') throw new Error('Expected uncompressed metadata')
        console.log('Metadata ' + (condition ? 'conditional' : 'initial') + ' ' + url.pathname)
      }
      if (scenario === 'weak-manifest' && url.pathname.endsWith('/release-manifest.json')) headers.etag = 'W/' + headers.etag
      if (scenario === 'weak-companion' && url.pathname === compatibilityPath) headers.etag = 'W/' + headers.etag
      if (scenario === 'compressed' && url.pathname === compatibilityPath) headers['content-encoding'] = 'br'
      if (condition && condition === headers.etag) {
        if (scenario === 'changed-304') headers.etag = '"another"'
        if (scenario === 'missing-link-304') delete headers.link
        return new Response(null, { status: 304, headers })
      }
      // Count release documents once; the compatibility companion and conditional reads are separate checks.
      if (url.pathname !== compatibilityPath) console.log('Fetched ' + url.origin + url.pathname)
      if ((scenario === 'manifest-redirect' && url.pathname.endsWith('/release-manifest.json')) ||
          (scenario === 'spec-redirect' && url.pathname === ${JSON.stringify(websitePath)})) {
        return Response.redirect('https://other-release.example.invalid' + url.pathname)
      }
      const body = responses.get(url.pathname)
      return new Response(body, { status: body === undefined ? 404 : 200, headers })
    }
  `
  const importUrl = `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`
  const result = spawnSync(
    process.execPath,
    ['--import', importUrl, 'scripts/verify-openapi-release.cjs', ...(options.args ?? [])],
    {
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, GRIDEX_API_BASE_URL: options.baseUrl ?? targetOrigin },
    },
  )
  expect(result.error).toBeUndefined()
  return result
}

describe('OpenAPI release verification', () => {
  it('verifies both routes for every contract on the configured deployment', () => {
    const result = verifyRelease('healthy')
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain(`Fetched ${targetOrigin}${websitePath}`)
    expect(result.stdout).toContain(`Fetched ${targetOrigin}${immutableWebsitePath}`)
    expect(result.stdout.match(new RegExp(`Fetched ${targetOrigin}/api/v1/openapi/`, 'g'))).toHaveLength(7)
    expect(result.stdout).not.toContain('Fetched https://app.gridex.se')
  })

  it('rejects a deployed manifest and documents that agree on a different build', () => {
    const result = verifyRelease('other-build')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('website: deployed manifest sha256 mismatch')
  })

  it('rejects different bytes from the versioned route', () => {
    const result = verifyRelease('immutable-bytes')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('website: deployed immutable sha256 mismatch')
  })

  it('rejects a versioned manifest link to a different revision', () => {
    const result = verifyRelease('immutable-url')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('website: deployed immutable_url mismatch')
  })

  it('rejects a versioned manifest link on an unrelated origin', () => {
    const result = verifyRelease('immutable-origin')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('website: deployed immutable_url mismatch')
  })
})


describe('OpenAPI deployment proof', () => {
  const args = ['--deploy-proof', expectedCommit]

  it('verifies the expected commit and all seven routes on the selected HTTPS origin', () => {
    const result = verifyRelease('healthy', { args })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain(`commit ${expectedCommit} verified.`)
    const requests = result.stdout.split('\n').filter(line => line.startsWith('Fetched '))
    expect(requests).toHaveLength(7)
    expect(requests.every(line => line.startsWith(`Fetched ${targetOrigin}/api/v1/openapi/`))).toBe(true)
  })

  it.each(['other-commit', 'missing-commit'] as const)(
    'rejects %s before reading specifications from a build with the same OpenAPI bytes',
    scenario => {
      const result = verifyRelease(scenario, { args })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('deployed manifest build commit mismatch')
      expect(result.stdout.match(/Fetched /g)).toHaveLength(1)
    },
  )

  it.each([['--deploy-proof'], ['--deploy-proof', 'abc123'], ['--deploy-proof', expectedCommit, 'extra']])(
    'requires one full expected commit with proof arguments %j',
    (...args) => {
      const result = verifyRelease('healthy', { args })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('a full 40-character Git commit SHA')
      expect(result.stdout).not.toContain('Fetched ')
    },
  )

  it.each([
    '', 'http://release-check.example.invalid', targetOrigin + '/api', targetOrigin + '//',
    targetOrigin + '?other=true', targetOrigin + '?', targetOrigin + '#fragment',
  ])(
    'rejects missing or non-origin HTTPS input %s before making a request',
    baseUrl => {
      const result = verifyRelease('healthy', { args, baseUrl })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('GRIDEX_API_BASE_URL must be an HTTPS origin')
      expect(result.stdout).not.toContain('Fetched ')
    },
  )

  it.each(['manifest-redirect', 'spec-redirect'] as const)(
    'rejects %s without fetching the redirected location',
    scenario => {
      const result = verifyRelease(scenario, { args })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('unavailable')
      expect(result.stdout).not.toContain('Fetched https://other-release.example.invalid')
    },
  )

  it('requests the identity representation on all four metadata reads', () => {
    const result = verifyRelease('identity', { args })
    expect(result.status, result.stderr).toBe(0)
    for (const stage of ['initial', 'conditional']) {
      for (const document of ['release-manifest', 'legacy-compatibility']) {
        expect(result.stdout).toContain('Metadata ' + stage + ' /api/v1/openapi/' + document + '.json')
      }
    }
  })

  it.each([
    ['weak-manifest', 'ETag mismatch'],
    ['weak-companion', 'ETag mismatch'],
    ['changed-304', 'conditional read mismatch'],
    ['missing-link-304', 'discovery mismatch'],
    ['compressed', 'unexpected content encoding'],
  ] as const)('rejects %s even on a matching deployment', (scenario, reason) => {
    const result = verifyRelease(scenario, { args })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(reason)
  })

  it('sets only the discovery link on conditional manifest reads at the edge', () => {
    const config = JSON.parse(readFileSync('vercel.json', 'utf8'))
    expect(config.routes).toEqual([{
      src: '/api/v1/openapi/release-manifest\\.json',
      methods: ['GET', 'HEAD'],
      has: [{ type: 'header', key: 'if-none-match' }],
      continue: true,
      transforms: [{
        type: 'response.headers', op: 'set', target: { key: 'Link' },
        args: '</api/v1/openapi/legacy-compatibility.json>; rel="related"; type="application/json"',
      }],
    }])
  })

  it('preserves static verification with no deployment origin', () => {
    const result = verifyRelease('missing-commit', { baseUrl: '' })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('Local release artifacts verified')
    expect(result.stdout).not.toContain('Fetched ')
  })

  it('still refuses a deployed manifest without a build commit when no proof is requested', () => {
    // The compatibility companion check requires the manifest build commit.
    const result = verifyRelease('missing-commit')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('compatibility')
  })
})
