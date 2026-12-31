import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

it('beskriver företagsintyget bara i den nya versionen, utan krav på privatpersoner', () => {
  const read = (v: string) => JSON.parse(readFileSync(`docs/openapi/releases/${v}/website-integration-v1.json`, 'utf8'))
  const old = read('2026-12-29.1').components.schemas.PowerOfAttorneyInput
  expect(old.properties.signerRole).toBeUndefined()
  const next = read('2027-01-01.1')
  expect(next.info.version).toBe('2027-01-01.1')
  const schema = next.components.schemas.PowerOfAttorneyInput
  expect(schema.required).toEqual(old.required)
  expect(schema.properties.signerRole).toMatchObject({ type: 'string', minLength: 2, maxLength: 100 })
  expect(schema.properties.signerAuthorityConfirmed.description).toContain('Jag har rätt att skriva under för företaget')
  expect(next.components.schemas.CustomerApplicationRequest.properties.consents.properties.dynamic_price_consent).toBeDefined()
})
