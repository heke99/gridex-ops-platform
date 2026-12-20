import {createHash} from 'node:crypto'
import type {EdielMessageRow} from '../../lib/ediel/types'
import type {AcceptedEdielTransportProjection} from '../../lib/ediel/transport/acceptedProjection'

type Scope = {companyId:string; actorUserId:string; routeId:string; switchId:string}
type Original = Pick<EdielMessageRow, 'id'|'source_operation_id'|'company_id'|'created_by'|'communication_route_id'|'environment'|
  'direction'|'message_family'|'message_code'|'receiver_email'|'raw_payload'> & {immutable_payload_hash?:string|null}
type Acceptance = Pick<AcceptedEdielTransportProjection,'status'|'companyId'|'environment'|'messageId'|
  'lane'|'providerReceipt'|'frozenRecipient'|'originalHash'|'authorizesProviderEntry'|'deliveryProven'|'attemptId'>

// Test boundary only. An accepted historical observation never grants a new send.
export function assertHistoricalHScope(scope:Scope, row:Original|null): asserts row is Original {
  if (!row?.id || !scope.companyId || !scope.actorUserId || !scope.routeId || !scope.switchId ||
      row.source_operation_id!==scope.switchId ||
      row.company_id!==scope.companyId || row.created_by!==scope.actorUserId ||
      row.communication_route_id!==scope.routeId || row.environment!=='test' ||
      row.direction!=='outbound' || row.message_family!=='PRODAT' || row.message_code!=='Z03' ||
      row.receiver_email!=='recipient@example.invalid' || !row.raw_payload ||
      createHash('sha256').update(row.raw_payload).digest('hex')!==row.immutable_payload_hash) {
    throw Error('historical_h_fixture_scope_mismatch')
  }
}

export function assertHistoricalH(scope:Scope, prior:Original, current:Original|null, acceptance:Acceptance|null) {
  assertHistoricalHScope(scope,prior)
  assertHistoricalHScope(scope,current)
  if (current.id!==prior.id || current.raw_payload!==prior.raw_payload ||
      acceptance?.status!=='accepted_projection' || !acceptance.attemptId ||
      acceptance.lane!=='generic_journal' || acceptance.frozenRecipient!==current.receiver_email ||
      acceptance.providerReceipt?.accepted?.length!==1 || acceptance.providerReceipt.accepted[0]!==current.receiver_email ||
      acceptance.providerReceipt.rejected?.length!==0 ||
      acceptance.companyId!==scope.companyId || acceptance.environment!=='test' ||
      acceptance.messageId!==current.id || acceptance.originalHash!==current.immutable_payload_hash ||
      acceptance.authorizesProviderEntry!==false || acceptance.deliveryProven!==false) {
    throw Error('historical_h_fixture_acceptance_mismatch')
  }
}
