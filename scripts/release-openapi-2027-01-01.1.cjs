#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Stage the company signatory documentation before coordinated publication. Keep old documents immutable.
const fs = require('node:fs')
const { releaseManifestSchemas, documentVersionedOpenApiHeaders } = require('./lib/openapi-release-schemas.cjs')

const VERSION = '2027-01-01.1'
const MINIMUM = '2026-10-02.3'
const RUNTIME = '2026-10-09.1'
const PREVIOUS = {
  'website-integration-v1': '2026-12-29.1',
  'customer-portal-v1': '2026-12-29.1',
  'staff-v1': '2026-12-29.1',
  'poa-archive-v1': '2026-12-29.1',
}

const versionPath = (version, name) => `/api/v1/openapi/${version}/${name}.json`
const compactVersion = (version) => version.replace(/\D/g, '')

// Targeted bump: only the document version fields and the new versioned route change. The
// versioned route of VERSION is a copy of the previous revision's route whose summary,
// description and operationId name VERSION; X-Gridex-Contract-Version consts follow from
// documentVersionedOpenApiHeaders and the release manifest consts from releaseManifestSchemas.
// No other occurrence of the previous version string is rewritten.
function bumpRelease(original, previous) {
  if (![previous, VERSION].includes(original.info.version)) throw new Error(`unexpected version ${original.info.version}`)
  if (original.info.version === VERSION) return original
  const spec = structuredClone(original)
  spec.info.version = VERSION
  if (spec['x-gridex-release-version'] !== undefined) {
    if (spec['x-gridex-release-version'] !== previous) throw new Error('unexpected x-gridex-release-version')
    spec['x-gridex-release-version'] = VERSION
  }
  const paths = {}
  for (const [route, item] of Object.entries(original.paths)) {
    const match = /^\/api\/v1\/openapi\/(\d{4}-\d{2}-\d{2}\.\d+)\/([a-z0-9-]+)\.json$/.exec(route)
    if (match?.[1] === previous) {
      const next = structuredClone(item)
      for (const operation of Object.values(next)) {
        if (!operation || typeof operation !== 'object') continue
        for (const key of ['summary', 'description']) {
          if (typeof operation[key] === 'string') operation[key] = operation[key].split(previous).join(VERSION)
        }
        if (typeof operation.operationId === 'string') {
          operation.operationId = operation.operationId.replace(compactVersion(previous), compactVersion(VERSION))
        }
      }
      paths[versionPath(VERSION, match[2])] = next
    }
    paths[route] = spec.paths[route]
  }
  spec.paths = paths
  return spec
}

const name = 'website-integration-v1'
const spec = bumpRelease(JSON.parse(fs.readFileSync(`docs/openapi/releases/${PREVIOUS[name]}/${name}.json`, 'utf8')), PREVIOUS[name])
const { PowerOfAttorneyInput } = spec.components.schemas
PowerOfAttorneyInput.properties.signerRole = {
  type: 'string', minLength: 2, maxLength: 100,
  description: 'For a company or association: the role of the person who signs, for example managing director. signerName is then the person, not the company.',
}
PowerOfAttorneyInput.properties.signerAuthorityConfirmed = {
  type: 'boolean',
  description: 'For a company or association: send true only when the person has actively checked a separate, unchecked box with the exact text "Jag har rätt att skriva under för företaget". Gridex stores the statement with the power of attorney. Without the role and this confirmation, staff must check the signatory first. The electricity company decides whether the statement is enough, and is responsible for that decision.',
}
Object.assign(spec.components.schemas, releaseManifestSchemas(VERSION, MINIMUM, { includeStaff: true, runtimeVersion: RUNTIME }))
documentVersionedOpenApiHeaders(spec)
const dir = `docs/openapi/releases/${VERSION}`
fs.mkdirSync(dir, { recursive: true })
const file = `${dir}/${name}.json`
const content = JSON.stringify(spec, null, 2) + '\n'
if (!fs.existsSync(file)) fs.writeFileSync(file, content, { flag: 'wx' })
else if (fs.readFileSync(file, 'utf8') !== content) throw new Error('Release already exists with different content')
