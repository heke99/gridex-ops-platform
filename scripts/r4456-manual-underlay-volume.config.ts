// r4456: 23.1. Local, opt-in measurement, separate from the unit suite.
import { defineConfig } from 'vitest/config'
import project from '../vitest.config'

export default defineConfig({
  ...project,
  test: { ...project.test, include: ['scripts/r4456-manual-underlay-volume.test.ts'], maxWorkers: 1 },
})
