import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vitest/config'
import { BalancedSequencer } from './scripts/lib/balanced-sequencer'
import { VitestFileReceiptReporter } from './scripts/lib/vitest-file-receipt'

const coverageBaseline = JSON.parse(
  fs.readFileSync(new URL('./config/coverage-baseline.json', import.meta.url), 'utf8'),
) as {
  statements: number
  branches: number
  functions: number
  lines: number
}

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@',
        replacement: path.resolve(__dirname, '.'),
      },
    ],
  },
  test: {
    environment: 'node',
    ...((process.env.CI === 'true' || process.env.CI === '1') && {
      reporters: ['default', new VitestFileReceiptReporter()],
    }),
    include: ['__tests__/**/*.test.ts'],
    sequence: { sequencer: BalancedSequencer },
    ...(process.env.GITHUB_ACTIONS === 'true' && !process.env.GRIDEX_VITEST_BASE_IMAGE && ['ordinary-unit-part', 'coverage-part', 'language-check'].includes(process.env.GITHUB_JOB ?? '') && {
      globalSetup: ['./scripts/ci-canonical-snapshot.ts'],
    }),
    setupFiles: ['__tests__/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: 'coverage',
      reportOnFailure: true,
      thresholds: {
        statements: coverageBaseline.statements,
        branches: coverageBaseline.branches,
        functions: coverageBaseline.functions,
        lines: coverageBaseline.lines,
      },
    },
  },
})
