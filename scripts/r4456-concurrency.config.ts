import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: { alias: { '@': resolve(__dirname, '..') } },
  test: {
    include: ['scripts/r4456-concurrency.test.ts'],
    testTimeout: 120000,
    hookTimeout: 180000,
    maxWorkers: 1,
  },
})
