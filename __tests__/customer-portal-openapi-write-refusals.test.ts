// P5 (API-58/59/65/67/68/70/71/73): the unpublished documentation release
// 2026-12-01.2 documents the customer write refusals the routes return.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const file = process.env.P5_OPENAPI_FILE ?? 'docs/openapi/releases/2026-12-01.2/customer-portal-v1.json'
const spec = JSON.parse(readFileSync(file, 'utf8')) as Json
const current = readFileSync('docs/openapi/customer-portal-v1.json', 'utf8')
const latest = readFileSync('docs/openapi/releases/2026-12-22.1/customer-portal-v1.json', 'utf8')
const op = (path: string) => spec.paths[path].post as Json

describe('customer-portal 2026-12-01.2 write refusals', () => {
  it('is frozen as 2026-12-01.2 and the current document is the latest artifact, byte for byte', () => {
    expect(spec.info.version).toBe('2026-12-01.2')
    // 2026-12-07.1 (BILLNEG01.04) adds CustomerInvoice credit fields and 2026-12-10.1 corrects the
    // client x-request-id parameter; 2026-12-19.1 documents the invoice amount to pay and 2026-12-22.1 notice_days; current = latest release.
    expect(latest).toBe(current)
  })
  it('keeps the write refusals in the current document', () => {
    const currentSpec = JSON.parse(current) as Json
    for (const path of ['/api/v1/customer/support/cases', '/api/v1/customer/support/cases/{reference}/messages', '/api/v1/customer/support/cases/{reference}/attachments', '/api/v1/customer/move-out', '/api/v1/customer/notifications/read']) {
      // 2026-12-22.1 adds the refusal of identifiers that name different customers.
      const operation = currentSpec.paths[path].post as Json
      expect(operation.responses['409'].description).toContain('customer_identifier_conflict:')
      operation.responses['409'].description = operation.responses['409'].description.replace(/ customer_identifier_conflict:.*$/, '')
      operation.responses['503'].description = operation.responses['503'].description.replace(/ customer_assertion_configuration_required:.*$/, '')
      expect(operation).toEqual(op(path))
    }
  })
  it('documents the support quotas with Retry-After', () => {
    for (const path of ['/api/v1/customer/support/cases', '/api/v1/customer/support/cases/{reference}/messages']) {
      const response = op(path).responses['429']
      expect(response.description).toContain('support_quota_exceeded')
      expect(response.headers['Retry-After']).toBeTruthy()
      expect(op(path).responses['422'].description).toContain('support_text_too_long')
    }
    expect(op('/api/v1/customer/support/cases/{reference}/attachments').responses['429'].description).toContain('attachment_quota_exceeded')
    expect(op('/api/v1/customer/support/cases/{reference}/attachments').responses['503'].description).toContain('attachment_unavailable')
  })
  it('documents the move-out object and identity checks and the notification set', () => {
    expect(op('/api/v1/customer/move-out').responses['400'].description).toContain('invalid_json_object')
    expect(op('/api/v1/customer/move-out').responses['403'].description).toContain('authenticated_user_reference')
    expect(op('/api/v1/customer/notifications/read').description).toContain('is a set')
  })
})
