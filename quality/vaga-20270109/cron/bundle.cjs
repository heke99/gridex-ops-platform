/* eslint-disable @typescript-eslint/no-require-imports -- fristående CommonJS-skript */
const { createRequire } = require('node:module')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { build } = createRequire(resolve(process.env.GRIDEX_PG_MODULES, '..', 'package.json'))('esbuild')
const files = [...new Set(JSON.parse(readFileSync('vercel.json', 'utf8')).crons.map((job) => job.path.split('?')[0]))]
const handlers = files.map((path) => JSON.stringify(path) + ':require("./app' + path + '/route.ts").GET')
build({
  stdin: { contents: 'module.exports={' + handlers.join(',') + '}', resolveDir: process.cwd() },
  outfile: process.argv[2],
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  bundle: true,
  tsconfig: 'tsconfig.json',
  banner: { js: 'module.exports = function (require, mocks) {const module = {exports:{}};' },
  footer: { js: 'return module.exports;}' },
  plugins: [
    {
      name: 'cron-test-boundaries',
      setup(builder) {
        builder.onLoad({ filter: /\/lib\/platform\/schemaReadiness\.ts$/ }, () => ({
          contents: 'module.exports=mocks.schema',
        }))
        builder.onLoad({ filter: /\/lib\/email\/providers\/index\.ts$/ }, () => ({
          contents: 'module.exports=mocks.email',
        }))
      },
    },
  ],
}).catch(() => (process.exitCode = 1))
