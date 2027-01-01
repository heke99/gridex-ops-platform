import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import website from '@/docs/openapi/website-integration-v1.json'

const { validateSchema } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateSchema: (document: unknown, value: unknown, schema: unknown, location?: string) => string[]
}

const scope = { $ref: '#/components/schemas/PowerOfAttorneyInput/properties/scope' }

describe('contract-test schema validator (API-23)', () => {
  it('requires the published power-of-attorney scope to contain supplier_switch', () => {
    expect(validateSchema(website, ['supplier_switch', 'facility_information_lookup'], scope)).toEqual([])
    expect(validateSchema(website, ['facility_information_lookup'], scope)).not.toEqual([])
  })

  it('enforces minContains and maxContains', () => {
    const schema = { type: 'array', contains: { const: 'a' }, minContains: 2, maxContains: 2 }
    expect(validateSchema({}, ['a', 'b', 'a'], schema)).toEqual([])
    expect(validateSchema({}, ['a', 'b'], schema)).not.toEqual([])
    expect(validateSchema({}, ['a', 'a', 'a'], schema)).not.toEqual([])
    expect(validateSchema({}, ['b'], { type: 'array', contains: { const: 'a' }, minContains: 0 })).toEqual([])
  })

  it('rejects a value that matches more than one oneOf branch but keeps anyOf permissive', () => {
    const branches = [{ type: 'object', required: ['a'] }, { type: 'object', required: ['b'] }]
    expect(validateSchema({}, { a: 1 }, { oneOf: branches })).toEqual([])
    expect(validateSchema({}, { a: 1, b: 2 }, { oneOf: branches })).not.toEqual([])
    expect(validateSchema({}, {}, { oneOf: branches })).not.toEqual([])
    expect(validateSchema({}, { a: 1, b: 2 }, { anyOf: branches })).toEqual([])
  })

  it('rejects impossible calendar dates', () => {
    const schema = { type: 'string', format: 'date' }
    expect(validateSchema({}, '2024-02-29', schema)).toEqual([])
    expect(validateSchema({}, '2026-02-30', schema)).not.toEqual([])
    expect(validateSchema({}, '2026-13-01', schema)).not.toEqual([])
    expect(validateSchema({}, '2026-04-31', schema)).not.toEqual([])
  })
})

it.each(['allOf', 'oneOf', 'anyOf'])('checks sibling constraints with %s', keyword => {
  const schema = {
    type: 'object', additionalProperties: false, required: ['name'],
    properties: { name: { type: 'string' } }, [keyword]: [{ type: 'object' }],
  }
  expect(validateSchema({}, { name: 'ok' }, schema)).toEqual([])
  for (const row of [{}, { name: 7 }, { name: 'ok', extra: 1 }]) {
    expect(validateSchema({}, row, schema)).not.toEqual([])
  }
})

it('checks then, else and not without requiring the conditional field', () => {
  const schema = { if: { required: ['accept'] }, then: { required: ['version'] }, else: { not: { required: ['version'] } } }
  expect(validateSchema({}, {}, schema)).toEqual([])
  expect(validateSchema({}, { accept: true, version: 1 }, schema)).toEqual([])
  expect(validateSchema({}, { accept: true }, schema)).not.toEqual([])
  expect(validateSchema({}, { version: 1 }, schema)).not.toEqual([])
  expect(validateSchema({}, true, { if: true, then: false })).not.toEqual([])
})
