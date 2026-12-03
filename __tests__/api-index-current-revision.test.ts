// API-10: the API index and compatibility policy name the current documentation revision.
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildOpenApiReleaseManifest } from '@/lib/integrations/openApiReleaseManifest'
import { API_DOCUMENTATION_VERSION, WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'

const index = readFileSync('docs/api-index.md', 'utf8')
const policy = readFileSync('docs/api-compatibility-policy.md', 'utf8')

describe('API index and policy current revision', () => {
  it('lists the manifest release for Website, Customer Portal and Staff', () => {
    const release = buildOpenApiReleaseManifest().release_version
    expect(release).toBe(API_DOCUMENTATION_VERSION)
    for (const surface of ['Website and Customer Portal', 'Staff']) {
      const row = index.split('\n').find((line) => line.startsWith(`| ${surface} |`))
      expect(row, surface).toBeDefined()
      expect(row).toContain(`| ${release} |`)
      expect(row).toContain(WEBSITE_INTEGRATION_CONTRACT_VERSION)
    }
  })

  it('links existing immutable documents of the current release and the release manifest', () => {
    const links = [...index.matchAll(/\]\((openapi\/releases\/([^/]+)\/[^)]+)\)/g)]
    expect(links.length).toBeGreaterThanOrEqual(3)
    for (const [, target, version] of links) {
      expect(version).toBe(API_DOCUMENTATION_VERSION)
      expect(existsSync(`docs/${target}`), target).toBe(true)
    }
    expect(index).toContain('https://app.gridex.se/api/v1/openapi/release-manifest.json')
  })

  it('names the current revision in the compatibility policy', () => {
    expect(policy).toContain(`Current documentation revision is \`${API_DOCUMENTATION_VERSION}\``)
  })
})
