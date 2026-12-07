const WT='<WT>'
const HERE='granskning2/fp/w2/prov'
export default {
  root: HERE,
  resolve: { alias: [{ find: '@', replacement: WT }] },
  server: { fs: { allow: [WT, HERE, '/home/user/gridex-ops-platform/node_modules'] } },
  test: { environment: 'node', globals: true, include: ['*.probe.ts'], setupFiles: [WT + '/__tests__/setup.ts'] },
}
