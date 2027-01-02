import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['quality/vaga-20270111/screens/screens.test.ts'], setupFiles: ['__tests__/setup.ts'] },
})
