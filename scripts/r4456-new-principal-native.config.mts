import config from '../vitest.config'
export default {
  ...config,
  test: { ...config.test, include: ['scripts/r4456-new-principal-native.test.ts'] },
}
