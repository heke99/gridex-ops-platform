// Run from the repository root, followed by npm run api:materialize.
import fs from 'node:fs'
import { writeImmutableOpenApi } from './lib/write-immutable-openapi.cjs'

const previous = '2027-01-01.2'
const version = '2027-01-01.3'
const dir = 'docs/openapi'
const read = file => fs.readFileSync(file, 'utf8')
function addMetering(spec) {
  spec.paths['/api/v1/website/legal-bundle'].get.parameters.push({
    name: 'include_metering_method', in: 'query', required: false, schema: { type: 'boolean', default: false },
    description: 'Request customer-facing metering terms for a consumption agreement. Omit for the original response.'
  })
  const schemas = spec.components.schemas
  schemas.WebsiteMeteringMethod = {
    type: 'object', additionalProperties: false, required: ['code','label','text'],
    properties: {
      code: { type: 'string', enum: ['Z03','Z04'] },
      label: { type: 'string', minLength: 1 },
      text: { type: 'string', minLength: 1, maxLength: 512 }
    }
  }
  const method = { $ref: '#/components/schemas/WebsiteMeteringMethod' }
  Object.assign(schemas.WebsiteLegalBundle.properties, {
    metering_method: { ...method, description: 'Display the returned text immediately above the order button.' },
    metering_method_options: { type: 'array', minItems: 2, maxItems: 2, items: method,
      description: 'When no method is determined by the price, ask the customer to choose. Never preselect an answer.' }
  })
  Object.assign(schemas.CustomerApplicationRequest.properties, {
    requested_metering_method: { type: 'string', enum: ['Z03','Z04'],
      description: 'Submit the displayed method code or the explicit customer choice together with metering_method_text.' },
    metering_method_text: { type: 'string', maxLength: 512,
      description: 'Exact displayed text. Missing or mismatched evidence leaves the method for staff review.' }
  })
}

for (const name of ['website-integration-v1','customer-portal-v1','staff-v1','poa-archive-v1']) {
  const prior = read(`${dir}/releases/${previous}/${name}.json`)
  const spec = JSON.parse(prior.replaceAll(previous,version).replaceAll('202701012','202701013'))
  const paths = {}
  for (const [url, item] of Object.entries(spec.paths)) {
    paths[url] = item
    if (url.startsWith('/api/v1/openapi/' + version + '/')) {
      const oldUrl = url.replace(version, previous)
      paths[oldUrl] = JSON.parse(prior).paths[oldUrl]
    }
  }
  spec.paths = paths
  if (name === 'website-integration-v1') addMetering(spec)
  const current = `${dir}/${name}.json`
  const bytes = JSON.stringify(spec, null, 2) + '\n'
  if (![prior, bytes].includes(read(current))) throw Error('Unexpected edits to ' + current)
  fs.mkdirSync(`${dir}/releases/${version}`, { recursive: true })
  writeImmutableOpenApi(`${dir}/releases/${version}/${name}.json`, bytes)
  fs.writeFileSync(current, bytes)
}
