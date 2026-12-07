export default {
  root: '<WT>',
  resolve: { alias: [{ find: '@', replacement: '<WT>' }] },
  server: { fs: { allow: ['/tmp'] } },
  test: { environment: 'node', globals: true, include: [process.env.PROBE], setupFiles: ['__tests__/setup.ts'] },
}
