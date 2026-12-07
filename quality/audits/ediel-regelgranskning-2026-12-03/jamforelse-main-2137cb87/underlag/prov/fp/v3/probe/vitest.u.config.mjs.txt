export default {
  root: '<WT>',
  resolve: { alias: [{ find: '@', replacement: '<WT>' }] },
  test: { environment: 'node', globals: true, setupFiles: ['<WT>/__tests__/setup.ts'], include: ['<JMF>/fp/v3/probe/u1.probe.ts'] },
}
