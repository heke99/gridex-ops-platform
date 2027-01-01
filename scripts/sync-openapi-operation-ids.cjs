#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')

const files = process.argv.length > 2 ? process.argv.slice(2) : [
  'docs/openapi/website-integration-v1.json',
  'docs/openapi/customer-portal-v1.json',
  'docs/openapi/staff-v1.json',
]

const registrySource = fs.readFileSync('lib/api/publicRouteRegistry.ts', 'utf8')
const scopeConstants = new Map(
  [...registrySource.matchAll(/const\s+([A-Z0-9_]+)\s*=\s*\[([\s\S]*?)\]\s*as const/g)].map((constant) => [
    constant[1],
    [...constant[2].matchAll(/'([^']+)'/g)].map((item) => item[1]),
  ]),
)

function parseScopeExpression(expression) {
  const scopes = [...expression.matchAll(/'([^']+)'/g)].map((item) => item[1])
  for (const spread of expression.matchAll(/\.\.\.([A-Z0-9_]+)/g)) {
    const expanded = scopeConstants.get(spread[1])
    if (!expanded) throw new Error('Unknown scope constant ' + spread[1] + ' in publicRouteRegistry.ts')
    scopes.push(...expanded)
  }
  return scopes
}
const routePattern = /{ method: '(GET|POST|PATCH)', path: '([^']+)'(?:, publicPath: '([^']+)')?, scopes: \[([^\]]*)\], description: '([^']*)'(?:, idempotencyRequired: true)?, rateLimitClass: '(read|write|expensive)' }/g
const registry = []
let registryMatch
while ((registryMatch = routePattern.exec(registrySource))) {
  const source = registryMatch[0]
  registry.push({
    method: registryMatch[1],
    path: registryMatch[3] ?? registryMatch[2],
    description: registryMatch[5],
    scopes: parseScopeExpression(registryMatch[4]),
    idempotencyRequired: source.includes('idempotencyRequired: true'),
    rateLimitClass: registryMatch[6],
  })
}

function normalizedPath(path) {
  return path.replace(/\[[^\]]+\]|\{[^}]+\}/g, '{}')
}

function operationId(method, path) {
  const suffix = path
    .split('/')
    .filter(Boolean)
    .map((segment) => segment
      .replace(/^\{|\}$/g, '')
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
      .join(''))
    .join('')
  return `${method.toLowerCase()}${suffix}`
}

for (const file of files) {
  const document = JSON.parse(fs.readFileSync(file, 'utf8'))
  const seen = new Set()
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const operation = item[method]
      if (!operation) continue
      const contract = registry.find((route) =>
        route.method === method.toUpperCase() && normalizedPath(route.path) === normalizedPath(path))
      if (!contract) throw new Error(`No registry contract for ${method.toUpperCase()} ${path}`)
      const id = operationId(method, contract.path.replace(/\[([^\]]+)\]/g, '{$1}'))
      if (!/^[A-Za-z][A-Za-z0-9]*$/.test(id) || seen.has(id)) {
        throw new Error(`Invalid or duplicate generated operationId ${id} in ${file}`)
      }
      operation.operationId = id
      operation.summary = contract.description.split('.')[0]
      operation.description = contract.description
      operation['x-required-scopes'] = contract.scopes
      operation['x-scope-mode'] = contract.path === '/api/v1/customer/profile-update'
        ? 'any-per-request; both required when both operations are present'
        : contract.path === '/api/v1/website/legal-bundle'
          ? 'any'
          : 'all'
      operation['x-rate-limit-class'] = contract.rateLimitClass
      operation['x-idempotency-required'] = contract.idempotencyRequired
      operation['x-cache-policy'] = contract.path.includes('/openapi/')
        ? /^\/api\/v1\/openapi\/\d{4}-\d{2}-\d{2}\.\d+\/[a-z0-9-]+\.json$/.test(contract.path) ? 'public-immutable' : 'private-revalidate'
        : 'no-store'
      operation['x-public-id-policy'] = contract.path.includes('/openapi/') ? 'none' : contract.path.startsWith('/api/v1/staff/') ? 'staff-identities-and-opaque-references' : 'opaque-references'
      seen.add(id)
    }
  }
  fs.writeFileSync(file, `${JSON.stringify(document, null, 2)}\n`)
  console.log(`${file}: ${seen.size} operationIds synchronized`)
}
