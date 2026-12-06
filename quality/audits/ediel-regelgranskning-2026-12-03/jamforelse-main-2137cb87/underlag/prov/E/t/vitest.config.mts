import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { alias: [{ find: '@', replacement: '<WT>' }] },
  test: { environment: 'node', include: ['<JMF>/E/t/**/*.e.test.ts'], root: '<JMF>/E/t', setupFiles: ['<WT>/__tests__/setup.ts'] },
})
