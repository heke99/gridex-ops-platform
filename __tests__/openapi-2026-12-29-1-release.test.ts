import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import website from '@/docs/openapi/website-integration-v1.json'
import { API_DOCUMENTATION_VERSION, WEBSITE_INTEGRATION_CONTRACT_VERSION } from '@/lib/integrations/websiteIntegrationContract'

const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema(document: unknown, value: unknown, schema: unknown): string[]
}
const schemas = website.components.schemas
const offer = schemas.WebsiteLegalBundle.properties.order_terms
const answer = schemas.CustomerApplicationRequest.properties.consents.properties.order_confirmation
const version = 'payment_obligation_v1'
const sha256 = 'a'.repeat(64)
const payment = { version, accepted: true }

it('retains the wire revision and publishes four immutable artifacts', () => {
  expect(API_DOCUMENTATION_VERSION).toBe('2027-01-01.3')
  expect(WEBSITE_INTEGRATION_CONTRACT_VERSION).toBe('2026-10-09.1')
  for (const name of ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1']) {
    const current = readFileSync('docs/openapi/' + name + '.json', 'utf8')
    expect(current).toBe(readFileSync('docs/openapi/releases/2027-01-01.3/' + name + '.json', 'utf8'))
    expect(JSON.parse(current).info.version).toBe(API_DOCUMENTATION_VERSION)
  }
})

it('publishes the text, example and opt-in without exposing internal identifiers', () => {
  const receipt = {
    sequence_number: '2', sha256, valid_from: '2027-01-01', created_at: '2027-01-01T10:00:00Z',
    terms_text: 'Exempelvillkor', examples: 'Vid 1 öre får du 0 öre.', optional_payment: 'Jag godkänner betalningen.',
    price_model: { kind: 'quarter_hour', negativePrice: 'pay_negative_spot_only', adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0' },
  }
  const value = { payment_obligation: { version, text: 'Betalningsskyldighet', button: 'Beställ och betala' }, production_receipt_terms: receipt }
  expect(validateSchema(website, value, offer)).toEqual([])
  expect(validateSchema(website, { ...value, production_receipt_terms: { ...receipt, id: 'internal' } }, offer)).not.toEqual([])
  expect(offer.properties.production_receipt_terms.then.required).toEqual(['examples', 'optional_payment'])
})

it('requires payment for the order and keeps the separate negative price decision voluntary', () => {
  const check = (v: unknown) => validateSchema(website, v, answer)
  expect(check({ payment_obligation: payment })).toEqual([])
  for (const accepted of [true, false]) {
    expect(check({ payment_obligation: payment, production_receipt_terms: { sha256, accepted } })).toEqual([])
  }
  for (const payment_obligation of [{ version, accepted: false }, { version: 'expired', accepted: true }, { accepted: true }]) {
    expect(check({ payment_obligation })).not.toEqual([])
  }
  for (const production_receipt_terms of [{ sha256 }, { accepted: true }, { sha256: 'bad', accepted: false }, { sha256, accepted: true, id: 'internal' }]) {
    expect(check({ payment_obligation: payment, production_receipt_terms })).not.toEqual([])
  }
})
