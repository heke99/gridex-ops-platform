// r4456: 15.1. Separate opt-in run against a disposable local PostgreSQL database.
import { defineConfig } from 'vitest/config'
import project from '../vitest.config'

export default defineConfig({ ...project, test: { ...project.test,
  include: ['scripts/r4456-invoice-month-performance.test.ts'], maxWorkers: 1,
} })
