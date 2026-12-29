import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'
import { targetError } from './lib/staging-c1-proof-findings.mjs'

const env = process.env
if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_REPOSITORY !== 'heke99/gridex-ops-platform' ||
    env.GITHUB_RUN_ATTEMPT !== '1' || env.GRIDEX_C1_TARGET !== 'staging' ||
    env.GRIDEX_E2E_ALLOW_OUTBOUND !== 'NO' || env.GRIDEX_C1_APP_BASE_URL || targetError(env) ||
    !/^[a-f0-9]{32}$/.test(env.A4_FIXTURE || '') ||
    !/^[a-f0-9]{40}$/.test(env.A4_APPROVED_SHA || '') || env.A4_APPROVED_SHA !== env.GITHUB_SHA ||
    execFileSync('git',['rev-parse','HEAD'],{ encoding:'utf8' }).trim() !== env.GITHUB_SHA ||
    execFileSync('git',['status','--porcelain'],{ encoding:'utf8' }).trim()) {
  throw new Error('A4_STAGING_REQUIRED')
}
env.NEXT_PUBLIC_SUPABASE_URL = env.GRIDEX_E2E_SUPABASE_URL
env.SUPABASE_SERVICE_ROLE_KEY = env.GRIDEX_E2E_SUPABASE_SERVICE_ROLE_KEY
env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anonymous-access-not-used'
export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: resolve(__dirname, '..') },
    { find: /^server-only$/, replacement: resolve(__dirname, '../node_modules/next/dist/compiled/server-only/empty.js') }] },
  test: { environment: 'node', include: ['scripts/staging-customer-to-draft.scenario.test.ts'],
    fileParallelism: false, testTimeout: 360_000, hookTimeout: 120_000 },
})
