export default {
  root: '<JMF>/A',
  resolve: { alias: [{ find: '@', replacement: '<WT>' }] },
  server: { fs: { allow: ['<WT>', '<JMF>/A'] } },
  test: { globals: true, environment: 'node', include: ['probe/**/*.test.ts'], setupFiles: ['<WT>/__tests__/setup.ts'] },
}
