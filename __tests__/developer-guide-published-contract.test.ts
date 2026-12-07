import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import CustomerPortalApiDocumentationPage from '@/app/developers/customer-portal-api/page'
import website from '@/docs/openapi/website-integration-v1.json'
import { buildPublicWebhookPayload } from '@/lib/integrations/webhooks'
import { partnerPublicOpenApi } from '@/lib/partner-api/businessOpenApi'

const { validateSchema, validateResponse } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema: (document: unknown, value: unknown, schema: unknown, location?: string) => string[]
  validateResponse: (document: unknown, path: string, value: unknown, method: string, status: string) => string[]
}

const codeBlocks = vi.hoisted(() => new Map<string, string>())
vi.mock('@/components/developers/CopyCodeBlock', () => ({
  CopyCodeBlock: ({ label, code }: { label: string; code: string }) => {
    codeBlocks.set(label, code)
    return null
  },
}))

const httpMethods = ['get', 'put', 'post', 'delete', 'patch'] as const

function render() {
  codeBlocks.clear()
  return renderToStaticMarkup(CustomerPortalApiDocumentationPage())
}

function body(label: string) {
  const code = codeBlocks.get(label)
  expect(code, label).toBeDefined()
  const start = code!.indexOf('\n\n')
  return JSON.parse(start >= 0 && !code!.trimStart().startsWith('{') ? code!.slice(start + 2) : code!)
}

function headerValue(label: string, header: string) {
  const line = codeBlocks.get(label)!.split('\n').find((entry) => entry.toLowerCase().startsWith(`${header.toLowerCase()}:`))
  return line?.slice(line.indexOf(':') + 1).trim()
}

function tableOperations(markup: string, label: string) {
  const start = markup.indexOf(`aria-label="${label}"`)
  expect(start, label).toBeGreaterThanOrEqual(0)
  const end = markup.indexOf('</ul>', start)
  return [...markup.slice(start, end).matchAll(/aria-label="([A-Z]+) ([^"]+) endpoint"/g)].map(([, method, path]) => `${method} ${path.replaceAll(/\[([^\]]+)\]/g, '{$1}')}`)
}

function specOperations(document: { paths: Record<string, Record<string, unknown>> }) {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    httpMethods.filter((method) => item[method]).map((method) => `${method.toUpperCase()} ${path}`),
  )
}

describe('developer guide matches the published contracts', () => {
  it('API-03: checkout and status examples validate against the published response schemas', () => {
    render()
    expect(validateResponse(website, '/api/v1/website/customer-applications', body('Checkout response example'), 'post', '200')).toEqual([])
    expect(validateResponse(
      website, '/api/v1/website/customer-applications/{application_number}', body('Application status example'), 'get', '200',
    )).toEqual([])
  })

  it('API-04: the status_changed webhook example validates and has the runtime payload shape', () => {
    render()
    const event = body('Webhook event example')
    expect(validateSchema(website, event, { $ref: '#/components/schemas/CustomerApplicationStatusChangedWebhook' })).toEqual([])
    expect(headerValue('Webhook event example', 'X-Gridex-Event-ID')).toBe(event.event_id)
    const runtime = buildPublicWebhookPayload({
      id: '00000000-0000-4000-8000-000000000001',
      event_type: 'customer_application.status_changed',
      occurred_at: event.created_at,
      aggregate_type: 'website_customer_application',
      aggregate_id: '00000000-0000-4000-8000-000000000002',
      subject_customer_id: null,
      payload: { ...event.data, ...event.customer, environment: event.environment },
    } as never, 'synthetic-tenant-reference-000000000000')
    expect(Object.keys(event).sort()).toEqual(Object.keys(runtime).sort())
    expect(Object.keys(event.data).sort()).toEqual(Object.keys(runtime.data).sort())
  })

  it('API-06: the Website table lists only operations of the Website contract', () => {
    const operations = tableOperations(render(), 'Website API endpoints')
    expect(operations.length).toBeGreaterThan(0)
    const published = new Set(specOperations(website as never))
    expect(operations.filter((operation) => !published.has(operation))).toEqual([])
    expect(operations.some((operation) => operation.includes('/api/v1/staff'))).toBe(false)
  })

  it('API-07: the Partner table lists every operation of the served Partner specification', () => {
    const operations = tableOperations(render(), 'Partner API endpoints')
    expect(operations.sort()).toEqual(specOperations(partnerPublicOpenApi as never).sort())
  })

  it('API-13: the copyable webhook subscription body satisfies the published request schema', () => {
    render()
    const subscription = body('Partner webhook subscription example')
    const schema = (partnerPublicOpenApi.paths['/webhook/subscription'] as { post: { requestBody: { content: Record<string, { schema: unknown }> } } })
      .post.requestBody.content['application/json'].schema
    expect(validateSchema(partnerPublicOpenApi, subscription, schema)).toEqual([])
  })
})
