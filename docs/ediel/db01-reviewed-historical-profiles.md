# DB01 review notes for historical schema versions

These notes were recorded with the original workflow. Each heading gives a section and the line number in commit `1e8c654cb`. All executable checks and expected values stay in the workflow.

## Writers · L686

```text
836f2d95 keeps the 254 writer definitions (9ed25950); only the ACL of
public.ediel_retention_session_actor_v1() (SELECT auth.uid()) adds EXECUTE for the
NOLOGIN gridex_price_series_inspection_reader (20261203050200:109). 800b91b2 (928fc621f)
keeps that closure byte-for-byte; 20261203120000 changes no writer name, body or ACL.
4a4a4050 (P9, 1bfd1119a) only narrows 18 table ACLs (20261204100000) outside the closure.
a6782105 (e9800e044, P11) only adds ten fresh-install legacy tables; writer closure unchanged.
52401c3f (P11 merge bb341dfbe) is 4a4a4050 plus those tables; writer closure unchanged.
Closed writer closure per reviewed schema capture. Captures through f38815 share
the 253-function closure. 549c77d5 and 6ce5e818 (only gridex_staff_role_profile_v1
changes, 20261202190000, outside every DB01 closure) share one profile. 549c77d5 (PR #1283): 20261202030001_ediel_syntax_negative_birth_utilts_unknown.sql:9
adds classify_utilts_missing_bgm_v1 (called by is_bound_v1, patched at :95-101) and
20261201100400_fix_ediel_envelope_header_length_precedence.sql:10 replaces envelope(text).
The new function is absent from BASE, so the same-replay baseline rows stay 96e5dbbc;
the qualified reader forwards install all three exact ROOT definitions before the writer.
```

## Writers · L708

```text
025b4f3c (step-1 schema batch PR #1336 head 3f6bb1a84) takes S1-E (PR #1331) into the writer closure,
approved under the DB01 ownership mandate: the Z03 power-of-attorney send gate (20261208550000) and the
normalised Swedish identity (20261208560000). Four writer definitions change
(gridex_bilateral_prodat.outbound_capability_v1, gridex_regulated_supply.scope_v1,
gridex_supply_rescission.scope_v1, public.gridex_assert_supplier_switch_ready) and four functions join
(public.gridex_supplier_switch_power_of_attorney_v1, public.gridex_normalize_swedish_identity,
public.gridex_swedish_legal_identity_v1, public.gridex_swedish_legal_identity_unusable_v1): 258/51e34e3d.
The four new functions are absent from BASE, so the same-replay BASE rows stay 96e5dbbc (239 rows). The
post-forward writer preimage a5499dc0 (257 rows, entry absent only) is the actual receipt of DB01 run
47907598638, job 146936174930 (head 4f773ec21, artifact 16105400751), after the S1-E dependencies
20261208550000/20261208560000 and a PASS guard qualification (239/389/22/881).
bdd7df35 (step-2 train PR #1349 head 63c05731c: TR-09 20261208580000, EU 2026/855 20261208590000,
Z04L/Z14 20261208600000, rule editions 20261208610000/20261208610100) is reviewed and approved under the
DB01 ownership mandate. Its source writer closure is byte-identical to 025b4f3c (258/51e34e3d): the
changed functions (gridex_transport_exception.stage_v1, the Z04L/Z14 overdue functions, the EU 2026/855
manual reply/hold functions and the removed supplier start floor) lie outside the closed writer closure.
81fd49fe (step-3 train PR #1354 head 0e3d14ee5: 20261208700000-20261208729000) is likewise outside the closure:
writer names, definitions, ACLs and CONTRL equal bdd7df35; it shares the 258/51e34e3d profile.
0f7807d3 (PR #1354 head 860716066) only corrects 20261208700000/20261208710000 outside the closure; same profile.
7c99ca55 (PR #1354 head d9e7d1005) adds only F-6 guards/keys on those tables, outside the closure; same profile.
```

## Writers · L732

```text
0d15cf19 (train PR #1362 head 85614098f, capture run 48651222062) changes the writer closure, approved under
the DB01 ownership mandate: four writer definitions change (gridex_business_expectations.mutate_v1 by
20261212300100, gridex_ediel_duplicate_responses.require_wire_v1 by 5139c5d38,
gridex_method_expectations.mutate_before_requested_method_original_v1 and require_binding_v1 by
20261212300300, TF-15) and gridex_business_expectations.shift_due_to_business_day_v1 joins (20261212300100): 259/2ae0dd78.
The post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run
48693814840, job 149675717094 (head ca37c785f, artifact 16478414167), after the writer and guard
dependencies 20261212200100/20261212300100/20261212300300/20261213100000/20261213100300 and a PASS guard
qualification (239/389/22/881). BASE rows stay 96e5dbbc (239).
```

## Writers · L745

```text
8bbba44e (train PR #1362 head 2824d7af9, capture run 48705760444) only drops one customer_protected_identities
policy (20261213104100), outside the writer closure: same 259/2ae0dd78 source closure. Its replay also
installs customer_legal_records (20261212510000). The post-forward writer preimage 5e2330fe (258 rows, entry
absent only) is the actual receipt of DB01 run 48717165765, job 149754431374 (head 9566ae212, artifact
16488850751), after a PASS guard qualification (239/389/22/881).
```

## Writers · L754

```text
1292d63f (PR #1383 head 5d3dc23ac, capture run 48769013683) keeps the 259/2ae0dd78 writer source closure;
20261213104000/200100/290000/310000 lie outside it. Its replay also installs 20261213200100 (the inbound
split child RPC). The post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the actual
receipt of DB01 run 48777192011, job 149956034711 (head 6bbc15014, artifact 16520915642), after a PASS
guard qualification (239/389/22/881).
```

## Writers · L763

```text
ec8a1562 (PR #1383 head 6bbc15014, capture run 48777192123) adds gridex_withdrawal_business_day_end_v1
(20261213200000) and requalifies gridex_register_contract_withdrawal_case_v1 (20261213200150); the
writer source closure stays 259/2ae0dd78 and the guard catalog 5a4b73a7. The post-forward writer preimage
5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run 48789058525, job 149996947594
(head 935e1d64f, artifact 16526085563), after a PASS guard qualification (239/389/22/881).
```

## Writers · L772

```text
89d6e0ea (PR #1383 head 77387ff9e, capture run 48826975619) only scopes ux_inbound_email_split_child per
company (20261213200100, F-8); writer closure 259/2ae0dd78 and guard catalog 5a4b73a7 unchanged. The
post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run
48832491988, job 150150526677 (head bf2ad0b88, artifact 16549942625), after a PASS guard qualification.
```

## Writers · L780

```text
fc324c3d (PR #1392 head d49880a2a, capture run 48871632946): Z14/Z13 second causality (20261213410000),
DGI held pending approval (20261213420000), ediel_rule_log_measurements (20261213510000) and the release
receipt migration head by name (20261213600000). The post-forward writer preimage 5e2330fe (258 rows, entry
absent only) is the actual receipt of DB01 run 48878652208, job 150314024043 (head 9be3a1f27, artifact
16571526072), after a PASS guard qualification and a PASS bounded 20261213510000 projection.
```

## Writers · L789

```text
08bc56d5 (PR #1436 head 8027a273c, capture run 49007412403) adds the CRL source system proposals
(20261213900000: gridex_certificate_trust.crl_source_proposals, its RPCs and the system-actor company
triggers); writer closure 259/2ae0dd78 and guard catalog 5a4b73a7 unchanged. The post-forward writer
preimage 5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run 49012174895, job
150753890507 (head e196d4e4b, artifact 16633745807), after a PASS guard qualification (239/389/22/881).
```

## Writers · L798

```text
8a69196c (PR #1441 head e4245813d, capture run 49042376663) only adds the drift alarm kind
held_dgi_e66_sweep to ediel_drift_alarms_alarm_kind_check (20261214010000); writer closure 259/2ae0dd78
and guard catalog 5a4b73a7 unchanged. The post-forward writer preimage 5e2330fe (258 rows, entry absent
only) is the actual receipt of DB01 run 49047077741, job 150866967144 (head d8739bd60, artifact
16648921944), after a PASS guard qualification (239/389/22/881).
```

## Writers · L807

```text
88f2eaa0 (PR #1446 head 01f5558c1, capture run 49087266092) only revokes TRUNCATE from anon and
authenticated on every table (20261214100000): table ACLs only, no function or function ACL changes;
writer closure 259/2ae0dd78 and guard catalog 5a4b73a7 unchanged. The post-forward writer preimage
5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run 49092826549, job 151013007792
(head b36f40dec, artifact 16666759985), after a PASS guard qualification (239/389/22/881).
```

## Writers · L816

```text
92e5d186 (PR #1455 head 922744da3, capture run 49125151394) only replaces four function bodies:
public.ediel_read_beneficiary_export_v1 and public.ediel_read_requested_customer_change_v1 return the row's
company scope (20261214200000), gridex_certificate_trust.crl_source_decide_v1 and crl_source_proposals_v1
require a platform superadmin (20261214600000); no ACL changes. Writer closure 259/2ae0dd78 and guard
catalog 5a4b73a7 unchanged. The post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the
actual receipt of DB01 run 49129862991, job 151130179900 (head ba471922f, artifact 16684587222), after a
PASS guard qualification (239/389/22/881).
```

## Writers · L827

```text
4871ff7a (PR #1456 head cb0c0d8c9 stacked on #1455, capture run 49151239265) = 92e5d186 plus one new
service_role-only SECURITY DEFINER function public.gridex_avtalslank_preparation_v1 and its ACL
(20261215000000; its private ledger table is outside the captured schemas). Writer closure 259/2ae0dd78,
its function ACLs, CONTRL and guard catalog 5a4b73a7 unchanged. The post-forward writer preimage 5e2330fe
(258 rows, entry absent only) is the actual receipt of DB01 run 49153562094, job 151205785197 (head 559027a7c,
artifact 16692178851), after a PASS guard qualification (239/389/22/881).
```

## Writers · L837

```text
d5758588 (PR #1462 head e8497ab11 stacked on #1456, capture run 49173510716) = 4871ff7a plus the
service_role-only public.gridex_customer_data_purge_file_outstanding_v1 (20261214800000) and the contract
termination first-notice-wins forward (20261215200000: gridex_record_customer_contract_event_v1 body,
trigger function gridex_guard_customer_contract_termination_notice_v1 and its trigger on customer_contracts).
Writer closure 259/2ae0dd78, its function ACLs, CONTRL and guard catalog 5a4b73a7 unchanged. The
post-forward writer preimage 5e2330fe (258 rows, entry absent only) is the actual receipt of DB01 run
49181145480, job 151294093470 (head 47b3e6ba9, artifact 16706255551), after a PASS guard qualification
(239/389/22/881).
Calendar capture 49390570238 retains the same strict profile.
Workspace capture 49343838520 must reproduce the same 259 functions, ACLs
and preimage as d5758588. The only job-list change is outside that closure.
```

## Writers · L852

```text
Capture 50310534061 changes only the ACK route selector body.
Projected from DB01 17235379155 and 17236610771. Both exact
digests must match the new run before the writer can be installed.
```

## Writers · L861

```text
c34f39df (20261222050000) keeps the same 259 names and ACLs. One writer definition changes:
public.ediel_project_accepted_source_state_v1 treats a received or rejected CONTRL as answered.
The writer preimage stays ef249208: this replay still holds the pre-donor projection body, and
no other row of the closure changes. The installer then applies the reviewed successor body.
```

## Writers · L868

```text
3f59de29 (20261222100000 to 20261223920100, capture run 51127144195) keeps the same 259 names and
ACLs and the projection successor above. One writer definition changes: gridex_unattributed_intake.
selection_v1 (20261223340000). It is also a guard body, so the guard donor phase installs it before
this preimage is read. The preimage is the 258 actual rows of DB01 run 50943050474 (artifact
17497818932, digest ef249208) with only that body digest replaced, b8b113b8 to 09f56988.
```

## Writers · L877

```text
efefef38 (20261226300000, capture run 51534254639) lets the readers of a received Z02 skip blanks last in three
segments. One function joins the closure, gridex_received_sources.z02_readable_wire_v1(text): 260 names.
Seven writer bodies change by wrapping their source text in it, six of them also guard bodies:
gridex_ack_authority.wire_v1, gridex_ediel_ack_guide.prodat_outcomes_v1,
validate_before_registered_responses_v1 and validate_prodat_planned_v1,
gridex_ediel_duplicate_responses.require_wire_v1, gridex_received_sources.validate_prodat_responses_v1
and, outside the guards, z02_core_wire_v1. The guard donor phase installs them before this preimage is
read. The preimage is the 258 actual rows of DB01 run 51314022373 (artifact 17655003176, digest
26a98826) with those seven body digests replaced and the row of the new function added from its
definition; the replay must reproduce it exactly before the writer can be installed.
```

## Writers · L891

```text
1dffd96a (capture run 51547749540) adds the reception receipt of a received Z04A/Z04D (20261227000000). One function
joins the closure, gridex_received_sources.committed_supply_receptions_v1(uuid,uuid): 261 names. Two writer
bodies change, both also guard bodies: gridex_ediel_ack_guide.require_before_prodat_scope_v1 and
gridex_received_sources.prodat_structural_response_v1. The preimage is the 259 actual rows of DB01 run
51539573336 (artifact 17748813166, digest 58f1fb7d) with those two body digests replaced and the row of the
new function added from its definition; the replay must reproduce it exactly.
```

## Writers · L901

```text
86d9716a (capture run 51556392815) lets a registered and separately approved basis replace the signed receipt for Z03 and
Z08H (20261226700000) and binds Z08H to the registered rescission (20261227100000). Fifteen functions join
the closure: 276 names. Nine writer bodies change. The preimage is the 260 rows confirmed by DB01 run
51551455961 (digest 331cf2be) with those nine body digests replaced and the rows of the fifteen new functions
added from their definitions; the replay must reproduce it exactly.
```

## Writers · L910

```text
2c968466 (capture run 51578143885) answers a PRODAT to a wrong recipient (20261227200000) and lets that original be
emptied once the answer is sent (20261227300000). Four functions join the closure: 280 names. Three writer
bodies change. The preimage is the 275 actual rows of DB01 run 51563979924 (artifact 17760150510, digest
e6f151b9) with those three body digests replaced and the rows of the four functions added from their
definitions; the replay must reproduce it exactly.
gridex_normalize_org_number already exists in BASE56, so the baseline has 240 rows instead of 239: the same 239
rows (96e5dbbc) and its row. DB01 run 51586533465 observed exactly that digest (artifact 17767209679).
```

## Writers · L922

```text
1017ed72 (capture run 51586895434, collection 7) keeps the 280 names. Three writer bodies change: supply_network_v1
(20261230000000), claims_valid_v1 (20261230500000) and committed_permission_effects_v1 (20261230800000). The
preimage is the one above with those three body digests replaced. The baseline rows are the same.
```

## Writers · L928

```text
e21ac3ce (capture run 51641992666, collection 9) brings the three helpers of select_configured_reply_route_v2 into the
closure (20270102213000): 283 names. That selector is the only writer body that changes. The preimage is the 279
rows above with its body digest replaced and the three new rows added from their definitions; the replay must
reproduce it exactly. The baseline rows are the same.
```

## Writers · L936

```text
ec059ee5 (capture run 51711458254, collections 10 and 11, 20261229000000 to 20270120540091): 305 names. Nothing leaves.
Joining the closure:
- param, current_edition and prodat_edition_received_v1: the received PRODAT edition by day (20270103200000),
  prodat_send_edition_v1: the edition to send (20270103210000).
- guide_applies_v1, start_h_source_v1, start_h_approved_v1, start_h_recorded_v1: Z03H under a bilateral
  agreement which a superadmin has approved (20270103400000). Off for every company until then.
- own_z05lk_v1: the end of a Z05LK (20270120250000). received_object_hash_v1, received_ground_current_v1:
  the network company's own Z04D as ground (20261229500000), now read by scope_v1 (20270110175000).
- is_repeated_v1, claim_key_v1: a file received again gets its own negative CONTRL (20270103150000).
- test_system_reply_route_v1: the reply route to the test system (20270103140000).
- agent_at_receipt_v1: an agent that applied when the file came (20270103120000).
- application_process_v1, application_actor_role_v1: the expected application (20270103220000).
- z01_object_refusal_v1, close_rejected_z01_request_v1 and their callees prodat_physical_source_objects_v1 and
  prodat_physical_scope_key_v1: a negative APERAK ends the wait for a Z02 (20270110168000).
- gridex_normalize_metering_point_id: the comparison of two metering point ids, unchanged since BASE56.
19 existing writer bodies change. The preimage is the 282 rows above with those bodies replaced and the 22 new rows
added from their definitions; the replay must reproduce it exactly.
Three of the 22 already exist in BASE56 (the two prodat_physical functions and gridex_normalize_metering_point_id),
so the baseline has 243 rows: the same 240 rows and those three.
```

## Writers · L960

```text
3ebb69f0 (capture run 51717850457, collection 12, 20270120500000 to 20270120596000): 311 names.
Joining the closure:
- prodat_envelope_edition_v1, prodat_original_edition_v1: which PRODAT edition an original has (20270120500000).
- reply_profile_v1: a negative reply uses the edition of its send day (20270120519000).
- same_decision_v1: a renewed envelope carries the same decision as the original (20270120566001).
- received_prodat_spacing_v1 (20270120563001) and technical_prodat_spacing_v1 (20270120573001): blank last fields
  in a received Z04 or Z14 are read as empty. An identifier or a partly blank value is left as it came.
- lock_period_switch_v1: the lock order of a supply period and its switch (20270120576001).
Leaving: guide_applies_v1. scope_v1 compares with prodat_send_edition_v1 instead (20270120500000).
20 existing writer bodies change. The preimage is the 304 rows above without that function, with those bodies replaced
and with the seven new rows. None of the seven exists in BASE56, so the baseline rows are the same 243.
```

## Writers · L975

```text
256f9fae (capture run 51791206983, collection 13, 20270120593001 to 20270120631001): 323 names.
Joining the closure:
- prepared_reading_v1, readings_key_v1, wire_tokens_by_split_v1, envelope_segments_v1, answer_groups_v1, object_names_v1,
  objects_by_v1, supply_wire_from_segments_v1, supply_wires_for_scopes_v1: a large message is read once per transaction, and
  by its own text. Every check still runs under the locks (20270120602000).
- first_subtype_group_v1: a negative reply on the subtype names exactly its own installations (20270120602000).
- start_h_replacement_v1, unsent_start_h_v1: a Z03H that provably never left may be replaced (20270120600200).
24 existing writer bodies change. The preimage is the 310 rows above with those bodies replaced and with the twelve new
rows. None of the twelve exists in BASE56, so the baseline rows are the same 243.
```

## Writers · L988

```text
46c086d9 (capture run 51807160921, collection 14, 20270120632001 to 20270120640001): 324 names.
Joining the closure: imported_pdf_record_v1, which maps an imported agreement to its verified archive copy (20270120633001).
The three scope_v1 bodies change: a shared grid owner counts beside the company's own (20270120640001) and an imported
agreement is read through that map. The preimage is the 322 rows above with those bodies replaced and with the new row,
which does not exist in BASE56, so the baseline rows are the same 243.
```

## Writers · L997

```text
2e273fc7 (capture run 52036754023, collection 15, 20270120641001 to 20270120679071): 338 names.
Joining the closure: reanchor_after_resend_v1, decided_rejection_facet_v1, original_parties_v1,
answering_mailbox_v1, contrl_route_without_reference_v1, file_mail_v1, confirmed_missing_at_v1,
current_receipts_v1, resend_pending_v1, reanchor_after_resend_v1, repeats_file_v1, reader_version_v1,
remember_reading_v1, source_hash_v1.
Existing writer bodies that change: ack_authority.prodat_original_edition_v1, business_expectations.mutate_v1,
ediel_ack_guide.validate_before_registered_responses_v1, ediel_outbound_owner.require_utilts_err_source_v1,
ediel_source_rules.require_v1, ediel_technical_ack.select_configured_reply_route_v2,
ediel_transport.accepted_source_projection_current_v1,
method_expectations.mutate_before_requested_method_original_v1, method_expectations.reconcile_v1,
unattributed_intake.selection_v1, utilts_binding.prepared_reading_v1, utilts_binding.readings_key_v1,
public.gridex_ediel_accepted_transport_projection_v1.
The preimage is the 323 rows above with those bodies replaced and with the 14 new rows. None of them exists in
BASE56, so the baseline rows are the same 243.
```

## Guards · L1492

```text
Captures 52190356851 and 52193116194 keep 1223 identities. Only the body of
gridex_ediel_readiness.attestation_state_v1 changes (20270120679085, form v2).
Capture 52201621635 through 20270120679143 retains the same 1223 guard objects byte for byte.
Capture 52358759823 through 20270120679162 keeps all 1223 DB01 guard identities unchanged.
```

## Guards · L1497

```text
2e273fc7 has 549 function names and 1223 identities. Nothing leaves the scope.
New in the scope with their ACLs: read_outbound_originals_v1, decided_rejection_facet_v1,
point_delivery_stored_v1, point_request_v1, received_before_use_v1, current_application_of_v1,
original_parties_v1, check_business_original_v1, attestable_identity_v1, attestation_state_v1,
has_production_role_v1, platform_proof_v1, portal_evidence_status_v1, sharing_grant_set_v1,
sharing_value_scope_v1, answering_mailbox_v1, contrl_route_without_reference_v1, confirmed_missing_at_v1,
current_receipts_v1, repeats_file_v1, application_normalized_hash_v1, application_value_hash_v1,
kept_reading_v1, kept_version_v1, reader_version_v1, series_of_v1, series_tokens_v1, source_hash_v1,
stored_contract_tokens_v1, use_kept_reading_v1, read_v1, gridex_ediel_smode_case_points_v1,
gridex_ediel_smode_effective_v1, gridex_ediel_smode_minute_v1, gridex_ediel_smode_now_v1.
Changed: ack_authority.prodat_original_edition_v1, ack_authority.read_outbound_originals_v1,
e66_intake.is_historical_completion_v1, e66_intake.request_upgrade_state_v1,
ediel_ack_guide.validate_before_registered_responses_v1, ediel_ack_replay.current_service_grant_set_v2,
ediel_duplicate_responses.read_business_original_v1, ediel_duplicate_responses.require_business_binding_v1,
ediel_outbound_owner.require_utilts_err_source_v1, ediel_readiness.approved_actor_tests_v1,
ediel_readiness.new_business_status_v1, ediel_readiness.production_evidence_v1, ediel_source_rules.require_v1,
ediel_technical_ack.retained_source_v1, ediel_technical_ack.select_configured_reply_route_v2,
ediel_transport.accepted_source_projection_current_v1, unattributed_intake.selection_v1,
utilts_binding.prepare_readings_v1, utilts_binding.prepared_reading_v1, utilts_binding.readings_key_v1,
utilts_binding.require_positive_storage_authority_v1, utilts_binding.stored_contract_tokens_v1,
utilts_binding.stored_contract_v1, utilts_binding.supported_point_v1, utilts_binding.validate_contract_base_v1,
utilts_binding.validate_contract_v1, utilts_binding.validate_decimal_source_v2,
utilts_issuer.read_before_registry_v1, utilts_issuer.require_first_effect_v1.
Nothing is opened: a grant among them is the one which the function had in the preceding capture.
```

## Guards · L1522

```text
46c086d9 has 517 function names, 518 definitions and 1151 identities. Nothing leaves the scope.
New in the scope with their ACLs: imported_pdf_record_v1, read_before_registry_v1.
Changed: gridex_bilateral_prodat.scope_v1, gridex_contract_source_intake.scope_v1,
gridex_ediel_ack_replay.create_scope_v2, gridex_regulated_supply.scope_v1, gridex_utilts_issuer.read_v1.
Both are closed to signed-in and anonymous callers and to the service role. The retention owner may call imported_pdf_record_v1,
and has USAGE on gridex_contract_archive for that. read_before_registry_v1 is the preceding read_v1, word for word.
```

## Guards · L1529

```text
256f9fae has 515 function names, 516 definitions and 1145 identities. Nothing leaves the scope.
New in the scope with their ACLs: unsent_start_h_v1, start_h_replacement_v1, prepared_reading_v1,
wire_tokens_by_split_v1, answer_groups_v1, object_names_v1, objects_by_v1, prodat_reason_allowed_v1,
classify_subtypes_v1, subtype_evidence_v1, prodat_installations_v1, prodat_answer_obstacle_v1,
prodat_open_installations_v1, record_prodat_answer_review_v1, supply_reception_period_v1,
supply_reception_objects_v1, first_subtype_group_v1, envelope_segments_v1, supply_wire_from_segments_v1,
supply_wires_for_scopes_v1, prepare_readings_v1, readings_key_v1, remember_reading_v1, prepare_message_v1.
Changed: wire_v1, outbound_capability_v1, request_upgrade_state_v1,
bound_prodat_response_before_domain_effects_v1, prodat_outcomes_v1, prodat_outcomes_v2,
prodat_wire_responses_v1, require_prodat_scope_v1, validate_before_registered_responses_v1,
validate_prodat_planned_v1, create_scope_v2, positive_service_scope_projection_v2, read_scope_v2,
require_readonly_prodat_ledger_v2, capture_source, assert_ack_v1, classify_utilts_missing_bgm_v1, create_v1,
derive_before_received_err_response_v1, envelope, require_contrl_v1, retained_source_v1,
committed_supply_effects_v1, committed_supply_receptions_v1, normal_switch_wire_v1,
open_object_selection_snapshot, prodat_structural_response_v1, supply_period_source_basis_v1, supply_wire_v1,
validate_prodat_application_v1, validate_prodat_responses_v1, wire_tokens_bounded_v1, z02_readable_wire_v1,
wire_tokens_v1, ediel_require_prodat_bilateral_positive_source_v1, resolve_canonical_ediel_rule_pack.
Every new function is closed to signed-in and anonymous callers and to the service role. The retention owner may read a prepared
reading and split segments, and has USAGE on gridex_utilts_binding for that.
```

## Guards · L1549

```text
3ebb69f0 has 491 function names, 492 definitions and 1097 identities. guide_applies_v1 leaves with its ACL: scope_v1 no longer calls it.
New in the scope with their ACLs: prodat_envelope_edition_v1, prodat_original_edition_v1,
prodat_physical_source_projection_version_v1, lock_period_switch_v1, same_decision_v1, expired_v1, ledger_v1,
reply_profile_v1, renew_v1, gridex_ediel_header_edition_expired_v1, retired_outbox_v1, receipt_instant_v1,
require_response_source_role_v1, received_prodat_spacing_v1, technical_prodat_spacing_v1, late_link_matches_v1,
stored_contract_tokens_v1. prodat_physical_source_projection_version_v1 is a second function with that name; it
takes the original as argument.
- renew_v1, expired_v1, ledger_v1, retired_outbox_v1, gridex_ediel_header_edition_expired_v1 (20270120566001): a negative
  reply that was never sent gets a new envelope when the edition has changed. Every one is bound to the company and
  environment of the original, and a reply that may have left is never replaced.
- require_response_source_role_v1, receipt_instant_v1 (20270120540400): an APERAK may use the own identity that applied when
  the file came. The original must belong to the same company, and the person needs the same permission as before.
- late_link_matches_v1 (20270120541600): a ground approved after the message counts only with a recorded link for exactly
  that company, line and original.
- stored_contract_tokens_v1 (20270120542000): the former body of stored_contract_v1, which now calls it.
Changed: prodat_physical_receipt_v1, prodat_physical_scoped_outcomes_v1, source_match_v1, wire_v1,
classified_source_claims_wallclock_v1, source_claims_v1, own_source_capability_v1, scope_v1, current_v1,
message_reference_profile_violation_v1, prodat_outcomes_v1, prodat_outcomes_v2, prodat_wire_responses_v1,
require_prodat_scope_v1, unused_unh_violation_v1, validate_before_registered_responses_v1,
validate_prodat_planned_v1, create_scope_v2, read_scope_v2, require_readonly_prodat_ledger_v2,
read_business_original_v1, assert_ack_v1, derive_before_received_err_response_v1,
prepare_before_fresh_ack_envelope_v1, pack_effective_v1, require_contrl_v1, committed_permission_effects_v1,
permission_partition_wire_v1, planned_move_out_supply_window_v1, supply_wire_for_scope_v1,
validate_prodat_responses_v1, scope_v1, scope_v1, selection_v1, stored_contract_v1,
resolve_canonical_ediel_rule_pack.
Every new function is closed to signed-in and anonymous callers. Only gridex_ediel_header_edition_expired_v1 is open to the
service role.
```

## Guards · L1577

```text
ec059ee5 has 476 functions and 1065 identities. Two functions leave with their ACLs: require_current_service_actor_v1 and
require_business_read_actor_v1. Their callers use require_response_service_actor_v1 and
require_response_read_actor_v1 instead, which take the original as last argument (20270103100000).
A paused or closed company may answer a file which it has itself received, and nothing else:
company_may_respond_v1 requires the protected source row of that company, environment and payload.
The person still needs the same active account, membership and permission as before.
canonical_tenant_operation_decision comes with it, and through it the 17 readiness functions, the rule register,
and what they call. 27 of the functions below existed unchanged or nearly so before this capture:
approved_actor_tests_v1, current_portal_identity_v1, evidence_summary_v1, is_portal_lapse_source_v1,
last_portal_lapse_v1, mail_address_v1, measure_tenant_integrity_v1, new_business_gate_enabled_v1,
new_business_role_v1, new_business_status_v1, portal_evidence_identity_v1, portal_identity_changes_v1,
portal_identity_gaps_v1, portal_lapses_v1, portal_retest_until_v1, production_evidence_v1,
scheduled_identity_changes_v1, current_edition, param, is_registered_v1, unregistered_tenantless_messages_v1,
canonical_current_ediel_engine_schema_version, canonical_ediel_production_evidence_readiness,
canonical_tenant_operation_decision, gridex_claim_billing_automation_jobs, gridex_normalize_metering_point_id,
resolve_canonical_ediel_rule_pack.
New with their ACLs: guide_applies_v1, own_z05lk_v1, sent_start_h_v1, start_h_approved_v1, start_h_recorded_v1,
start_h_source_v1, require_response_service_actor_v1, require_response_read_actor_v1, application_actor_role_v1,
application_process_v1, agent_at_receipt_v1, company_may_respond_v1, late_value_scope_v1, local_stop_v1,
prodat_send_edition_v1, prodat_send_wire_v1, file_mail_v1, test_system_reply_route_v1,
prodat_edition_received_v1, received_ground_current_v1, received_object_hash_v1, move_hold_v1, claim_key_v1,
is_repeated_v1, area_product_v1, settlement_area_identity_v1, settlement_area_item_matches_v1,
gridex_z13_prior_purposes_v1.
Changed: ground_current_v1, own_source_capability_v1, recorded_closure_end_current_v1,
recorded_profile_authority_v1, scope_v1, basis_v1, validate_before_registered_responses_v1,
validate_prodat_planned_v1, capture_positive_service_scope_v1, current_service_grant_set_v2, read_exact_v2,
require_positive_service_scope_v1, read_business_original_v1, classify_v1, family_basis_v1,
reply_application_v1, require_fresh_reply_process_v1, source_matches_v1, source_wire_v1, envelope,
reply_route_current_v1, require_contrl_v1, require_current_endpoint_v1, retained_source_v1,
select_configured_reply_route_v2, ground_current_v1, ground_wire_current_v1, scope_v1, z13_covering_v1,
outbound_source_capability_v1, scope_v1, selection_v1, stored_contract_v1,
ediel_permission_source_is_current_v1, ediel_require_prodat_bilateral_positive_source_v1,
ediel_require_recorded_prodat_bilateral_ack_source_v1, ediel_service_assignment_assessment_v1.
Three new schema identities: gridex_ediel_readiness, gridex_ediel_responses, gridex_ediel_rules, and the USAGE of
service_role on the last one (20261208610000).
```

## Guards · L1613

```text
e21ac3ce has 423 functions and 953 identities. Nothing leaves the scope.
New with their ACLs: reply_family_v1, reply_route_current_v1, reply_reference_matches_v1.
Changed: select_configured_reply_route_v2, create_scope_v2. A route which is not of the family EDIEL_ACK is
still compared with exactly the condition both had before.
```

## Guards · L1618

```text
1017ed72 has 420 functions and 947 identities. Nothing leaves the scope.
New with their ACLs: declaration_at_v1, replaced_from_v1, stopped_from_v1, sent_basis_v1,
contract_copy_preparation_intact_v1 (owned by the retention owner), history_closed_locally_v1.
Changed: thirteen bodies, listed in current_guard_replacements.
```

## Guards · L1623

```text
2c968466 has 414 functions and 935 identities.
New with their ACLs: same_org_number_v1, own_party_v1, encoded_wire_view_v1, is_wrong_recipient_erasure_v1.
Now in the scope: gridex_normalize_org_number (unchanged) with its ACL.
Changed: assert_ack_v1, require_current_scope_v1, selection_v1, ediel_is_qualified_retention_transition_v1.
The retention owner, which owns and runs the last one, gets USAGE on schema gridex_unattributed_intake.
```

## Guards · L1629

```text
86d9716a has 409 functions and 925 identities.
New: registered_ground_v1, registered_point_direction_v1, original_may_be_sent_v1,
registered_brp_v1, gridex_rescission_bars_v1, termination_blocks_v1, registered_source_v1,
source_basis_v1, header_tenant_basis_v1, supply_network_v1, registered_v1, other_original_v1,
send_day_block_v1. Now in the scope: registry_snapshot_v1 (unchanged) and registry_basis_v1
with their ACLs, schemas gridex_brp_changes and gridex_brp_sources and the ACL of the latter.
Changed: calendar_cutoff_v1, registry_basis_v1, receipt_v1, scope_v1, mandate_current_v1.
header_company_basis_v1 is no longer called by a guard; it stays pinned in the writer closure.
```

## Guards · L1638

```text
1dffd96a adds five functions with their ACLs (893 identities) and changes six guard bodies.
20261227000000: committed_supply_receptions_v1; require_before_prodat_scope_v1, prodat_structural_response_v1,
ediel_require_prodat_bilateral_positive_source_v1, ediel_require_recorded_prodat_bilateral_ack_source_v1.
20261227800000: message_may_have_left_v1, termination_refused_v1, z13_covering_v1, z13_sites_covered_v1;
context_source_base_v1, require_original_source_current_v1.
```

## Guards · L1644

```text
efefef38 adds one function and its ACL (883 identities) and changes seven guard bodies, each only by reading
the source through z02_readable_wire_v1: gridex_ack_authority.wire_v1, prodat_outcomes_v1,
validate_before_registered_responses_v1, validate_prodat_planned_v1, duplicate_responses.require_wire_v1,
inbound_context.derive_before_received_err_response_v1 and validate_prodat_responses_v1.
```

## Guards · L1660

```text
0d15cf19 (train #1362 head 85614098f) keeps the 881 guard identities and ACLs of 4e30d381; only three
reviewed guard bodies change: duplicate_responses.require_wire_v1 (5139c5d38, SG3 per object),
switch_cancellations.context_v1 (20261213100000, Z03C) and evaluate_request_period_v1 (20261213100300, Z13).
8bbba44e (train #1362 head 2824d7af9) only drops one customer_protected_identities policy: same guard catalog.
```
