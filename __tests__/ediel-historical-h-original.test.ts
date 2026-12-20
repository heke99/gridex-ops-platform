import {createHash} from 'node:crypto'
import {expect, it} from 'vitest'
import {assertHistoricalH} from '../scripts/helpers/ediel-historical-h-original'

const payload = 'test-fixture'
const hash = createHash('sha256').update(payload).digest('hex')
const scope = {companyId:'tenant', actorUserId:'issuer', routeId:'route',switchId:'switch'}
const original = {id:'original', source_operation_id:'switch', company_id:'tenant', created_by:'issuer', communication_route_id:'route',
  environment:'test', direction:'outbound', message_family:'PRODAT', message_code:'Z03',
  receiver_email:'recipient@example.invalid', raw_payload:payload, immutable_payload_hash:hash} as const
const accepted:NonNullable<Parameters<typeof assertHistoricalH>[3]> = {status:'accepted_projection', companyId:'tenant', environment:'test', messageId:'original',
  lane:'generic_journal', frozenRecipient:original.receiver_email,
  providerReceipt:{accepted:[original.receiver_email],rejected:[],messageId:'synthetic',response:null},
  originalHash:hash, authorizesProviderEntry:false, deliveryProven:false, attemptId:'attempt'}

it('requires a scoped, unchanged test original and a previous transport acceptance',()=>{
  expect(()=>assertHistoricalH(scope,original,original,accepted)).not.toThrow()
  expect(()=>assertHistoricalH(scope,original,original,null)).toThrow()
  expect(()=>assertHistoricalH(scope,original,null,accepted)).toThrow()
})
it.each(['id','source_operation_id','company_id','created_by','communication_route_id','environment','direction','message_family',
  'message_code','receiver_email','raw_payload','immutable_payload_hash'])('rejects a changed original %s',field=>{
  const changed={...original,[field]:'other'}
  expect(()=>assertHistoricalH(scope,original,changed,accepted)).toThrow()
  expect(()=>assertHistoricalH(scope,changed,original,accepted)).toThrow()
})
it.each(Object.keys(accepted))('rejects a mismatched acceptance %s',field=>{
  expect(()=>assertHistoricalH(scope,original,original,{...accepted,[field]:null})).toThrow()
})

it('refuses another recipient even for the same switch',()=>{
  expect(()=>assertHistoricalH(scope,original,original,{...accepted,
    providerReceipt:{...accepted.providerReceipt,accepted:['other@example.invalid']}})).toThrow()
})
