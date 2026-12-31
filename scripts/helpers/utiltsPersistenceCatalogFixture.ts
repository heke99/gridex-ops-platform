import { valueMetering } from './utiltsSeriesStepCatalog'

// Discovery omits only confirmed SQL comments; literals still carry late-bound names.
export function nativeCatalogDiscoverySource(source: string): string {
  const view = source.split(''), word = /[A-Za-z0-9_$\u0080-\uFFFF]/
  const mask = (i: number) => { if (source[i] !== '\r' && source[i] !== '\n') view[i] = ' ' }
  for (let i = 0; i < source.length;) {
    if (source.startsWith('--', i)) { while (i < source.length && !/[\r\n]/.test(source[i])) mask(i++); continue }
    if (source.startsWith('/*', i)) {
      let depth = 1; mask(i++); mask(i++)
      while (i < source.length && depth) {
        if (source.startsWith('/*', i)) { depth++; mask(i++); mask(i++) }
        else if (source.startsWith('*/', i)) { depth--; mask(i++); mask(i++) }
        else mask(i++)
      }
      if (depth) return source
      continue
    }
    if (source[i] === "'" || source[i] === '"') {
      const quote = source[i++], escaped = quote === "'" && /[Ee]/.test(source[i - 2] ?? '') && (i < 3 || !word.test(source[i - 3]))
      let closed = false
      while (i < source.length) {
        if (source[i] === '\\' && quote === "'") { if (!escaped) return source; i += 2; continue }
        if (source[i++] !== quote) continue
        if (source[i] === quote) { i++; continue }
        closed = true; break
      }
      if (!closed) return source
      continue
    }
    if (source[i] === '$' && (i === 0 || !word.test(source[i - 1]))) {
      const tag = /^(?:\$\$|\$[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_\u0080-\uFFFF]*\$)/.exec(source.slice(i))?.[0]
      if (tag) { const end = source.indexOf(tag, i + tag.length); if (end < 0) return source; i = end + tag.length; continue }
    }
    i++
  }
  return view.join('')
}

export const responseActorMigration = '20270103100000_ediel_responses_any_company_status.sql'
export const persistenceCatalogOwners: readonly (readonly [signature: string, migration: string, functionName: string, manifest?: string])[] = [
  ['public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)', '20261001110500_ediel_utilts_current_execution_actor.sql', 'public.gridex_persist_utilts_consumption_v1'],
  ['gridex_utilts_binding.require_execution_actor_v1(uuid,uuid)', responseActorMigration, 'gridex_utilts_binding.require_execution_actor_v1', 'migration-history-manifest.additions.json'],
  ['gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)', '20261001051410_ediel_utilts_persist_reading_followup_owner.sql', 'public.gridex_persist_utilts_consumption_v1'],
  ['gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)', '20261001053437_ediel_utilts_rejected_reference_diagnostic_v3.sql', 'gridex_utilts_binding.persist_consumption_before_precision_v1'],
  ['gridex_utilts_binding.persist_series_v1(uuid,text,uuid,text,jsonb)', '20261001010230_ediel_utilts_lossless_transaction_reference_v2.sql', 'gridex_utilts_binding.persist_series_v1'],
  ['gridex_utilts_binding.persist_series_legacy_v1(uuid,text,uuid,text,jsonb)', '20260928181500_utilts_held_retry_stable_reservation.sql', 'gridex_utilts_binding.persist_series_v1'],
  ['gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)', '20261001010230_ediel_utilts_lossless_transaction_reference_v2.sql', 'gridex_utilts_binding.persist_series_v2'],
  ['public.gridex_persist_utilts_transactions_v1(uuid,text,uuid,text,jsonb)', '20260923135706_ediel_utilts_consumption_binding_v1.sql', 'public.gridex_persist_utilts_transactions_v1'],
  ['gridex_utilts_binding.require_response_execution_actor_v1(uuid,uuid,uuid)', responseActorMigration, 'gridex_utilts_binding.require_response_execution_actor_v1', 'migration-history-manifest.additions.json'],
]

export const scannerCases: [string, string, boolean][] = [
  ['real call', 'PERFORM gridex_utilts_binding.persist_series_v2();', true],
  ['line comment', '-- persist_series_v2\r\nSELECT 1;', false],
  ['line comment EOF', '-- persist_series_v2', false],
  ['nested blocks', '/* outer /* persist_series_v2 */ outer */ SELECT 1;', false],
  ['comment then call', '/* ignored */ SELECT persist_series_v2();', true],
  ['commented name then call', '/* persist_series_v2 */ SELECT persist_series_v2();', true],
  ['nested comment then quoted call', '/* outer /* persist_series_v2 */ outer */ SELECT "persist_series_v2"();', true],
  ['single literal', "EXECUTE '-- persist_series_v2 /* marker */';", true],
  ['doubled single', "EXECUTE 'it''s -- persist_series_v2';", true],
  ['escape single', String.raw`EXECUTE E'it\'s -- persist_series_v2';`, true],
  ['escape backslash', String.raw`EXECUTE e'path\\' || 'persist_series_v2';`, true],
  ['double identifier', 'SELECT "a""--persist_series_v2";', true],
  ['dollar body', 'EXECUTE $$-- persist_series_v2 /* marker */$$;', true],
  ['tagged dollar', 'EXECUTE $body_1$-- persist_series_v2$body_1$;', true],
  ['unicode dollar', 'EXECUTE $å_1$-- persist_series_v2$å_1$;', true],
  ['identifier dollars', 'SELECT foo$tag$; -- persist_series_v2\n', false],
  ['positional parameter', 'SELECT $1; -- persist_series_v2\n', false],
  ['CRLF blocks', '/* persist_series_v2\r\n*/\r\nSELECT 1;', false],
  ['unclosed single', "SELECT 'unterminated -- persist_series_v2", true],
  ['unclosed identifier', 'SELECT "unterminated -- persist_series_v2', true],
  ['unclosed dollar', 'SELECT $body$unterminated -- persist_series_v2', true],
  ['unclosed block', '/* unterminated persist_series_v2', true],
  ['ordinary backslash ambiguity', String.raw`SELECT 'path\' -- persist_series_v2`, true],
]

// 20261003150200 (U-04) rewrites persist_series_v2 by guarded needle/replace.
// Ordered in-place body patches; each one applies to the previous result.
export const persistenceCatalogBodyPatches: Record<string, [string, string][]> = {
  'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)': [
    ['20261003150200_ediel_utilts_late_version_and_err_ack_dispatcher.sql', 'u04'],
    // T3-017: an equal 532/512 version becomes current only when accepted.
    ['20261202060700_utilts_series_current_only_when_accepted.sql', 't3017'],
    // Forward restore: the exact inverse pairs return the pre-T3-017 body.
    ['20261202230000_restore_utilts_series_current_on_equal_version.sql', 't3017r'],
  ],
}

export function createUtiltsPersistenceCatalogFixture() {
  const signatures = persistenceCatalogOwners.map(([signature]) => signature)
  const publicEntry = signatures[0]
  const ownedPersistence = 'gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)'
  const ownedMetering = 'gridex_e66_intake.consume_owned_e66_meter_v1(uuid,uuid,text,integer,uuid,jsonb)'
  const scopedMetering = 'gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])'
  const mixedQualification = 'gridex_e66_intake.commit_mixed_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)'
  const mixedSeal = 'gridex_e66_intake.seal_mixed_billing_multisource_coverage_v1(uuid,uuid,uuid)'
  const separateEnergy = 'gridex_e66_intake.apply_separate_energy_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)'
  const separateWriter = 'apply_separate_energy_v1'
  const durableOwners = [ownedPersistence, ownedMetering]
  const privateE66Owners = [...durableOwners, scopedMetering, valueMetering, mixedQualification, separateEnergy]
  // Each new callsite is paired with the committed migration that defines it.
  const actorCheck = 'require_execution_actor_v1'
  // Takes the received original. Only storing and answering that original may use it.
  const responseActorCheck = 'require_response_execution_actor_v1'
  const writer = 'persist_owned_utilts_v1'
  const meter = 'consume_owned_e66_meter_v1'
  const scopedMeter = 'consume_owned_e66_meter_scoped_v1'
  const valueMeter = 'consume_e66_value_v1'
  const mixedWriter = 'commit_mixed_qualification_v1'
  const mixedQualificationMigration = '20261124152310_qualify_mixed_e66_per_ide.sql'
  const mixedMeteringMigration = '20261124152320_normalize_mixed_e66_per_ide.sql'
  const mixedReplyMigration = '20261124152330_verify_mixed_e66_e73_reply_basis.sql'
  const pointDeliveryMigration = '20270120646001_e66_point_delivery.sql'
  const pointRequestMigration = '20270120652001_e66_request_point_delivery.sql'
  const stuckDeliveryMigration = '20270120653001_e66_stuck_delivery_decisions.sql'
  const seriesOutcomeMigration = '20270120654001_e66_series_outcomes.sql'
  const waitingReplyMigration = '20270120654101_e66_reply_before_use.sql'
  const otherPeriodMigration = '20270120653101_e66_newer_file_other_period.sql'
  const laterCallers = [
    [separateEnergy, '20261219000400_ediel_e66_separate_energy_review.sql', [writer, meter]],
    [ownedMetering, mixedMeteringMigration, scopedMeter],
    [mixedQualification, mixedQualificationMigration, writer],
    [scopedMetering, mixedMeteringMigration, valueMeter],
    ['gridex_e66_metering_stage.consume_mixed_chunk_v1(uuid,text,uuid,uuid,uuid,text,integer,integer)', mixedMeteringMigration, valueMeter],
    ['public.gridex_commit_mixed_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)', mixedQualificationMigration, mixedWriter],
    ['gridex_e66_intake.mixed_billing_admission_v1(uuid,uuid,uuid)', '20261124152402_prepare_mixed_e66_billing_in_test.sql', actorCheck],
    ['gridex_e66_intake.mixed_billing_admission_v2(uuid,uuid,uuid,uuid)', '20261125100112_restore_legacy_mixed_e66_correction_replacement.sql', actorCheck],
    ['gridex_e66_intake.prepare_mixed_billing_v2(uuid,uuid,uuid)', '20261125100110_project_mixed_e66_multisource_billing_underlays.sql', actorCheck],
    ['gridex_e66_intake.read_mixed_e73_coverage_v1(uuid,text,uuid,uuid)', mixedReplyMigration, actorCheck],
    ['gridex_e66_intake.read_mixed_e73_ide_readiness_v1(uuid,text,uuid,uuid,text)', mixedReplyMigration, actorCheck],
    [mixedSeal, '20261125100109_seal_mixed_e66_multisource_billing_coverage.sql', actorCheck],
    ['public.gridex_commit_e66_e50_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', '20261125100106_complete_durable_e66_e50_utilts_err.sql', writer],
    ['public.gridex_commit_e66_e10_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', '20270120601000_e66_unknown_point.sql', writer, 'migration-history-manifest.additions.json'],
    ['public.gridex_commit_e66_unassigned_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', '20270120672001_e66_service_company_series.sql', writer, 'migration-history-manifest.additions.json'],
    ['public.gridex_commit_e66_series_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', '20270120679300_e66_single_series_rejection.sql', writer, 'migration-history-manifest.additions.json'],
    ['public.gridex_read_mixed_e66_billing_readiness_batch_v1(uuid,uuid,uuid,integer,integer)', '20261125100111_read_mixed_e66_billing_readiness_batch.sql', actorCheck],
    ['public.gridex_requalify_planned_move_out_metering_value_v1(uuid,uuid,text,uuid)', '20261125100129_requalify_single_planned_move_out_metering.sql', actorCheck, 'migration-history-manifest.runtime.additions.json'],
    ['public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)', seriesOutcomeMigration, mixedWriter, 'migration-history-manifest.additions.json'],
    ['public.gridex_finish_replaced_e66_v1(uuid,text,uuid,uuid,uuid,uuid)', otherPeriodMigration, meter, 'migration-history-manifest.additions.json'],
  ] as const
  // The stepwise point delivery reaches the producers only through the reviewed callers above.
  // Text, owner, search_path and EXECUTE are still bound for every function of the chain.
  const pointDeliveryOwners = [
    ['public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)', stuckDeliveryMigration],
    ['public.gridex_read_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)', seriesOutcomeMigration],
    ['public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)', seriesOutcomeMigration],
    ['public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text)', stuckDeliveryMigration],
    ['gridex_e66_intake.record_point_replaced_hour_v1(uuid,text,uuid,text,integer,jsonb,uuid)', stuckDeliveryMigration],
    ['gridex_e66_intake.hold_point_delivery_v1(gridex_e66_intake.work,text,uuid,text,uuid)', stuckDeliveryMigration],
    ['gridex_e66_intake.release_point_delivery_hold_v1(gridex_e66_intake.work,text,uuid)', pointDeliveryMigration],
    ['gridex_e66_intake.store_point_chunk_v1(uuid,text,uuid,uuid,uuid,text)', stuckDeliveryMigration],
    ['gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)', pointRequestMigration],
    ['gridex_e66_intake.close_delivery_failure_v1()', stuckDeliveryMigration],
    ['gridex_e66_intake.point_request_v1(uuid)', pointRequestMigration],
    ['gridex_e66_intake.bind_point_request_v1(gridex_e66_intake.work,ediel_messages,uuid,jsonb)', pointRequestMigration],
    ['gridex_e66_intake.point_request_stored_v1(uuid,uuid)', pointRequestMigration],
    ['gridex_e66_intake.sync_point_request_v1(gridex_e66_intake.work,uuid)', pointRequestMigration],
    ['public.gridex_drain_sealed_e66_request_v1(uuid,text,uuid,uuid)', stuckDeliveryMigration],
    ['gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)', otherPeriodMigration],
    ['public.gridex_decide_stuck_e66_v1(uuid,uuid,text,uuid,text,text)', stuckDeliveryMigration],
    ['public.gridex_list_stuck_e66_v1(uuid,uuid)', stuckDeliveryMigration],
    ['gridex_e66_intake.newer_value_v1(uuid,text,uuid,meter_reading_series,text)', stuckDeliveryMigration],
    ['gridex_e66_intake.count_delivery_failure_v1(gridex_e66_intake.work,uuid,text)', stuckDeliveryMigration],
    ['gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text)', stuckDeliveryMigration],
    ['gridex_e66_intake.resolve_delivery_failure_v1(gridex_e66_intake.work)', stuckDeliveryMigration],
    ['gridex_e66_intake.close_reply_failure_v1()', stuckDeliveryMigration],
    ['gridex_e66_intake.point_rejection_v1(uuid,text)', seriesOutcomeMigration],
    ['gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb)', seriesOutcomeMigration],
    ['gridex_e66_intake.report_rejected_reply_series_v1(gridex_e66_intake.work)', seriesOutcomeMigration],
    ['gridex_e66_intake.reply_transport_covers_v1(ediel_messages)', seriesOutcomeMigration],
    ['gridex_e66_intake.reply_transport_drafts_v1(text)', seriesOutcomeMigration],
    ['public.gridex_finish_e66_technical_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,uuid)', seriesOutcomeMigration],
    ['public.gridex_pending_e66_replies_v1(text,uuid[],uuid,uuid,integer)', seriesOutcomeMigration],
    ['public.gridex_e66_without_contrl_v1(text,uuid[],uuid,uuid,integer)', seriesOutcomeMigration],
    ['public.gridex_note_e66_request_deviation_v1(uuid,text,uuid,uuid,uuid,uuid,text)', seriesOutcomeMigration],
    ['public.gridex_record_e66_reply_transport_v1(uuid,uuid,uuid,text)', seriesOutcomeMigration],
    ['public.gridex_e66_reply_may_queue_v1(uuid,uuid)', seriesOutcomeMigration],
    ['public.gridex_count_old_e66_reply_drafts_v1(uuid)', seriesOutcomeMigration],
    ['public.gridex_hold_e66_outside_steps_v1(uuid,uuid,uuid)', seriesOutcomeMigration],
    ['gridex_e66_intake.point_rejection_answered_v1(uuid,text,ediel_ack_transaction_results,ediel_messages)', seriesOutcomeMigration],
    ['public.gridex_set_e66_stop_v1(text,uuid[],uuid,uuid,boolean)', seriesOutcomeMigration],
    ['gridex_e66_intake.rejected_series_v1(uuid,uuid)', waitingReplyMigration],
    ['gridex_e66_intake.receive_before_use_v1(gridex_e66_intake.work,text,text,uuid)', waitingReplyMigration],
    ['gridex_e66_intake.received_before_use_v1(uuid,text,uuid,text,text,text)', waitingReplyMigration],
    ['gridex_e66_intake.stuck_reply_v1(uuid,uuid,text,text)', waitingReplyMigration],
    ['gridex_e66_intake.decided_rejection_facet_v1(ediel_messages,jsonb)', waitingReplyMigration],
    ['public.gridex_e66_waiting_replies_v1(text,uuid[],uuid,uuid,integer)', waitingReplyMigration],
    ['public.gridex_reject_stuck_e66_v1(uuid,uuid,text,uuid,text,text)', waitingReplyMigration],
  ] as const
  // Existing owners that the same migration patches in place, with exact replacements.
  const pointRequestPatches = [
    mixedQualification,
    'gridex_e66_metering_stage.consume_mixed_chunk_v1(uuid,text,uuid,uuid,uuid,text,integer,integer)',
    'gridex_e66_metering_stage.seal_mixed_normalization_v1(uuid,text,uuid,uuid,uuid,text)',
    'public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)',
  ]
  // Owners that the series outcomes patch in place, after the patches above.
  const seriesOutcomePatches: string[] = [mixedQualification, 'gridex_e66_intake.bind_point_request_v1(gridex_e66_intake.work,ediel_messages,uuid,jsonb)']
  const serviceEntries = new Set<string>([publicEntry, ...[...laterCallers, ...pointDeliveryOwners]
    .map(([signature]) => signature).filter(signature => signature.startsWith('public.'))])
  const baselineOwners = new Set<string>(signatures)
  const allowed = new Set<string>([...signatures, ...durableOwners, ...laterCallers.map(([signature]) => signature),
    ...pointDeliveryOwners.map(([signature]) => signature)])
  const privateOwners = [...signatures.filter(signature => signature.startsWith('gridex_utilts_binding.')), ...privateE66Owners]
  // Keep actor checks and persistence calls explicit for every reviewed E66 caller.
  const reviewedE66Calls = new Map<string, string[]>([
    [publicEntry, [responseActorCheck, writer]],
    [valueMetering, [responseActorCheck]],
    [ownedPersistence, ['persist_consumption_before_actor_v1', responseActorCheck]],
    ['gridex_e66_intake.require_dispatch_scope(uuid,text,uuid,uuid)', [responseActorCheck]],
    ['gridex_e66_request_retry.require_terminal_lease(uuid,text,uuid,uuid,uuid,uuid)', [actorCheck]],
    ['public.gridex_claim_e66_terminal_handoff_v1(uuid,text,uuid,uuid)', [actorCheck]],
    ['public.gridex_discover_e66_terminal_handoff_v1(uuid,text,uuid,uuid)', [actorCheck]],
    ['public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)', [actorCheck]],
    ['public.gridex_commit_e66_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', [writer, separateWriter]],
    ['public.gridex_commit_e66_matched_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb,jsonb)', [writer]],
    ['public.gridex_commit_e66_registration_rejection_v1(uuid,text,uuid,uuid,uuid,uuid,jsonb)', [writer]],
    // 20270120679381 checks the stored series once per step and then calls the writer of one value, as consume_mixed_chunk_v1 does.
    ['public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)', [valueMeter]],
    ['public.gridex_consume_utilts_metering_v1(uuid,uuid,text,integer,uuid,jsonb)', [meter]],
    ...laterCallers.map(([signature, , callee]): [string, string[]] => [signature, typeof callee === 'string' ? [callee] : [...callee]]),
  ])
  return {
    signatures, publicEntry, ownedPersistence, ownedMetering, scopedMetering, mixedQualification, mixedSeal, durableOwners, privateE66Owners,
    laterCallers, pointDeliveryOwners, pointRequestPatches, seriesOutcomePatches, serviceEntries, baselineOwners, allowed, privateOwners, reviewedE66Calls,
    durableProducerNames: [writer, meter, scopedMeter, valueMeter, mixedWriter, separateWriter],
  }
}

// Reviewed predecessor of every owner that these migrations patch in place: the migration's own guard and the SHA-256 of that body.
export const reviewedPredecessors: Record<string, Record<string, readonly [guard: string, sha256: string]>> = {
  '20270120678001_e66_answers_per_series.sql': {
    'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)':
      ['aa5c7da7e4954b8f16c888080a303bd8', 'e40982657d6471bfdfb9ae4ab8e79fc33db647dc08e382f7f14a2cbea5bd9f40'],
    'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)':
      ['c1dc47fd11b75d744835c693fa0e16f1', '3f5fe3cff704ae545dcf1f798e3302a241eee747f6ad8f92eb31094fbb9ab36f'],
    'gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])':
      ['40ba2440adbe593006b2cbf74f7fa0db', '9db0d1097be976d7e335d3f781376e3215760ef5f29705eaabd21932164fdb87'],
    'gridex_e66_metering_stage.consume_mixed_chunk_v1(uuid,text,uuid,uuid,uuid,text,integer,integer)':
      ['28b958a259e722ae1a1831ff43373a60', 'b22272f2675c8444b337cbf181fb14752e225c2b9d134a49a36d3cbe62bd085a'],
    'gridex_e66_metering_stage.seal_mixed_normalization_v1(uuid,text,uuid,uuid,uuid,text)':
      ['752a2622a1c52ded6ce10ec9c045e874', '951050f4a265b96d7ac233d0f28f57b0f188779776e477edbbe0d497feea7db5'],
    'gridex_e66_intake.store_point_chunk_v1(uuid,text,uuid,uuid,uuid,text)':
      ['39fc2b45f56c4188cf237e78fdd1e24a', '73f77ac8c22a456f9b069f5364b011ba758c9263154e5e6ac4c4e8938b230cc5'],
    'gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)':
      ['8a588a7e2769a2cb9e345c4bae00f13c', 'a6de51e856c95a1e21040856ef6c7fb9a09c7912ae2b2270eb6d05a04dd3dc03'],
    'public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text)':
      ['4f97bf63d2a5cbcd6c3c48f19f44dd24', '8ad2da8ef9ec1a3551f915e980b6432bed6dd00cd2e7efdfd536e7d29e01a809'],
    'public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)':
      ['4c0350f5ad5c144effb6dd11fb0d7bbd', '63a7586cbf9c4905fd5d91499251649d64031cab931c3b7feec038c7c541f677'],
  },
  '20270120676401_e66_product_not_assigned.sql': {
    'gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb)':
      ['7f5befa2727ac0498e94710a52c9de0d', '4f9448812a858b3242afcfba588c3995aa340c4a2d0f3e42d261b80a504dffd5'],
  },
  '20270120673101_e66_checks_before_lock.sql': {
    'gridex_utilts_binding.persist_consumption_before_precision_v1(uuid,text,uuid,text,text,jsonb)':
      ['f1c31b38a2198df7e7b18e9c02f014eb', '5fcbb1a4b673986a4831d5bb83016392f341e678ed88ffeac93f55113a139692'],
    'gridex_utilts_binding.persist_consumption_before_actor_v1(uuid,text,uuid,text,text,jsonb)':
      ['2780f6cde3bee5e1f7cf58403bb2f9a1', 'ddd00e18c7016d724e6f18fa42b1c7f55c7f96e644b8bc9372f798fa3c95dccb'],
    'gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)':
      ['06246e6268bb280038b26b553efb4c72', 'afd313aca7c2ba1ef5022c766eb2852669042b6fc37c7fd3e8dffeb9624d712f'],
    'public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)':
      ['83a5d8fbd806e718841b368f9a3370fc', '3cb0da34f62bd6aba072aef6607bfa52c02ad8c78f513f60bd18f4433efed679'],
    'public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)':
      ['fe29339cc584530a0d7f08f140883c97', 'd33c2298c88aa75a5f76f0e9c568360f2c2c0d6a95b7905ee6fd754b510e7c49'],
    'gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)':
      ['2ad721a8c75538c94b5cdbe15527a665', 'def0bb5efbbba48753e9b1433742e19a3ed744e77bc7ac998690abe1dd611c0a'],
  },
  '20270120672101_e66_older_file_after_decisions.sql': {
    'gridex_e66_intake.count_delivery_failure_v1(gridex_e66_intake.work,uuid,text)':
      ['29679a4d0392fbc53f06c92122eaf0fb', 'bc87f2aecacab7f71ee3cf5e714bafe778776dff896bb95926ad29841b588bad'],
    'gridex_e66_intake.require_point_rejection_v1(uuid,uuid,jsonb,jsonb)':
      ['5e2effde3501504fb333d1d0cfb9b12c', '4bb38068e0ea02a2764061e930e89557515c6d2dafa31f561feaba9f32588ae6'],
    'gridex_e66_intake.newer_value_v1(uuid,text,uuid,meter_reading_series,text)':
      ['6cb62d7deff7d667f8ffb88c3a214687', 'dbda2d1bcef95149747ad922ab28b6fc5175a6932781a49ec084e5095aa39a97'],
    'public.gridex_list_stuck_e66_v1(uuid,uuid)':
      ['00e3d36b8610eca187d2bebe1efd7ee4', '4d6ffa19387c2c2c58f4cbdfc3968becaeadda16f55f58b94e1b3f821b98f909'],
  },
  '20270120654101_e66_reply_before_use.sql': {
    'public.gridex_list_stuck_e66_v1(uuid,uuid)':
      ['db25a341e75de1748bdc673e023228d5', 'dd67abff8704d53d7ba436b91790841739c1d1566886915ec76037d0e0c25601'],
    'gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])':
      ['ddf400eda57e9ed962c058e582390975', '37abaef5bc878f6212888b68efa87b4776543db294ae9a138bc03683d8b1b91d'],
    'gridex_e66_intake.newer_value_v1(uuid,text,uuid,meter_reading_series,text)':
      ['855ce946538bfbde733d223e393c6300', 'dd6999266e788b3683fa2123cb459605f7921f77cec6d63407a05283d755211f'],
    'public.gridex_decide_stuck_e66_v1(uuid,uuid,text,uuid,text,text)':
      ['d409877e132fbee27f43863252024a42', 'e6ee41f695d7cdfd1b6d35196e016ea09378b7549cfc64f570eb598fe6cb9001'],
    'public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)':
      ['905cb7148ecf7221caf2c02ade116685', 'af141b3d64d88d51be52f1dbc57946a706680b510f66bedf097afeb96437a780'],
  },
}
