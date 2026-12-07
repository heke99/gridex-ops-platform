import path from 'node:path'

const WT = '<WT>'
export default ({
  root: WT,
  resolve: { alias: [{ find: '@', replacement: WT }] },
  server: { fs: { allow: ['/tmp'] } },
  test: { environment: 'node', include: [path.resolve(__dirname, '*.probe.ts')], setupFiles: [WT + '/__tests__/setup.ts'] },
})
