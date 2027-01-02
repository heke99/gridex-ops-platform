// Generated test configuration for quality-playbook executable tests.
import path from 'node:path'
import { defineConfig } from 'vitest/config'

const projectRoot = path.resolve(__dirname, '..')

export default defineConfig({
  resolve: {
    alias: [
      {
        find: '@',
        replacement: projectRoot,
      },
    ],
  },
  test: {
    environment: 'node',
    include: ['quality/**/*.test.ts'],
    // Archived audit evidence reproduces findings as they were before their
    // fixes; the permanent regressions live under __tests__/.
    // De två mätningarna kräver en egen lokal databas och körs med sina run.sh och vite.config.ts.
    exclude: ['quality/audits/**/evidence/**', '**/node_modules/**',
      'quality/vaga-20270109/cron/load.test.ts', 'quality/vaga-20270111/screens/screens.test.ts'],
    setupFiles: [path.join(projectRoot, '__tests__/setup.ts')],
  },
})
