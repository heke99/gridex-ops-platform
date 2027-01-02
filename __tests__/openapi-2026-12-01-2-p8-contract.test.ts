// API-29, API-137 and the API-178 contract variant in documentation release 2026-12-01.2.
import { describe, expect, it } from 'vitest'
import staff from '@/docs/openapi/releases/2026-12-01.2/staff-v1.json'
import customer from '@/docs/openapi/releases/2026-12-01.2/customer-portal-v1.json'
import website from '@/docs/openapi/releases/2026-12-01.2/website-integration-v1.json'
import staffCurrent from '@/docs/openapi/staff-v1.json'
import staffRecent from '@/docs/openapi/releases/2026-12-07.1/staff-v1.json'
import staffDecember from '@/docs/openapi/releases/2026-12-10.1/staff-v1.json'
import staffChristmas from '@/docs/openapi/releases/2026-12-25.1/staff-v1.json'
import staffJanuary from '@/docs/openapi/releases/2027-01-01.2/staff-v1.json'
import staffLatest from '@/docs/openapi/releases/2027-01-02.1/staff-v1.json'
import staffPrior from '@/docs/openapi/releases/2027-01-01.3/staff-v1.json'
import staffYearEnd from '@/docs/openapi/releases/2026-12-29.1/staff-v1.json'

type Response = { headers?: Record<string, unknown>; content?: Record<string, unknown> }
type Spec = { paths: Record<string, Record<string, { responses?: Record<string, Response> }>>; components: Record<string, Record<string, unknown>> }
const FILE_HEADERS = ['X-Gridex-Sha256', 'Content-Disposition', 'X-Content-Type-Options']
const FILE_PATH = '/api/v1/staff/cases/{reference}/attachments/{attachmentReference}/file'

describe('Staff file headers only on the file download (API-29)', () => {
  it.each([['2026-12-01.2', staff], ['2026-12-07.1', staffRecent], ['2026-12-10.1', staffDecember], ['2026-12-25.1', staffChristmas], ['2026-12-29.1', staffYearEnd], ['2027-01-01.2', staffJanuary], ['2027-01-01.3', staffPrior], ['2027-01-02.1', staffLatest]] as const)('declares no file headers on JSON Staff responses (%s)', (_version, document) => {
    const offenders: string[] = []
    for (const [path, item] of Object.entries((document as unknown as Spec).paths)) {
      if (!path.startsWith('/api/v1/staff/')) continue
      for (const [method, operation] of Object.entries(item)) {
        for (const [status, response] of Object.entries(operation.responses ?? {})) {
          if (!response.content?.['application/json']) continue
          for (const header of FILE_HEADERS) if (response.headers?.[header]) offenders.push(`${method} ${path} ${status} ${header}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it.each([['2026-12-01.2', staff], ['2026-12-07.1', staffRecent], ['2026-12-10.1', staffDecember], ['2026-12-25.1', staffChristmas], ['2026-12-29.1', staffYearEnd], ['2027-01-01.2', staffJanuary], ['2027-01-01.3', staffPrior], ['2027-01-02.1', staffLatest]] as const)('declares integrity, disposition, length and CSP on the successful file download (%s)', (_version, document) => {
    const headers = (document as unknown as Spec).paths[FILE_PATH].get.responses!['200'].headers ?? {}
    for (const header of [...FILE_HEADERS, 'Content-Length', 'Content-Security-Policy']) expect(headers).toHaveProperty(header)
  })

  // The current document advances with each documentation release (2026-12-07.1,
  // 2026-12-10.1 and 2026-12-25.1 change only Staff version references); it stays identical to the latest
  // immutable artifact.
  it('keeps the current document identical to the latest (2027-01-02.1) artifact', () => {
    expect(staffCurrent).toEqual(staffLatest)
  })
})

describe('rate-limit unit is documented per client and operation (API-137)', () => {
  it.each([['staff', staff], ['customer', customer], ['website', website]] as const)('%s', (_name, spec) => {
    const description = String(((spec as unknown as Spec).components.headers.RateLimitLimit as { description?: string }).description)
    expect(description).toMatch(/per API client and operation/)
    expect(description).toMatch(/references? in the path do(es)? not create separate limits/)
  })
})

describe('notification read request has no null elements (API-178 variant)', () => {
  it('allows only string references', () => {
    const schema = (customer as unknown as Spec).components.schemas.CustomerNotificationReadRequest as {
      properties: { notification_references: { items: { type: unknown } } }
    }
    expect(schema.properties.notification_references.items.type).toBe('string')
  })
})
