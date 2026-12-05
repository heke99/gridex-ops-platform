import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
// @ts-expect-error plain ESM helper without declarations
import { targetError } from './lib/staging-c1-proof-findings.mjs'

// C1 staging proof only (scripts/staging-c1-proof.mjs). Refuses anything but the
// loopback stack or the approved staging project; never the production project.
const target = String(process.env.GRIDEX_C1_TARGET || '')
if (target !== 'local' && target !== 'staging') throw new Error('c1_target_required')
const refused = targetError(process.env)
if (refused) throw new Error(`c1_target_refused:${refused}`)
process.env.NEXT_PUBLIC_SUPABASE_URL = String(process.env.GRIDEX_E2E_SUPABASE_URL).replace(/\/$/, '')
process.env.SUPABASE_SERVICE_ROLE_KEY = String(process.env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY)
// The scenario uses only the service client. A missing anon key gets a non-key marker so any anon use fails visibly.
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = String(process.env.GRIDEX_E2E_SUPABASE_ANON_KEY || 'c1-proof-anon-key-not-used')

export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: resolve(__dirname, '..') }, { find: /^server-only$/, replacement: resolve(__dirname, '../node_modules/next/dist/compiled/server-only/empty.js') }] },
  test: { environment: 'node', include: ['scripts/staging-c1-proof.scenario.test.ts'], fileParallelism: false, testTimeout: 3_600_000, hookTimeout: 600_000 },
})
