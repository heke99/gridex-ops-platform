import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  json: { stringify: true, namedExports: false },
  resolve: { alias: { '@': resolve(__dirname, '../../..') } },
  test: { include: ['quality/vaga-20270109/cron/load.test.ts'], environment: 'node' },
})
