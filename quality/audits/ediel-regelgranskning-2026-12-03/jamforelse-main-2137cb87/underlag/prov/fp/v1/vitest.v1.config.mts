const WT='<WT>'
export default {
  root: WT,
  resolve: { alias: [{ find: '@', replacement: WT }] },
  test: { environment: 'node', include: ['<JMF>/fp/v1/probe/*.probe.ts'], setupFiles: [WT+'/__tests__/setup.ts'] },
}
