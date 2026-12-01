// API contract package P1: the current OpenAPI documents describe the shipped runtime.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { API_DOCUMENTATION_VERSION } from '@/lib/integrations/websiteIntegrationContract'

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

function operation(name: string, path: string, method: string) {
  const found = load(name).paths[path]?.[method]
  expect(found, `${name} ${method.toUpperCase()} ${path}`).toBeDefined()
  return found!
}

describe('API-05, API-66, API-75, API-87: runtime statuses are published', () => {
  it.each([
    ['website-integration-v1', '/api/v1/website/customer-applications', 'post', ['413', '500']],
    ['website-integration-v1', '/api/v1/website/customer-applications/{application_number}', 'get', ['401', '403', '429', '500']],
    ['website-integration-v1', '/api/v1/website/customer-events', 'post', ['422']],
    ['website-integration-v1', '/api/v1/website/portfolio-prices', 'get', ['500']],
    ['customer-portal-v1', '/api/v1/customer/invoices/{id}', 'get', ['404']],
    ['customer-portal-v1', '/api/v1/customer/profile-update', 'post', ['404', '413']],
    ['customer-portal-v1', '/api/v1/customer/move-out', 'post', ['404', '413']],
    ['customer-portal-v1', '/api/v1/customer/notifications/read', 'post', ['404', '413']],
    ['customer-portal-v1', '/api/v1/customer/sync', 'post', ['404', '413']],
    ['customer-portal-v1', '/api/v1/customer/support/cases', 'post', ['413']],
    ['customer-portal-v1', '/api/v1/customer/support/cases/{reference}/messages', 'post', ['413']],
  ] as const)('%s %s %s declares %j with a body', (name, path, method, statuses) => {
    const responses = operation(name, path, method).responses
    for (const status of statuses) {
      expect(responses[status], `${method} ${path} ${status}`).toBeDefined()
      const response = responses[status].$ref
        ? load(name).components.responses[String(responses[status].$ref).split('/').pop()!]
        : responses[status]
      expect(response.content, `${method} ${path} ${status}`).toBeDefined()
    }
  })

  it.each([
    '/api/v1/customer/support/cases',
    '/api/v1/customer/support/cases/{reference}/messages',
    '/api/v1/customer/support/cases/{reference}/attachments',
  ])('POST %s declares Idempotency-Replayed on 201', (path) => {
    const headers = operation('customer-portal-v1', path, 'post').responses['201'].headers as Record<string, Json>
    expect(headers['Idempotency-Replayed']).toMatchObject({ schema: { type: 'string', enum: ['true', 'false'] } })
  })
})

function parameterNames(name: string, op: Operation) {
  const document = load(name)
  return (op.parameters ?? []).map((parameter) => {
    const resolved = parameter.$ref
      ? document.components.parameters[String(parameter.$ref).split('/').pop()!]
      : parameter
    return `${resolved.in}:${resolved.name}`
  })
}

describe('API-16, API-17: query options read by the routes are declared', () => {
  it.each(['contracts', 'documents', 'events', 'invoices', 'legal-acceptances', 'metering-values', 'notifications', 'powers-of-attorney', 'sites'])(
    'GET /api/v1/customer/%s declares limit and cursor',
    (resource) => {
      const names = parameterNames('customer-portal-v1', operation('customer-portal-v1', `/api/v1/customer/${resource}`, 'get'))
      expect(names).toEqual(expect.arrayContaining(['query:limit', 'query:cursor']))
      if (resource === 'metering-values') expect(names).toEqual(expect.arrayContaining(['query:from', 'query:to', 'query:facility_id']))
    },
  )

  it.each(['get', 'post'])('%s portal-bundle declares the response-size options', (method) => {
    const names = parameterNames('customer-portal-v1', operation('customer-portal-v1', '/api/v1/customer/portal-bundle', method))
    expect(names).toEqual(expect.arrayContaining(
      ['query:summary', 'query:include', 'query:metering_values_limit', 'query:documents_limit', 'query:events_limit'],
    ))
  })
})

describe('API-15: version headers follow the published revision', () => {
  const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
    validateSchema: (document: unknown, value: unknown, schema: unknown) => string[]
  }
  const routes: Record<string, () => Promise<{ GET: (request: NextRequest) => Promise<Response> | Response }>> = {
    '/api/v1/openapi/website-integration-v1.json': () => import('@/app/api/v1/openapi/website-integration-v1.json/route'),
    '/api/v1/openapi/customer-portal-v1.json': () => import('@/app/api/v1/openapi/customer-portal-v1.json/route'),
    '/api/v1/openapi/staff-v1.json': () => import('@/app/api/v1/openapi/staff-v1.json/route'),
  }
  const aliases = names.flatMap((name) =>
    Object.keys(routes).filter((path) => load(name).paths[path]).map((path) => [name, path] as const))

  it.each(aliases)('%s describes the served X-Gridex-Contract-Version of %s for 200 and 304', async (name, path) => {
    const response = await (await routes[path]()).GET(new NextRequest(`https://synthetic.example${path}`))
    const served = response.headers.get('x-gridex-contract-version')
    expect(served).toBe((await response.json()).info.version)
    for (const status of ['200', '304']) {
      const header = (operation(name, path, 'get').responses[status].headers as Record<string, Json>)['X-Gridex-Contract-Version']
      expect(validateSchema(load(name), served, header.schema), `${status}`).toEqual([])
      expect(validateSchema(load(name), '2099-01-01.1', header.schema), `${status} future revision`).toEqual([])
    }
  })

  it.each(names)('%s GridexDocumentationVersion accepts the served and later revisions', (name) => {
    const header = load(name).components.headers.GridexDocumentationVersion
    expect(validateSchema(load(name), API_DOCUMENTATION_VERSION, header.schema)).toEqual([])
    expect(validateSchema(load(name), '2099-01-01.1', header.schema)).toEqual([])
    expect(validateSchema(load(name), 'not-a-revision', header.schema)).not.toEqual([])
  })
})
