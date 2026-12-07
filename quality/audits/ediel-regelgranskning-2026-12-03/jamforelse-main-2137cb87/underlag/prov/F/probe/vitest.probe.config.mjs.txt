import path from 'node:path'
export default {
  root: '<WT>',
  resolve: { alias: [{ find: '@', replacement: '<WT>' }] },
  test: { environment: 'node', globals: true, include: ['<JMF>/F/probe/p5.probe.ts'] },
}
