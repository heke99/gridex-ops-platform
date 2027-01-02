// Run from the repository root, followed by npm run api:materialize.
import fs from 'node:fs'
import { writeImmutableOpenApi } from './lib/write-immutable-openapi.cjs'

const previous = '2027-01-01.3'
const version = '2027-01-02.1'
const dir = 'docs/openapi'
const read = file => fs.readFileSync(file, 'utf8')
function addTermination(spec) {
  const operation = structuredClone(spec.paths['/api/v1/customer/move-out'].post)
  operation.operationId = 'postApiV1CustomerTermination'
  operation.summary = 'Preview a notice, confirm the proposed end date or refer an uncertain contract to support'
  operation.description = 'Optional. Requires the active portal account. Preview first. Use a fresh idempotency key for each action and retain it across retries. A changed date requires another preview. Confirmation records a customer notice, not an instruction to disconnect.'
  const scopes = ['customer_contracts.terminate','customer_contracts.read','customer_support.read','customer_support.write']
  operation.security[0].bearerAuth = scopes
  operation['x-required-scopes'] = scopes
  operation.requestBody.content['application/json'].schema = { $ref: '#/components/schemas/CustomerTerminationRequest' }
  operation.responses['403'].description = 'The API client lacks a required permission or the customer account could not be verified.'
  operation.responses['404'].description = 'The account, contract and facility could not be matched.'
  operation.responses['409'].description = 'The proposed end date changed or the operation requires reconciliation. Refresh the preview before submitting a new decision.'
  operation.responses['429'].description = 'Request rate or support case quota exceeded.'
  delete operation.responses['201']
  operation.responses['200'].content['application/json'].schema.properties.data = { $ref: '#/components/schemas/CustomerTerminationReceipt' }
  const ref = {type:'string', pattern:'^[A-Za-z0-9_-]{1,240}$'}
  const date = { type:'string', format:'date' }
  const request = {type:'object',additionalProperties:false,required:['action','contract_reference','facility_reference'],
    properties:{contract_reference:ref,facility_reference:ref,action:{type:'string',enum:['preview','confirm','review']},expected_end_date:date},
    oneOf:[{properties:{action:{const:'confirm'}},required:['expected_end_date']},
      {properties:{action:{enum:['preview','review']}},not:{required:['expected_end_date']}}]}
  const item = properties => ({type:'object',additionalProperties:false,required:Object.keys(properties),properties})
  const receipt = {oneOf:[item({status:{type:'string',enum:['available','confirmed']},end_date:date}),
    item({status:{type:'string',const:'case'},case_reference:{type:'string',pattern:'^support_case_[A-Za-z0-9_-]{32}$'}}),
    item({status:{type:'string',const:'needs_review'}})]}
  Object.assign(spec.components.schemas,{CustomerTerminationRequest:request,CustomerTerminationReceipt:receipt})
  spec.paths['/api/v1/customer/termination']={post:operation}
}

for (const name of ['website-integration-v1','customer-portal-v1','staff-v1','poa-archive-v1']) {
  const prior = read(`${dir}/releases/${previous}/${name}.json`)
  const spec = JSON.parse(prior.replaceAll(previous,version).replaceAll('202701013','202701021'))
  const paths = {}
  for (const [url, item] of Object.entries(spec.paths)) {
    paths[url] = item
    if (url.startsWith('/api/v1/openapi/' + version + '/')) {
      const oldUrl = url.replace(version, previous)
      paths[oldUrl] = JSON.parse(prior).paths[oldUrl]
    }
  }
  spec.paths = paths
  if (name === 'customer-portal-v1') addTermination(spec)
  const current = `${dir}/${name}.json`
  const bytes = JSON.stringify(spec, null, 2) + '\n'
  if (![prior, bytes].includes(read(current))) throw Error('Unexpected edits to ' + current)
  fs.mkdirSync(`${dir}/releases/${version}`, { recursive: true })
  writeImmutableOpenApi(`${dir}/releases/${version}/${name}.json`, bytes)
  fs.writeFileSync(current, bytes)
}
