// API contract package P1: the current OpenAPI documents describe the shipped runtime.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Json = Record<string, unknown>
type Operation = { parameters?: Json[]; responses: Record<string, Json> }
type Document = {
  info: { version: string; title: string }
  paths: Record<string, Record<string, Operation>>
  components: Record<string, Record<string, Json>>
}

const names = ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1'] as const
const load = (name: string): Document => JSON.parse(readFileSync(`docs/openapi/${name}.json`, 'utf8'))

// OpenAPI 3.1 Security Scheme Object fixed fields per type; x- extensions are always allowed.
const securitySchemeFields: Record<string, string[]> = {
  apiKey: ['type', 'description', 'name', 'in'],
  http: ['type', 'description', 'scheme', 'bearerFormat'],
  oauth2: ['type', 'description', 'flows'],
  openIdConnect: ['type', 'description', 'openIdConnectUrl'],
  mutualTLS: ['type', 'description'],
}

describe('API-01: Security Scheme Objects are valid OpenAPI 3.1', () => {
  it.each(names)('%s uses only fields defined for its scheme type', (name) => {
    const schemes = load(name).components.securitySchemes ?? {}
    for (const [key, scheme] of Object.entries(schemes)) {
      const allowed = securitySchemeFields[String(scheme.type)]
      expect(allowed, `${name} ${key}`).toBeDefined()
      expect(Object.keys(scheme).filter((field) => !allowed.includes(field) && !field.startsWith('x-')), `${name} ${key}`).toEqual([])
    }
    const legacy = schemes.legacyApiKeyAuth
    if (legacy) expect(legacy).toMatchObject({ type: 'apiKey', in: 'header', name: 'x-api-key', 'x-deprecated': true })
  })
})
