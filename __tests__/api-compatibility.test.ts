import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const notificationsPath = '/api/v1/customer/notifications'

function runCompatibilityCheck(
  scenario: 'current' | 'additive' | 'removed-operation' | 'missing-predecessor'
    | 'legacy' | 'open-choices' | 'optional-documents' | 'optional-payment' | 'open-order' | 'missing-price-consent' | 'open-price-consent' | 'automatic-opt-in',
) {
  const preload = String.raw`
    import fs from 'node:fs'
    import { basename, resolve, sep } from 'node:path'

    const scenario = ${JSON.stringify(scenario)}
    const portalPath = resolve('docs/openapi/customer-portal-v1.json')
    const readFile = fs.readFileSync
    if (scenario === 'missing-predecessor') {
      const exists = fs.existsSync
      const releases = resolve('docs/openapi/releases') + sep
      let masked = false
      fs.existsSync = (file) => {
        if (!masked && typeof file === 'string'
          && resolve(file).startsWith(releases) && basename(file) === 'customer-portal-v1.json') {
          masked = true
          return false
        }
        return exists(file)
      }
    }
    fs.readFileSync = (file, ...args) => {
      if (typeof file !== 'string') return readFile(file, ...args)
      const absolute = resolve(file)
      const content = readFile(file, ...args)
      if (absolute === resolve('docs/openapi/website-integration-v1.json')) {
        const document = JSON.parse(content)
        const application = document.components.schemas.CustomerApplicationRequest
        const choices = application.properties.consents
        if (scenario === 'legacy') choices.properties.terms = { type: 'boolean' }
        if (scenario === 'open-choices') choices.additionalProperties = true
        if (scenario === 'optional-documents') application.required = application.required.filter(k => k !== 'legal_acceptances')
        if (scenario === 'optional-payment') choices.properties.order_confirmation.required = []
        if (scenario === 'automatic-opt-in') {
          choices.properties.order_confirmation.properties.production_receipt_terms.properties.accepted.default = true
        }
        if (scenario === 'open-order') choices.properties.order_confirmation.additionalProperties = true
        if (scenario === 'missing-price-consent') delete choices.properties.dynamic_price_consent
        if (scenario === 'open-price-consent') choices.properties.dynamic_price_consent.required = ['accepted']
        return JSON.stringify(document)
      }
      if (absolute !== portalPath || scenario === 'current' || scenario === 'missing-predecessor') {
        return content
      }
      const document = JSON.parse(content)
      if (scenario === 'removed-operation') {
        delete document.paths[${JSON.stringify(notificationsPath)}].get
      } else {
        document.paths['/api/v1/customer/additive-fixture'] = {
          get: { responses: { '200': { description: 'Synthetic additional operation' } } },
        }
      }
      return JSON.stringify(document)
    }
  `
  const importUrl = `data:text/javascript;base64,${Buffer.from(preload).toString('base64')}`
  const result = spawnSync(
    process.execPath,
    ['--import', importUrl, 'scripts/check-api-compatibility.cjs'],
    { encoding: 'utf8' },
  )
  expect(result.error).toBeUndefined()
  return result
}

describe('published API operation compatibility', () => {
  it('accepts the current API contracts', () => {
    const result = runCompatibilityCheck('current')
    expect(result.status, result.stderr).toBe(0)
  })

  it('accepts a new operation alongside the published operations', () => {
    const result = runCompatibilityCheck('additive')
    expect(result.status, result.stderr).toBe(0)
  })

  it.each([
    ['legacy', 'legacy consent fallback'],
    ['open-choices', 'legacy consent fallback'],
    ['optional-documents', 'document-bound legal acceptances'],
    ['optional-payment', 'invalid or open checkout choices'],
    ['open-order', 'invalid or open checkout choices'],
    ['missing-price-consent', 'legacy consent fallback'],
    ['open-price-consent', 'invalid or open checkout choices'],
    ['automatic-opt-in', 'invalid or open checkout choices'],
  ] as const)('rejects an invalid checkout contract (%s)', (scenario, reason) => {
    const result = runCompatibilityCheck(scenario)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(reason)
  })

  it('rejects removal of a published HTTP method', () => {
    const result = runCompatibilityCheck('removed-operation')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`removed published operation GET ${notificationsPath}`)
  })

  it('fails when the declared previous artifact is missing', () => {
    const result = runCompatibilityCheck('missing-predecessor')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('customer portal: missing previous published artifact')
  })
})
