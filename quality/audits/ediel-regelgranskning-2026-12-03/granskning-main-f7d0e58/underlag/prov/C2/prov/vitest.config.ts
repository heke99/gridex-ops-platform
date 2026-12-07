import path from 'node:path'
import { defineConfig } from 'vitest/config'
const WT='<WT>'
export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: WT }] },
  test: { environment: 'node', include: ['__tests__/**/*.test.ts'], setupFiles: [path.join(WT,'__tests__/setup.ts')], testTimeout: 600000 },
})
