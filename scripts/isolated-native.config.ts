import {resolve} from 'node:path'
import {defineConfig} from 'vitest/config'

// Isolated native suite: disposable `--network none` Postgres with the
// canonical schema and pending forward migrations applied. No unit fallback.
if (!process.env.GRIDEX_ISOLATED_PG_CONTAINER) throw new Error('isolated_native_container_required')
export default defineConfig({
  resolve: {alias: [{find: '@', replacement: resolve(__dirname, '..')}, {find: /^server-only$/, replacement: resolve(__dirname, '../node_modules/next/dist/compiled/server-only/empty.js')}]},
  test: {environment: 'node', include: ['scripts/ediel-envelope-header-length-native.test.ts', 'scripts/ediel-certificate-lookup-miss-native.test.ts'], testTimeout: 60000, fileParallelism: false},
})
