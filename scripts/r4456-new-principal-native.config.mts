import config from '../vitest.config'
const nativeConfig = {
  ...config,
  test: { ...config.test, include: ['scripts/r4456-new-principal-native.test.ts'] },
}
export default nativeConfig
