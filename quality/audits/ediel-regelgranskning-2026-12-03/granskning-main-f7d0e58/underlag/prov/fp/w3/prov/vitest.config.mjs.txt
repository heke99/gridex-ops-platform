const WT='<WT>'
const P='granskning2/fp/w3/prov'
export default {
  root: WT,
  resolve: { alias: [{ find: '@', replacement: WT }] },
  test: { environment: 'node', globals: true, setupFiles: [WT+'/__tests__/setup.ts'], include: [P+'/'+(process.env.PROV||'*')+'.prov.ts'], testTimeout: 120000 },
}
