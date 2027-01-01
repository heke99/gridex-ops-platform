const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const swc = require('@next/swc-linux-x64-gnu')

module.exports = (vitest) => {
  const root = process.cwd()
  const mocks = new Map()
  const original = Module._load
  const mock = (name, factory) => mocks.set(name, factory)
  mock('vitest', () => ({ ...vitest, vi: { ...vitest.vi, mock } }))
  // Only the test's own import-time mocks and the disposable database
  // adapter differ from a normal Node import. No page or business logic is replaced.
  mock('@/__tests__/helpers/fullCanonicalSchemaDatabase', () => ({
    ...require('../../../__tests__/helpers/fullCanonicalSchemaDatabase'),
    createFullCanonicalDatabase: () => require('./database').open(),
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
  require('../../../__tests__/r4456-admin-page-workload.test.ts')
}
