#!/usr/bin/env node
// Run from the repository root, followed by npm run api:materialize.
// The staged agreement documents were never published as routes. Keep all earlier published URLs.
import fs from 'node:fs'
import { writeImmutableOpenApi } from './lib/write-immutable-openapi.cjs'
import { prepareNoticeDays } from './prepare-notice-days-openapi.mjs'
import { releaseManifestSchemas, documentVersionedOpenApiHeaders } from './lib/openapi-release-schemas.cjs'

const version = '2027-01-01.2'
const published = '2026-12-29.1'
const staged = '2027-01-01.1'
const names = ['website-integration-v1', 'customer-portal-v1', 'staff-v1', 'poa-archive-v1']
const directory = 'docs/openapi'
const pinned = (revision, name) => `${directory}/releases/${revision}/${name}.json`
const read = file => fs.readFileSync(file, 'utf8')
const compact = value => value.replace(/\D/g, '')

function prepare(name) {
  const previous = name === 'staff-v1' ? published : staged
  const spec = JSON.parse(read(pinned(previous, name)))
  if (spec.info.version !== previous) throw new Error('Wrong source for ' + name)
  spec.info.version = version
  if (spec['x-gridex-release-version'] !== undefined) {
    if (spec['x-gridex-release-version'] !== previous) throw new Error('Wrong revision for ' + name)
    spec['x-gridex-release-version'] = version
  }
  const paths = {}
  for (const [url, item] of Object.entries(spec.paths)) {
    if (url.startsWith('/api/v1/openapi/' + previous + '/')) {
      const updated = structuredClone(item)
      for (const operation of Object.values(updated)) {
        for (const key of ['summary', 'description']) {
          if (typeof operation?.[key] === 'string') operation[key] = operation[key].replaceAll(previous, version)
        }
        if (operation?.operationId) operation.operationId = operation.operationId.replace(compact(previous), compact(version))
      }
      paths[url.replace(previous, version)] = updated
      if (previous === staged) continue
    }
    paths[url] = item
  }
  spec.paths = paths
  if (!paths[`/api/v1/openapi/${version}/${name}.json`]?.get) throw new Error('Missing document route for ' + name)
  if (name !== 'poa-archive-v1') {
    Object.assign(spec.components.schemas, releaseManifestSchemas(version, '2026-10-02.3', {
      includeStaff: true, runtimeVersion: '2026-10-09.1',
    }))
  }
  documentVersionedOpenApiHeaders(spec)
  return spec
}

const specs = names.map(prepare)
prepareNoticeDays(specs[0], specs[1])
const outputs = specs.map((spec, i) => {
  const name = names[i]
  const current = `${directory}/${name}.json`
  const file = pinned(version, name)
  const bytes = JSON.stringify(spec, null, 2) + '\n'
  try {
    if (read(file) !== bytes) throw new Error('Immutable document differs at ' + file)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (![read(pinned(published, name)), bytes].includes(read(current))) throw new Error('Unexpected edits to ' + current)
  return { name, current, file, bytes }
})
for (const { name, file, bytes } of outputs) {
  // The standalone archive is outside the three-document release manifest.
  if (name === 'poa-archive-v1') {
    fs.mkdirSync(`${directory}/releases/${version}`, { recursive: true })
    writeImmutableOpenApi(file, bytes)
  }
}
for (const { current, bytes } of outputs) fs.writeFileSync(current, bytes)
