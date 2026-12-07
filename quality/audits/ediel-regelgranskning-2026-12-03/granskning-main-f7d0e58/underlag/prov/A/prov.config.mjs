const G='granskning2/A'
const W='<WT>'
export default {
  root: G,
  resolve: { alias: [{ find: '@', replacement: W }] },
  server: { fs: { allow: [W, G] } },
  test: { globals: true, environment: 'node', include: ['prov/**/*.test.ts'], setupFiles: [W+'/__tests__/setup.ts'], testTimeout: 60000 },
}
