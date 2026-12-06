const WT='<WT>'
const HERE='<JMF>/fp/v2/probe'
export default {
  root: WT,
  resolve: { alias: [{ find: '@', replacement: WT }] },
  server: { fs: { allow: ['/tmp', '/home/user/gridex-ops-platform/node_modules'] } },
  test: { environment: 'node', globals: true, include: [HERE + '/*.probe.ts'], setupFiles: [WT + '/__tests__/setup.ts'] },
}
