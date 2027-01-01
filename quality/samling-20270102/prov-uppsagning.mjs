// Kör med webbens TypeScript-laddare från en lokal provkopia av gridex-web.
// Bara den lokala validatorn används. Inga API-anrop görs.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const { validateOpenApiSchema } = await import(pathToFileURL(resolve('lib/ops/validators/openapi.ts')).href)
const website = JSON.parse(readFileSync('docs/openapi/website-integration-v1.json', 'utf8'))
function findOffer(value) {
  if (value?.offer_reference === 'offer_variable_monthly_example' && value.price_options) return value
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const offer = findOffer(child)
      if (offer) return offer
    }
  }
}

const offer = findOffer(website)
assert.ok(offer?.price_options[0], 'Exempel med prisval saknas')
for (const [api, schema, example] of [
  ['website', 'ContractPriceOption', offer.price_options[0]],
  ['website', 'PublicContract', offer],
  ['customer-portal', 'CustomerContract', { contract_reference: 'example', status: 'active' }],
]) {
  const valid = value => validateOpenApiSchema(api, schema, value).valid
  assert.ok(valid(example), schema)
  for (const days of [1, 14, 30, 365, 0, 366, 1.5, '14', null]) {
    const expected = [1, 14, 30, 365].includes(days)
    const row = { ...example, notice_months: 0, notice_days: days }
    assert.equal(valid(row), expected, schema + ' ' + days)
    assert.equal(valid({ ...row, notice_months: 1 }), false)
    assert.equal(valid({ ...row, unknown_field: true }), false)
    if (schema === 'PublicContract') {
      const snapshot = { ...example.pricing_snapshot, notice_days: days, notice_months: null }
      assert.equal(valid({ ...example, pricing_snapshot: snapshot }), expected)
      assert.equal(valid({ ...example, pricing_snapshot: { ...snapshot, notice_months: 1 } }), false)
    }
  }
  console.log(schema, 'OK')
}
