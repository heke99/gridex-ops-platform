-- Frozen predecessor capture from supabase/schema.sql at claude/integration 87c88964c
-- (before 20261201160000): audit19 helper ef491015 and move-out command 56eb05c5.
CREATE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE expected constant jsonb:=$contracts${"gridex_bilateral_prodat.record_closure_end_v1":"1dc4ba8e396659bbbe5224c798e0d304de4bad2c9b7ccd069fecac03e71bf9f5","gridex_bilateral_prodat.record_supply_effect_v1":"ff3f154aa4c999812dc4af561c2b72b180389a9c25dfdadc1131a7624219d505","gridex_contract_source_intake.terminal_archive_body_v1":"5a7e3905d3b28e92b03f39542a1583f9546bace431ed38fb59ff96f84ae554eb","gridex_contract_source_intake.terminal_review_body_v1":"a7c4741b33e85167e10bb896eae244ca24f0841c02d80ac845b99efc794c4f05","gridex_supply_rescission.record_end_v1":"b837a3e065e1c355c90272b959845c88470653e698077398730fe72e797da58f","public.canonical_change_tenant_user_access":"0fb790b60ba4f1ae0333fcdab5a1b15898be760562defcfda721bc86f727da21","public.canonical_create_tenant_invitation":"0aa1d5afa8567ccefb944406dcc2827c0a3f9ce128ad812d960de4ac05dae13b","public.canonical_resolve_inbound_manual_review":"a28be4b80a864d7974ff5779c7e46e4ad364f305b45454ce603f434e769d77d0","public.ediel_begin_blob_purge_v1":"b5ac467ecbfd8f5565ed174d0050d28aa730e8c5f1183d525b8584a72b4fe711","public.ediel_begin_customer_record_retention_v1":"30fc90f9968223c0f95f22b3769dca36bef4daa95ab13f364fb01905efed98b9","public.ediel_compare_and_set_prodat_object_case_v1":"5b55449a2bfc7302c3e9707a73fda7df103dea597c7bbad29163e2d17153de2d","public.ediel_create_bilateral_prodat_original_v1":"b6a0001805661c1449375398ff9468b757e2ed278e39b6589209e2d3c520766c","public.ediel_create_national_supply_rescission_original_v1":"0f509705f91a66eec9b615ead51300e47599daa4630731e2292f8710aee54855","public.ediel_finish_blob_storage_purge_v1":"98e2f03b7873740a3f0451659465a756c35206dcfc315f7e30341cab911d25ee","public.ediel_finish_contract_document_retention_v1":"d4bd3053b1b2dda652a66196103183dfefed0805efafdd3f7a8dab53c0c4e989","public.ediel_pseudonymise_customer_retention_v1":"8e2b92e982a37a6a340e9046f3cc702c98d5bdb1f259aa07551e790e84f423d6","public.ediel_purge_artifact_retention_v1":"90afc7cfc5dbb3a27d89bf83f3a6dd9029a75e33c9532d9eb7ee6419a2babc9e","public.ediel_purge_decision_evidence_retention_v1":"2955596190537241aea6c4b083bea67829e84a1f93a34de9c35c945b55e43785","public.ediel_purge_finance_copy_retention_v1":"86d330ca63e26cea0bf3a9f535cef03bb53ca585bfdd8f0b1032dd699d6e54cd","public.ediel_purge_process_journal_retention_v1":"d3959c0e53b46bc306a027e31ff06793d43943bb96a64eac2aeaf63182dc363b","public.ediel_review_artifact_retention_v1":"90d5cbc0de45909c3a367c72e9a7030a41c8bdf318e071b437f399d7b3ef304f","public.ediel_review_blob_retention_v1":"885e6a46dafbb9b57075a205ccc80df9edf3f0de216d16767e1e5511a80a7d03","public.ediel_review_customer_record_retention_v1":"d8b849344ff304dd32dffff0de1d1a7023183410f168624a5ae6a7011f0ba8e5","public.ediel_review_customer_retention_v1":"cef49bc3cc0d1748a8c152baa767fa6f4c5af86bc7f2d713a42075a286309aad","public.ediel_review_decision_evidence_retention_v1":"9eea7976474ff7e16d1e022787eedce025d0b7a5617237860d82ac6bd502b5c5","public.ediel_review_finance_copy_retention_v1":"2cb1f48311a1931f571c48be172c554f2b1c22de87c33f475a37018b7c7a1a7d","public.ediel_review_process_journal_retention_v1":"0b7893d60e06f8e83940fe6c6b54dd277b5f840d2de36bed85a247dfb714bd4d","public.ediel_review_supply_rescission_v1":"50f4f56aa818f358aff91686481cc966adf68f71a186f4e5874e1ed9fdd5d89e","public.ediel_revoke_artifact_retention_v1":"99908d7bf36d9c3aab118f3a2048c44925dca3d6b08d92fad2546ceff20cf7eb","public.ediel_revoke_blob_retention_before_class_guard_v1":"fd77885dc005bd98e5b40e50e3a1d28cb1783f4a8fd43bb1c4e0acb2bc8a91f1","public.ediel_revoke_customer_record_retention_v1":"c9997203f692dbe8ccaa6e4fb920d894da9de0bad78a8f1eb49fbbce63a73587","public.ediel_revoke_customer_retention_v1":"fe047c503bd7fa0aef36441aa3e3e6c883b27abf75f1ad511c67b7717972fd30","public.ediel_submit_artifact_retention_v1":"b1d1cea40c72f9aa61c9d27e6c962bd5a5c2474bff0e304fb5f525b60b4ff509","public.ediel_submit_blob_retention_v1":"560b1db290414e9315344290636081b848c7047f1770e8e2de4dce362e1b8d58","public.ediel_submit_customer_record_retention_v1":"98898b6fc1e158cfb489e0fa8ed872be77c4149537daff068b68b00a24a252ee","public.ediel_submit_customer_retention_v1":"265082871e9b15c500247aa5a96f6431ca706be9569150138406fd1f17c59a6a","public.ediel_submit_decision_evidence_retention_v1":"1285b451711ce13024e88533a67bf3a99c22fbb4c9c2037ea900b8f6edfad575","public.ediel_submit_finance_copy_retention_v1":"98cdc6c8193282c26d3ee973213e3281e2e1432f2fb0f35d3e9cf50459b606b6","public.ediel_submit_process_journal_retention_v1":"7efa8bc14385788b522224a3f6dd46aa51c485bafa14be133385974f626af10d","public.gridex_anonymize_customer_v1":"cb3ea8bae84f19a7c0ebee45e1573894b416cf9e4e5184ecbc6a9c49a6dc1ba1","public.gridex_apply_public_contract_legal_backfill_v1":"219fb4d54a43b0f0766f974a736defca632b3f1f415466cad2272bd4b2dd8f82","public.gridex_archive_contract_product":"251af37882580c0e213c6f4e5ccf399ec40f8abb812f2eadda9b692da2fcfce1","public.gridex_archive_customer_v1":"ea3933e0dc4930e9ced0c64e9b01308ae7b99b12997bc6366ac2135494881a78","public.gridex_assign_company_to_whitelabel":"5383e946b45789f9a9889a111520d0ecd0e321ce0e7a88cccceda0224947e7d5","public.gridex_assign_customer_case":"3558610a10a25d3de37cf17db60024f1fa0fd75dee47cbfbafeef6fb78b20c52","public.gridex_audit_staff_identity_request_v1":"da9413b5efa4ba51d6d8f5cc47e457bdec4db7ea589fa348510cc96ee0be17c5","public.gridex_audit_staff_support_attachment_v1":"8bc85992a3e4a371e13392d81c14f89dc4b2465086ac5872912e56444f9f894b","public.gridex_backfill_invoice_fees":"c920d1fca9bfbafc18278f6df12d90f02a65bb66baf8b6268043c3f8b971710b","public.gridex_close_contract_product":"2b387433b664e4b02a1b6e61b653a3a7b49a0cb193855ae610cbd3863bd49833","public.gridex_complete_unreferenced_internal_invoice_fee_tasks":"7f89cb462efd11fcaca910bf60bafb8f3d29a308a3f164a73a1ecb977e91c506","public.gridex_create_invoice_export_file_v1":"26ea8f9fd128c2253d9e3e7a71b7fbd729a1798fe42819f96b0033a37b44b48b","public.gridex_create_staff_support_case_v1":"cb5e1db06688e79bd9695feaa713ab39a0862f1ed0f7de0cce4c44254fe48bef","public.gridex_customer_contact_change_v1":"dcc59600b4daa4a3dc25b5ff531ace5c9b4b6a7834408ed5751b5d82657bea54","public.gridex_decide_customer_identity_change_v1":"e5952f4a0d56c844e506fab6c1027a15366b88d5971bce33e3100a77113cc1e6","public.gridex_delete_test_customer_v1":"12542d754f8f3e0bd49a98525adc85ac817df7654280875941f7a5f0c3127b7f","public.gridex_delete_unused_contract":"917b639cdb75b7ac510a6a39d767568637da972083477ee7cde705123a1b2e7e","public.gridex_delete_unused_contract_v2":"b66393eab9ecb515be7e6f5f5a6ff657d605a0b45ad2adc5cf79471c487db647","public.gridex_end_contract_channel":"44ca5b9755283f8e034d40496307cd18d67c2f13a43b7de747fd9325f93f823d","public.gridex_finalize_contract_publication_v1":"04b22c1511ae4ebbb5d4d566d774fc3979a0c1e5aec05e6d5a621f1236e53efa","public.gridex_guard_company_hard_delete_v1":"2aee85ae0ea1d2478e9eb9631b4deb2046d8f6b7e598a109bce390ab7c929ae2","public.gridex_materialize_company_operational_routes":"53d2740e99111e03eee290324dbcb53f36fb8cd0b6a60375f7f4d6bde9e48f85","public.gridex_merge_customers_v1":"76a070a53a5789bc3a64e89e8eaeca3920443a258bf1d33972504e7d318c7b67","public.gridex_onboard_customer_graph_core":"edacde4cbe5c0dfdd7cd89a14cc40ad5f84ef4737e7a5e93a3a13b01147e7f27","public.gridex_onboard_customer_graph_quote_commit_v2":"14eefb36d7a955d34761612ee8aa6fef0b7f771ffbc287673eddc9a45ef24fd1","public.gridex_pause_contract_channels":"56a880cbac80b653624e7246efe20f75a62ec6329c45d8b2b4165a062d3b229d","public.gridex_provision_tenant_website_client_v1":"87550bada7602f0a1ff1797f53f583c1f298d7e587a02bac768f3c6aa411b3e4","public.gridex_publish_contract_channel":"e06f4b770cda17e95553f2297c0db310419022a3e817df01931b6359bfd36c47","public.gridex_publish_contract_version":"bc902dbf9a21e0ec0b98f321d871e4dff718d5e9664ce5a431515597b454f4b0","public.gridex_publish_internal_contract_version":"e65e9f046b558512e00a89622f5fdffe888dee5a57072982ee4a01292192732a","public.gridex_rebuild_company_legal_profile":"3d9b1f31318a53cc321d88de95ed7d8f1ea57e773c607baea4b21dbf9fd8cc1e","public.gridex_remove_contract_offer":"dbe179d2237cc3cfab38c949d902cfb6ea1c6da6e4d499395e4880e4880a1753","public.gridex_remove_internal_contract_offer":"4b13d2867a6f2f836a0251210304649fadac8d569cb28e6b6b5b10ea5e1b2c79","public.gridex_repair_contract_publication_links":"ba6ed8f86e47b496b3b24bebb70c39a51224b338b45ba36299124ac46660272a","public.gridex_repair_duplicate_primary_website_client_v1":"2ee2bf7a91d1168debefc0111cbebe4509caa5c8d3b0ca583e81ba6e7c2ed571","public.gridex_republish_active_public_contract_v1":"89c1799f06b7320dea75eb8d3ae77e47c945ce346d21d5f072bd7021b6aeb517","public.gridex_resolve_customer_match_review_case":"65e3a166ec3edce1dc4b109167168b47edbb658010d4a223f1000e170d57fd73","public.gridex_review_company_legal_profile":"6e55f97126d79e2a568bae42881b91d3308987141cc07e9c2ff8bc8c5c2bf0b3","public.gridex_seed_publication_price_option_template_v2":"5c650135a3c186897815eacbd191beb9f6fae373800aaa8de0cf705b24ee492d","public.gridex_select_invoice_provider_v1":"bb05e1d84ed27a1de8daaba61483aa196441aa940a0fb79a984630847a4d2287","public.gridex_set_contract_channel_permission":"8aafe9baca11f715fe6199cf98845c4590cadfcadfbd302fb839f2b79f1c016e","public.gridex_set_invoice_dispatch_enabled_v1":"94e9f5ace0487240657940e809f04d31918064a5d048d689af85d170e0235719","public.gridex_staff_support_event":"d20b2c1217b01223d300978de80fdb5811f8ef26675d0615750eb5289c82a4b5","public.gridex_submit_customer_move_out_v1":"73d3c38f0cc53a4e8b11ccdae2d676666dcff528f83c5129cbdb5c07058078e8","public.gridex_transition_tenant_lifecycle":"42e74fb43a869f09359ffb8eaefcf0270d98c679953913e7247985838af1583c","public.gridex_unpublish_contract_channel":"2686236c547d68ca40067469f9f4436dba86e674f725b5b27230bbaea9b885c1","public.gridex_update_company_and_rebuild_legal_profile":"04a5ad7e9968edc772e965ac52e3910bd635be62b9f1a40661e77f46d6e289a5","public.gridex_update_customer_case_status_with_actor_v1":"116b1e985a42a77cc8ffc33cc80adfad65c66456d7aabccc8477d8d8d3a02b9b","public.gridex_upsert_internal_contract_offer":"7e37e58fdaa9d32471e27de9033a8cbac5b6e4574b7c5d47ec2d7a17f22c2f79","gridex_ediel_retention.completed_review_reason_retire_v1":"e42039bd11fb2ad0436deaa73fcaf600bf32a35ccd8f6942841ea81b50662079","public.gridex_normalize_audit_context_v1":"1ca6520a3f00275448ca845bcb22ce41b30e8858d5c5786434ec0f260bf78f53","public.gridex_guard_history_truncate_v1":"332134e44d786ed24ae616494aabd79ec8f4e4f34dababb07d060f5a67bbc3bb","public.gridex_create_customer_support_case_v1":"b4a7eafefc3375066b64cf4605301c3aa64f409e0778c0e34a46699eb852fa6d","private.gridex_complete_tenant_website_receipt_on_launch_ready_v1":"38666eee982dfe87a8ee40cc5f56077289c947fae631f950cf21f0d5dff35180","public.gridex_audit_critical_row_change":"c83228b7722adb500cb341597f174afeaf88e97cc5511acaf2e190a8c8ec812c"}$contracts$::jsonb;signatures constant jsonb:=$signatures${"gridex_bilateral_prodat.record_closure_end_v1":"gridex_bilateral_prodat.record_closure_end_v1(public.ediel_messages,jsonb)","gridex_bilateral_prodat.record_supply_effect_v1":"gridex_bilateral_prodat.record_supply_effect_v1(public.ediel_messages)","gridex_contract_source_intake.terminal_archive_body_v1":"gridex_contract_source_intake.terminal_archive_body_v1(uuid,uuid,uuid,text,text,jsonb)","gridex_contract_source_intake.terminal_review_body_v1":"gridex_contract_source_intake.terminal_review_body_v1(uuid,uuid,uuid,jsonb)","gridex_supply_rescission.record_end_v1":"gridex_supply_rescission.record_end_v1(public.ediel_messages,jsonb)","public.canonical_change_tenant_user_access":"public.canonical_change_tenant_user_access(jsonb)","public.canonical_create_tenant_invitation":"public.canonical_create_tenant_invitation(jsonb)","public.canonical_resolve_inbound_manual_review":"public.canonical_resolve_inbound_manual_review(uuid,uuid,text,text,uuid)","public.ediel_begin_blob_purge_v1":"public.ediel_begin_blob_purge_v1(uuid,uuid,uuid)","public.ediel_begin_customer_record_retention_v1":"public.ediel_begin_customer_record_retention_v1(uuid,uuid,uuid)","public.ediel_compare_and_set_prodat_object_case_v1":"public.ediel_compare_and_set_prodat_object_case_v1(uuid,uuid,uuid,uuid,timestamp with time zone,text,text,integer,jsonb)","public.ediel_create_bilateral_prodat_original_v1":"public.ediel_create_bilateral_prodat_original_v1(uuid,uuid,jsonb)","public.ediel_create_national_supply_rescission_original_v1":"public.ediel_create_national_supply_rescission_original_v1(uuid,uuid,jsonb)","public.ediel_finish_blob_storage_purge_v1":"public.ediel_finish_blob_storage_purge_v1(uuid,uuid,uuid)","public.ediel_finish_contract_document_retention_v1":"public.ediel_finish_contract_document_retention_v1(uuid,uuid,uuid)","public.ediel_pseudonymise_customer_retention_v1":"public.ediel_pseudonymise_customer_retention_v1(uuid,uuid,uuid)","public.ediel_purge_artifact_retention_v1":"public.ediel_purge_artifact_retention_v1(uuid,uuid,uuid)","public.ediel_purge_decision_evidence_retention_v1":"public.ediel_purge_decision_evidence_retention_v1(uuid,uuid,uuid)","public.ediel_purge_finance_copy_retention_v1":"public.ediel_purge_finance_copy_retention_v1(uuid,uuid,uuid)","public.ediel_purge_process_journal_retention_v1":"public.ediel_purge_process_journal_retention_v1(uuid,uuid,uuid)","public.ediel_review_artifact_retention_v1":"public.ediel_review_artifact_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_blob_retention_v1":"public.ediel_review_blob_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_customer_record_retention_v1":"public.ediel_review_customer_record_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_customer_retention_v1":"public.ediel_review_customer_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_decision_evidence_retention_v1":"public.ediel_review_decision_evidence_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_finance_copy_retention_v1":"public.ediel_review_finance_copy_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_process_journal_retention_v1":"public.ediel_review_process_journal_retention_v1(uuid,uuid,uuid,text,text)","public.ediel_review_supply_rescission_v1":"public.ediel_review_supply_rescission_v1(uuid,uuid,uuid,jsonb)","public.ediel_revoke_artifact_retention_v1":"public.ediel_revoke_artifact_retention_v1(uuid,uuid,uuid,text)","public.ediel_revoke_blob_retention_before_class_guard_v1":"public.ediel_revoke_blob_retention_before_class_guard_v1(uuid,uuid,uuid,text)","public.ediel_revoke_customer_record_retention_v1":"public.ediel_revoke_customer_record_retention_v1(uuid,uuid,uuid,text)","public.ediel_revoke_customer_retention_v1":"public.ediel_revoke_customer_retention_v1(uuid,uuid,uuid,text)","public.ediel_submit_artifact_retention_v1":"public.ediel_submit_artifact_retention_v1(uuid,uuid,uuid,text,jsonb)","public.ediel_submit_blob_retention_v1":"public.ediel_submit_blob_retention_v1(uuid,uuid,text,uuid,text,jsonb)","public.ediel_submit_customer_record_retention_v1":"public.ediel_submit_customer_record_retention_v1(uuid,uuid,text,uuid,text,jsonb)","public.ediel_submit_customer_retention_v1":"public.ediel_submit_customer_retention_v1(uuid,uuid,uuid,text,jsonb)","public.ediel_submit_decision_evidence_retention_v1":"public.ediel_submit_decision_evidence_retention_v1(uuid,uuid,text,uuid,text,jsonb)","public.ediel_submit_finance_copy_retention_v1":"public.ediel_submit_finance_copy_retention_v1(uuid,uuid,text,text,text,jsonb)","public.ediel_submit_process_journal_retention_v1":"public.ediel_submit_process_journal_retention_v1(uuid,uuid,text,text,text,jsonb)","public.gridex_anonymize_customer_v1":"public.gridex_anonymize_customer_v1(uuid,uuid,uuid)","public.gridex_apply_public_contract_legal_backfill_v1":"public.gridex_apply_public_contract_legal_backfill_v1(uuid,boolean,uuid)","public.gridex_archive_contract_product":"public.gridex_archive_contract_product(uuid,uuid,uuid)","public.gridex_archive_customer_v1":"public.gridex_archive_customer_v1(uuid,uuid,uuid,text)","public.gridex_assign_company_to_whitelabel":"public.gridex_assign_company_to_whitelabel(uuid,uuid)","public.gridex_assign_customer_case":"public.gridex_assign_customer_case(uuid,uuid,uuid,uuid,uuid,text)","public.gridex_audit_staff_identity_request_v1":"public.gridex_audit_staff_identity_request_v1()","public.gridex_audit_staff_support_attachment_v1":"public.gridex_audit_staff_support_attachment_v1()","public.gridex_backfill_invoice_fees":"public.gridex_backfill_invoice_fees()","public.gridex_close_contract_product":"public.gridex_close_contract_product(uuid,uuid,uuid,text)","public.gridex_complete_unreferenced_internal_invoice_fee_tasks":"public.gridex_complete_unreferenced_internal_invoice_fee_tasks()","public.gridex_create_invoice_export_file_v1":"public.gridex_create_invoice_export_file_v1(uuid,text,text,uuid,jsonb,text)","public.gridex_create_staff_support_case_v1":"public.gridex_create_staff_support_case_v1(uuid,uuid,uuid,uuid,text,text,text,text,text,jsonb)","public.gridex_customer_contact_change_v1":"public.gridex_customer_contact_change_v1(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,jsonb,jsonb,text)","public.gridex_decide_customer_identity_change_v1":"public.gridex_decide_customer_identity_change_v1(uuid,uuid,text,text,uuid,jsonb)","public.gridex_delete_test_customer_v1":"public.gridex_delete_test_customer_v1(uuid,uuid,uuid)","public.gridex_delete_unused_contract":"public.gridex_delete_unused_contract(uuid,uuid,uuid)","public.gridex_delete_unused_contract_v2":"public.gridex_delete_unused_contract_v2(uuid,uuid,uuid,text)","public.gridex_end_contract_channel":"public.gridex_end_contract_channel(uuid,uuid,text,uuid)","public.gridex_finalize_contract_publication_v1":"public.gridex_finalize_contract_publication_v1(uuid,uuid,boolean)","public.gridex_guard_company_hard_delete_v1":"public.gridex_guard_company_hard_delete_v1()","public.gridex_materialize_company_operational_routes":"public.gridex_materialize_company_operational_routes(uuid,text,text,uuid,uuid,text,boolean)","public.gridex_merge_customers_v1":"public.gridex_merge_customers_v1(uuid,uuid,uuid[],uuid,text)","public.gridex_onboard_customer_graph_core":"public.gridex_onboard_customer_graph_core(jsonb)","public.gridex_onboard_customer_graph_quote_commit_v2":"public.gridex_onboard_customer_graph_quote_commit_v2(jsonb)","public.gridex_pause_contract_channels":"public.gridex_pause_contract_channels(uuid,uuid,uuid)","public.gridex_provision_tenant_website_client_v1":"public.gridex_provision_tenant_website_client_v1(uuid,text,text,text,text,text[],text[],integer,uuid,text)","public.gridex_publish_contract_channel":"public.gridex_publish_contract_channel(uuid,uuid,text,uuid)","public.gridex_publish_contract_version":"public.gridex_publish_contract_version(uuid,uuid,text,jsonb,jsonb,uuid)","public.gridex_publish_internal_contract_version":"public.gridex_publish_internal_contract_version(uuid,uuid,uuid)","public.gridex_rebuild_company_legal_profile":"public.gridex_rebuild_company_legal_profile(uuid,uuid,boolean)","public.gridex_remove_contract_offer":"public.gridex_remove_contract_offer(uuid,uuid,text,uuid)","public.gridex_remove_internal_contract_offer":"public.gridex_remove_internal_contract_offer(uuid,uuid,text,uuid)","public.gridex_repair_contract_publication_links":"public.gridex_repair_contract_publication_links(uuid,uuid,uuid)","public.gridex_repair_duplicate_primary_website_client_v1":"public.gridex_repair_duplicate_primary_website_client_v1(uuid,text,uuid,uuid,text)","public.gridex_republish_active_public_contract_v1":"public.gridex_republish_active_public_contract_v1(uuid,uuid,numeric)","public.gridex_resolve_customer_match_review_case":"public.gridex_resolve_customer_match_review_case(uuid,text,uuid,uuid,text)","public.gridex_review_company_legal_profile":"public.gridex_review_company_legal_profile(uuid,uuid)","public.gridex_seed_publication_price_option_template_v2":"public.gridex_seed_publication_price_option_template_v2(uuid,uuid)","public.gridex_select_invoice_provider_v1":"public.gridex_select_invoice_provider_v1(uuid,text,text,uuid)","public.gridex_set_contract_channel_permission":"public.gridex_set_contract_channel_permission(uuid,uuid,text,boolean,uuid,text)","public.gridex_set_invoice_dispatch_enabled_v1":"public.gridex_set_invoice_dispatch_enabled_v1(uuid,boolean,uuid)","public.gridex_staff_support_event":"public.gridex_staff_support_event(uuid,uuid,uuid,uuid,uuid,text,text,jsonb)","public.gridex_submit_customer_move_out_v1":"public.gridex_submit_customer_move_out_v1(jsonb)","public.gridex_transition_tenant_lifecycle":"public.gridex_transition_tenant_lifecycle(uuid,text,uuid,text)","public.gridex_unpublish_contract_channel":"public.gridex_unpublish_contract_channel(uuid,uuid,text,uuid)","public.gridex_update_company_and_rebuild_legal_profile":"public.gridex_update_company_and_rebuild_legal_profile(uuid,uuid,jsonb,boolean)","public.gridex_update_customer_case_status_with_actor_v1":"public.gridex_update_customer_case_status_with_actor_v1(uuid,uuid,text,uuid,text,text,text,uuid)","public.gridex_upsert_internal_contract_offer":"public.gridex_upsert_internal_contract_offer(uuid,uuid,jsonb,jsonb,uuid)","gridex_ediel_retention.completed_review_reason_retire_v1":"gridex_ediel_retention.completed_review_reason_retire_v1(gridex_ediel_retention.decision_evidence_policies,gridex_ediel_retention.decision_evidence_reviews,uuid)","public.gridex_normalize_audit_context_v1":"public.gridex_normalize_audit_context_v1()","public.gridex_guard_history_truncate_v1":"public.gridex_guard_history_truncate_v1()","public.gridex_create_customer_support_case_v1":"public.gridex_create_customer_support_case_v1(uuid,uuid,uuid,uuid,text,text,text,text)","private.gridex_complete_tenant_website_receipt_on_launch_ready_v1":"private.gridex_complete_tenant_website_receipt_on_launch_ready_v1()","public.gridex_audit_critical_row_change":"public.gridex_audit_critical_row_change()"}$signatures$::jsonb;writer text;f record;owned_oids oid[]:=ARRAY[to_regprocedure('gridex_ediel_retention.audit19_schema_v1()')::oid,to_regprocedure('gridex_ediel_retention.audit19_hash_v1(public.audit_logs)')::oid,to_regprocedure('gridex_ediel_retention.audit19_a_hash_v1(gridex_ediel_retention.audit19_approvals_v1)')::oid,to_regprocedure('gridex_ediel_retention.audit19_source_contract_v1(text)')::oid,to_regprocedure('gridex_ediel_retention.audit19_context_v1(uuid,uuid)')::oid,to_regprocedure('gridex_ediel_retention.audit19_fields_v1(jsonb,jsonb,timestamptz)')::oid,to_regprocedure('gridex_ediel_retention.audit19_a_terms_v1(jsonb,timestamptz)')::oid,to_regprocedure('gridex_ediel_retention.audit19_receipt_v1(uuid,uuid,jsonb)')::oid,to_regprocedure('gridex_ediel_retention.audit19_lock_v1(uuid,uuid,text,boolean)')::oid,to_regprocedure('gridex_ediel_retention.audit19_execution_actor_v1(uuid,uuid)')::oid,to_regprocedure('gridex_ediel_retention.audit19_verify_v1(uuid,uuid,jsonb,text)')::oid,to_regprocedure('gridex_ediel_retention.audit19_guard_v1()')::oid,to_regprocedure('gridex_ediel_retention.audit19_permits_empty_v1()')::oid,to_regprocedure('public.review_one_audit19_v1(uuid,uuid,uuid,jsonb)')::oid,to_regprocedure('public.dispose_one_audit19_v1(uuid,uuid,uuid)')::oid,to_regprocedure('public.expire_one_audit19_approval_v1(uuid,uuid,uuid)')::oid];BEGIN
 -- Source-bound finite contract, not a claim that pg_constraint finds all JSON/application readers.
 FOR f IN SELECT p.oid,n.nspname||'.'||p.proname AS name,p.prosrc,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN('pg_catalog','information_schema') AND (p.prosrc ILIKE '%audit_logs%' OR p.oid IN(SELECT objid FROM pg_depend WHERE classid='pg_proc'::regclass AND (refclassid='pg_class'::regclass AND refobjid='public.audit_logs'::regclass OR refclassid='pg_type'::regclass AND refobjid IN(SELECT t.oid FROM pg_type t WHERE t.oid=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass) OR t.typelem=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass))))) LOOP
  IF f.oid=ANY(owned_oids) THEN CONTINUE;END IF;
  IF f.oid IS DISTINCT FROM to_regprocedure(signatures->>f.name)::oid OR expected->>f.name IS DISTINCT FROM encode(sha256(convert_to(f.prosrc,'UTF8')),'hex') THEN RAISE EXCEPTION 'audit19_unowned_or_changed_semantic_consumer' USING ERRCODE='42501';END IF;
 END LOOP;
 IF EXISTS(SELECT FROM pg_constraint WHERE contype='f' AND confrelid='public.audit_logs'::regclass) THEN RAISE EXCEPTION 'audit19_incoming_FK_unsupported' USING ERRCODE='42501';END IF;
 IF EXISTS(SELECT FROM pg_attribute a WHERE a.attnum>0 AND NOT a.attisdropped AND a.atttypid IN(SELECT t.oid FROM pg_type t WHERE t.oid=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass) OR t.typelem=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass))) OR EXISTS(SELECT FROM pg_type d WHERE d.typtype='d' AND d.typbasetype IN(SELECT t.oid FROM pg_type t WHERE t.oid=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass) OR t.typelem=(SELECT reltype FROM pg_class WHERE oid='public.audit_logs'::regclass))) THEN RAISE EXCEPTION 'audit19_incoming_composite_unsupported' USING ERRCODE='42501';END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass AND NOT tgisinternal)<>3 OR EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass AND NOT tgisinternal AND (tgenabled<>'O' OR tgqual IS NOT NULL OR tgnargs<>0 OR NOT(tgname='audit_logs_normalize_context_v1' AND tgfoid='public.gridex_normalize_audit_context_v1()'::regprocedure AND tgtype=23 OR tgname='gridex_history_truncate_guard' AND tgfoid='public.gridex_guard_history_truncate_v1()'::regprocedure AND tgtype=34 OR tgname='audit19_owner_delete_guard_v1' AND tgfoid='gridex_ediel_retention.audit19_guard_v1()'::regprocedure AND tgtype=11))) THEN RAISE EXCEPTION 'audit19_unowned_or_changed_trigger_unsupported' USING ERRCODE='42501';END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='gridex_ediel_retention.audit19_approvals_v1'::regclass AND tgname='audit19_a9_guard_v1' AND tgfoid='gridex_ediel_retention.audit19_guard_v1()'::regprocedure AND tgtype=31 AND tgenabled='O') THEN RAISE EXCEPTION 'audit19_actual_A9_guard_required' USING ERRCODE='42501';END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_normalize_audit_context_v1()'::regprocedure) IS DISTINCT FROM expected->>'public.gridex_normalize_audit_context_v1' THEN RAISE EXCEPTION 'audit19_normalizer_source_changed' USING ERRCODE='42501';END IF;
 writer:=CASE action WHEN 'ediel.retention.decision_original_submitted' THEN 'public.ediel_submit_decision_evidence_retention_v1' WHEN 'ediel.retention.decision_original_reviewed' THEN 'public.ediel_review_decision_evidence_retention_v1' WHEN 'ediel.retention.decision_original_bytes_removed' THEN 'public.ediel_purge_decision_evidence_retention_v1' WHEN 'ediel.retention.completed_review_reason_retired' THEN 'gridex_ediel_retention.completed_review_reason_retire_v1' END;
 IF writer IS NULL OR (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=writer) IS DISTINCT FROM expected->>writer THEN RAISE EXCEPTION 'audit19_supported_source_contract_required' USING ERRCODE='42501';END IF;
 RETURN jsonb_build_object('sourceVersion','7f7d827987896f949f35b9da5801a79fbc1bceb6','writerFunction',writer,'writerBodyHash',expected->>writer);
END$_$;

CREATE FUNCTION public.gridex_submit_customer_move_out_v1(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_catalog', 'pg_temp'
    AS $$
declare
  v_company_id uuid := nullif(p_command->>'company_id', '')::uuid;
  v_customer_id uuid := nullif(p_command->>'customer_id', '')::uuid;
  v_api_client_id uuid := nullif(p_command->>'api_client_id', '')::uuid;
  v_idempotency_key text :=
    nullif(btrim(coalesce(p_command->>'idempotency_key', '')), '');
  v_facility_reference text :=
    nullif(btrim(coalesce(p_command->>'facility_reference', '')), '');
  v_contract_reference text :=
    nullif(btrim(coalesce(
      p_command->>'customer_contract_reference',
      ''
    )), '');
  v_requested_date date :=
    nullif(p_command->>'requested_move_out_date', '')::date;
  v_request_hash text :=
    md5((p_command - 'idempotency_key')::text);
  v_site public.customer_sites%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_existing public.customer_portal_completions%rowtype;
  v_completion public.customer_portal_completions%rowtype;
  v_customer_reference text;
  v_case_id uuid;
  v_event_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception using
      errcode = '42501',
      message = 'customer_move_out_service_role_required';
  end if;
  if v_company_id is null
     or v_customer_id is null
     or v_api_client_id is null
     or v_idempotency_key is null
     or length(v_idempotency_key) not between 8 and 200
     or v_facility_reference is null
     or v_requested_date is null then
    raise exception using
      errcode = '22023',
      message = 'customer_move_out_command_invalid';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    v_company_id::text || ':' || v_api_client_id::text || ':' ||
      v_customer_id::text || ':' || v_idempotency_key,
    0
  ));

  select coalesce(
    nullif(customer.external_customer_id, ''),
    nullif(customer.customer_number, '')
  )
  into v_customer_reference
  from public.customers customer
  where customer.id = v_customer_id
    and customer.company_id = v_company_id;
  if not found or v_customer_reference is null then
    raise exception using
      errcode = 'P0002',
      message = 'customer_move_out_customer_not_found';
  end if;

  select completion.*
  into v_existing
  from public.customer_portal_completions completion
  where completion.company_id = v_company_id
    and completion.api_client_id = v_api_client_id
    and completion.customer_id = v_customer_id
    and completion.completion_type = 'move_out'
    and completion.idempotency_key = v_idempotency_key
  limit 1;

  if found then
    if v_existing.request_hash is distinct from v_request_hash then
      raise exception using
        errcode = '23505',
        message = 'customer_move_out_idempotency_conflict';
    end if;
    return jsonb_build_object(
      'completion_reference', v_existing.completion_reference,
      'customer_reference', v_customer_reference,
      'facility_reference', v_facility_reference,
      'contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'status', v_existing.status,
      'submitted_at', v_existing.created_at,
      'replayed', true
    );
  end if;

  if v_requested_date < (statement_timestamp() at time zone 'Europe/Stockholm')::date
     or v_requested_date > (statement_timestamp() at time zone 'Europe/Stockholm')::date + 730 then
    raise exception using
      errcode = '22023',
      message = 'customer_move_out_date_invalid';
  end if;

  select site.*
  into v_site
  from public.customer_sites site
  where site.company_id = v_company_id
    and site.customer_id = v_customer_id
    and site.facility_reference = v_facility_reference
  for update;
  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'customer_move_out_facility_not_found';
  end if;

  if v_contract_reference is not null then
    select contract.*
    into v_contract
    from public.customer_contracts contract
    where contract.company_id = v_company_id
      and contract.customer_id = v_customer_id
      and contract.customer_contract_reference = v_contract_reference
      and coalesce(contract.customer_site_id, contract.site_id) = v_site.id
    for share;
    if not found then
      raise exception using
        errcode = 'P0002',
        message = 'customer_move_out_contract_not_found';
    end if;
    if v_contract.status not in (
      'signed',
      'active',
      'pending_activation',
      'pending_switch'
    ) then
      raise exception using
        errcode = '23514',
        message = 'customer_move_out_contract_status_invalid';
    end if;
  end if;

  -- The scoped site row is locked above, serializing submissions for this facility.
  select completion.*
  into v_existing
  from public.customer_portal_completions completion
  where completion.company_id = v_company_id
    and completion.customer_id = v_customer_id
    and completion.site_id = v_site.id
    and completion.completion_type = 'move_out'
    and completion.status in ('submitted', 'in_review', 'accepted')
    and completion.submitted_payload->'requested_move_out_date' = to_jsonb(v_requested_date)
  order by completion.created_at, completion.id
  limit 1;

  if found then
    if (v_existing.submitted_payload - 'metadata') is distinct from jsonb_build_object(
      'facility_reference', v_facility_reference,
      'customer_contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'reason', nullif(p_command->>'reason', ''),
      'new_address', coalesce(p_command->'new_address', '{}'::jsonb),
      'contact_details', coalesce(p_command->'contact_details', '{}'::jsonb)
    ) then
      raise exception using
        errcode = '23505',
        message = 'customer_move_out_active_submission_conflict';
    end if;
    return jsonb_build_object(
      'completion_reference', v_existing.completion_reference,
      'customer_reference', v_customer_reference,
      'facility_reference', v_facility_reference,
      'contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'status', 'submitted',
      'submitted_at', v_existing.created_at,
      'replayed', true
    );
  end if;

  insert into public.customer_portal_completions(
    company_id,
    customer_id,
    site_id,
    completion_type,
    status,
    submitted_payload,
    result_payload,
    api_client_id,
    idempotency_key,
    request_hash
  ) values (
    v_company_id,
    v_customer_id,
    v_site.id,
    'move_out',
    'submitted',
    jsonb_build_object(
      'facility_reference', v_facility_reference,
      'customer_contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'reason', nullif(p_command->>'reason', ''),
      'new_address', coalesce(p_command->'new_address', '{}'::jsonb),
      'contact_details', coalesce(p_command->'contact_details', '{}'::jsonb),
      'metadata', coalesce(p_command->'metadata', '{}'::jsonb)
    ),
    jsonb_build_object(
      'requested_move_out_date', v_requested_date,
      'workflow_status', 'submitted'
    ),
    v_api_client_id,
    v_idempotency_key,
    v_request_hash
  )
  returning * into v_completion;

  insert into public.customer_cases(
    company_id,
    customer_id,
    site_id,
    customer_contract_id,
    case_type,
    status,
    priority,
    title,
    description,
    next_action,
    source,
    metadata
  ) values (
    v_company_id,
    v_customer_id,
    v_site.id,
    v_contract.id,
    'other',
    'open',
    'normal',
    'Utflyttningsanmälan',
    'Kunden har registrerat utflyttning via kundportal-API.',
    'review_move_out_submission',
    'customer_portal_api',
    jsonb_build_object(
      'completion_reference', v_completion.completion_reference,
      'facility_reference', v_facility_reference,
      'requested_move_out_date', v_requested_date
    )
  )
  returning id into v_case_id;

  update public.customer_portal_completions
  set linked_case_id = v_case_id,
      updated_at = now()
  where id = v_completion.id;

  insert into public.domain_events(
    company_id,
    event_type,
    aggregate_type,
    aggregate_id,
    subject_customer_id,
    source,
    idempotency_key,
    payload
  ) values (
    v_company_id,
    'customer.move_out_submitted',
    'customer_move_out',
    v_completion.completion_reference,
    v_customer_id,
    'customer_portal_api',
    'customer-move-out:' || v_company_id::text || ':' ||
      v_api_client_id::text || ':' || v_idempotency_key,
    jsonb_build_object(
      'completion_reference', v_completion.completion_reference,
      'facility_reference', v_facility_reference,
      'customer_contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'status', 'submitted'
    )
  )
  returning id into v_event_id;

  insert into public.event_outbox(
    company_id,
    domain_event_id,
    destination_type,
    destination_key,
    payload
  ) values (
    v_company_id,
    v_event_id,
    'internal',
    'customer.move_out_submitted',
    jsonb_build_object(
      'event_reference', v_event_id,
      'completion_reference', v_completion.completion_reference
    )
  )
  on conflict do nothing;

  insert into public.audit_logs(
    company_id,
    actor_user_id,
    entity_type,
    entity_id,
    action,
    new_values,
    metadata
  ) values (
    v_company_id,
    null,
    'customer_move_out',
    v_completion.completion_reference,
    'customer.move_out_submitted',
    jsonb_build_object(
      'facility_reference', v_facility_reference,
      'customer_contract_reference', v_contract_reference,
      'requested_move_out_date', v_requested_date,
      'status', 'submitted'
    ),
    jsonb_build_object(
      'api_client_id', v_api_client_id,
      'idempotency_key_hash', md5(v_idempotency_key)
    )
  );

  return jsonb_build_object(
    'completion_reference', v_completion.completion_reference,
    'customer_reference', v_customer_reference,
    'facility_reference', v_facility_reference,
    'contract_reference', v_contract_reference,
    'requested_move_out_date', v_requested_date,
    'status', v_completion.status,
    'submitted_at', v_completion.created_at,
    'replayed', false
  );
end
$$;
