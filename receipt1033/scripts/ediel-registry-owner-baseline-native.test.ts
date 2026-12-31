import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { nativeSql } from './helpers/ediel-normal-switch-native-fixture'

it('binds historical roles to the reviewed electricity issuer and keeps registry helpers private', () => {
  const sql = readFileSync('scripts/sql/ediel-registry-owner-baseline.sql', 'utf8')
  expect(nativeSql(sql)).toEqual({
    pgMajor: 17,
    readOnly: true,
    privateFunctions: 13,
    entryPoints: 3,
    xmlCases: 12,
    identityCases: 11,
    roleCases: 14,
  })
})
