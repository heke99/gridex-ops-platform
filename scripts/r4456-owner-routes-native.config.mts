import { resolve } from 'node:path'
import base from '../vitest.config'

// Provens databas byts mot en riktig PostgreSQL 17. Resten av provfilerna är oförändrade.
const alias = [{ find: /^@electric-sql\/pglite$/, replacement: resolve(import.meta.dirname, 'helpers/ownerRoutesPglite.ts') }]
const config = {
  ...base,
  resolve: { ...base.resolve, alias: [...alias, ...(Array.isArray(base.resolve?.alias) ? base.resolve.alias
    : Object.entries(base.resolve?.alias ?? {}).map(([find, replacement]) => ({ find, replacement })))] },
  test: { ...base.test, include: ['__tests__/ediel-registry-send-chain.test.ts', '__tests__/ediel-verified-grid-owner-routes.test.ts', '__tests__/ediel-grid-owner-send-approval.test.ts'] },
}
export default config
