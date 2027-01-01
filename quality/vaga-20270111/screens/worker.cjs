const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')
const Module = process.getBuiltinModule('node:module')
const load = Module.createRequire(__filename)
const swc = load('@next/swc-linux-x64-gnu')

module.exports = (vitest) => {
  const root = process.cwd()
  const mocks = new Map()
  const original = Module._load
  const mock = (name, factory) => mocks.set(name, factory)
  mock('vitest', () => ({ ...vitest, vi: { ...vitest.vi, mock } }))
  // Only the test's own import-time mocks and the disposable database
  // adapter differ from a normal Node import. No page or business logic is replaced.
  mock('@/__tests__/helpers/fullCanonicalSchemaDatabase', () => ({
    ...load('../../../__tests__/helpers/fullCanonicalSchemaDatabase'),
    createFullCanonicalDatabase: () => load('./database').open(),
  }))
  Module._load = function (id, parent, main) {
    if (id.startsWith('.') && parent?.filename && parent.filename !== __filename) {
      const alias = '@/' + path.relative(root, path.resolve(path.dirname(parent.filename), id))
      if (mocks.has(alias)) id = alias
    }
    if (mocks.has(id)) return { __esModule: true, ...mocks.get(id)() }
    return original.call(this, id.startsWith('@/') ? path.join(root, id.slice(2)) : id, parent, main)
  }
  for (const ext of ['.ts', '.tsx']) {
    Module._extensions[ext] = (mod, filename) => {
      const source = fs
        .readFileSync(filename, 'utf8')
        .replaceAll('import.meta.url', JSON.stringify('file://' + filename))
      const options = {
        filename,
        jsc: {
          parser: { syntax: 'typescript', tsx: ext === '.tsx' },
          target: 'es2022',
          transform: { react: { runtime: 'automatic' } },
        },
        module: { type: 'commonjs' },
      }
      mod._compile(swc.transformSync(source, false, Buffer.from(JSON.stringify(options))).code, filename)
    }
  }
  load('../../../__tests__/r4456-admin-page-workload.test.ts')
}
