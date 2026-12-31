import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  cacheDir: path.resolve('.cache'),
  resolve: { alias: [
    { find: '@/lib/supabase/service', replacement: path.resolve('./fixtures/noService.ts') },
    { find: '@', replacement: path.resolve('.') },
  ] },
  test: { environment: 'node', include: ['__tests__/**/*.test.ts'], maxWorkers: 1 },
})
