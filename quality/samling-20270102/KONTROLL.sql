-- Kör hela filen i Ops före och efter respektive våg. Spara resultaten sida vid sida.
-- 1 = stora vågen. 2 = kedjan och följdvågen. Ingen kontroll gör en utskickskörning.
begin transaction isolation level repeatable read read only;
set local statement_timeout = '20s';
set local lock_timeout = '1s';
select now() as observed_at, current_setting('transaction_read_only') as read_only;

-- Kontrollera att installationen inte ändrat spärren. Inga orsaker eller användaruppgifter hämtas.
select count(*) as state_rows, coalesce(bool_or(globally_frozen),true) as globally_frozen,
       coalesce(bool_or(frozen_channels && array['*','customer_email']),true) as customer_channel_blocked,
       coalesce(bool_or(frozen_channels && array['*','manual_email']),true) as manual_channel_blocked
from public.platform_outbound_state where id;

-- Följ väntetid och antal per läge. Utred nya osäkra leveranser innan omtag.
with queues as (
  select 'kund' as queue, status, created_at, sent_at from public.tenant_email_outbox where sent_at is null
  union all select 'manuell', status, created_at, sent_at from public.manual_email_outbox where sent_at is null
  union all select 'Ediel', status, created_at, sent_at from public.ediel_outbox where sent_at is null
)
select queue, status, count(*) as unsent, min(created_at) as oldest,
  count(*) filter (where created_at < now() - interval '1 hour') as older_than_hour
from queues group by queue,status order by queue,status;
select kind, count(*) filter (where provider_attempt_started_at is null) as no_attempt,
  max(provider_attempt_started_at) as latest_attempt
from public.ops_alarm_mails group by kind order by kind;

-- Versionen ensam bevisar inte filens bytes. Kräv ett entydigt kvitto och jämför med Git.
-- Saknas kvitto krävs avstämning med det låsta körunderlaget. Skriv aldrig i liggaren här.
with expected(wave,version,filename,sha) as (values
  ('1','20270120679278','20270120679278_manual_mail_controlled_open.sql','af657b0db2c93c9c101f669aa5fd2a138033ecd554664433f4e75f09c44ec445'),
  ('1','20270120679279','20270120679279_ediel_message_session_metadata.sql','ecb6c4633a06fa70fecf80aa5c12e5a8ba743261b251409b7d64899e0aae90c2'),
  ('1','20270120679280','20270120679280_ediel_unresolved_notice_columns.sql','7202c85cc241394572d90d4c611273ae8989ea3ef5bb3c58466e196e95b9f750'),
  ('1','20270120679281','20270120679281_poa_validity_and_signature_dates.sql','66f8d3fa49e664ad9e947f8f974038f999876f55959fc80021cde171a4c3021e'),
  ('1','20270120679282','20270120679282_website_quote_match_review.sql','1248e552fa980d13372936a840ff9864eb180df73382bdff12e2512dd0c32e9f'),
  ('1','20270120679283','20270120679283_portal_withdrawal_hold.sql','3cf4b4bab3902eaa9ed127dc7256bed7f689407e9328906f658d7bb96c8f9a44'),
  ('1','20270120679284','20270120679284_poa_ended_state.sql','e535bbf1e0206a768b68c3c0eeb0ac67f8e28c1708a2846ba8f09257241f0b47'),
  ('1','20270120679285','20270120679285_correction_full_credit.sql','fb562f046048756c83aff0f8baeb5c5ec72791eacc92f5c425ef81acdb42cdc7'),
  ('1','20270120679286','20270120679286_production_offer_price_at_save.sql','907060f7ddbe5fc2be2317c368c58c74512bdd0d4906d63273d92fb40926576c'),
  ('1','20270120679287','20270120679287_company_brp_national.sql','61e751a0cf588afce87dc8f3a16c2ec4344cb96a765b8b380124276378640d7f'),
  ('1','20270120679288','20270120679288_signed_contract_source_check.sql','579eef51f970ab2115c5ba8e36fbdcf7271bc5964e1e513fc0229acd1f3f98a4'),
  ('1','20270120679289','20270120679289_first_z03_owner_consent.sql','ab6321ea0cc218291d6fe38b3f0df62f3ebca16854092b8191e92fae7e9f4e86'),
  ('1','20270120679290','20270120679290_immediate_signed_switch.sql','349ae4c3e0c4c43875e7feb7a16f610da502e9f7b0ea98ed4735a2b3cbba94ad'),
  ('1','20270120679291','20270120679291_production_receipt_terms_evidence.sql','5d1c16ced877d1b27b8c50d51535d5421d905ffc929c33936a410b322ee24dd9'),
  ('1','20270120679292','20270120679292_production_negative_spot_proof.sql','0a230e49d39457289feb64e0bd4c6bf5355a2af5bcbeea18858312c4f5aed239'),
  ('1','20270120679293','20270120679293_internal_monthly_brp_review.sql','8dd126954daa8eeb18daacb90eee9c33f215e52bdc0f6f2ac0cfa434991cb072'),
  ('1','20270120679294','20270120679294_first_mail_gate.sql','edcaf346a1c2da4d21bc26adde416bb88f03ef899e034d5082233d4d1435d8e0'),
  ('1','20270120679295','20270120679295_acceptance_version.sql','4fe3e90a0149b98065aca8e8d4519a0f223307a35a2b35ac527e808e8e6454ba'),
  ('1','20270120679296','20270120679296_internal_offer_signature_lock.sql','2a5f7581fcfba55c467d5066f6ca1262fc174f258aaffc5c9d0b3b6aa688b206'),
  ('1','20270120679297','20270120679297_hold_signed_contract_mail_revision.sql','ce904d98e968b2a3232ba766b944a67bc754ed10e76ee2b5f992aa70780678b9'),
  ('1','20270120679298','20270120679298_contract_mail_complaint_guard.sql','b3fadc2999dac83a057b2d2ae7fdbd72b4d8d380a6f72944e194a66f0a64fd3b'),
  ('1','20270120679299','20270120679299_withdrawal_stops_switch.sql','a4da35da78bf268d027b2b742a080542315211f7eb56b41c02c065eaa17f0e8d'),
  ('1','20270120679300','20270120679300_e66_single_series_rejection.sql','57e2baee9ac00c0e2823c78cf37c5415ef10c4a88a29a619a790198b19d0fd15'),
  ('1','20270120679301','20270120679301_e66_sender_and_supply_time.sql','d420186a0249a5cb535c2a95deff3384084df201c0d32e705a15dffb4771d41f'),
  ('1','20270120679302','20270120679302_ediel_rule_edition_utilts_header.sql','3c9a148d8f67e21385646dc51969a1d81095eb5ee5aa1459809e0de93032f045'),
  ('1','20270120679320','20270120679320_e66_review_saved_with_decision.sql','0c77284f2c9f3161a804ff24f627160b068a9a7479aa4043927182851a3bf82c'),
  ('1','20270120679321','20270120679321_e66_mail_closed_when_finished.sql','a149e1eefc9b3476b96165ce1e3ddcefd97d4df7db919028458e50d8d84bc87b'),
  ('1','20270120679322','20270120679322_e66_changed_quality_is_a_correction.sql','760e5de852b4dfb218fcc2c37562417778683c984f46dd8a2a4997fc44d322cc'),
  ('1','20270120679323','20270120679323_e66_correction_after_customer_change.sql','7a08ea9960972f2f600fd50e62d31a6c242b8a879fde1b1244ae67a24b6190a1'),
  ('1','20270120679324','20270120679324_e66_receipts_after_period_known.sql','9eacd5a033c5a64ed7f2a4f8eda851459977fd1de601059d58952635b6e8cf98'),
  ('1','20270120679325','20270120679325_e66_mail_closed_when_rejected.sql','3c6db6551bb9b75ab3b9fc1cde3c5b07769600e7da2470231daa304741045cc3'),
  ('1','20270120679326','20270120679326_e66_rejected_reply_to_own_request.sql','8c362b31c9b963f61d1f9b143ee34eda39a6ef68317e1ce743de17be3619c007'),
  ('1','20270120679327','20270120679327_e66_one_case_for_rejected_reply.sql','cce424b196dc017d7bf692630b55c6be7b6f0bf6e0922907a183ffba57d02b17'),
  ('1','20270120679340','20270120679340_prodat_missing_bgm_negative_contrl.sql','6b08d797a0cdce5837b660eab6d24fca3ec244420a0e5d72ece103bfac365a22'),
  ('1','20270120679341','20270120679341_imap_intake_one_order_per_reference.sql','80364be770e3dbe1da4be807bf0935c5e0a9f0dd39a4e2227177b49780c70dc1'),
  ('1','20270120679360','20270120679360_prodat_sender_transport_mandate.sql','a3a941ea313958974afa732074d22657f4ae2c51736215b93feac22a1ed83d87'),
  ('1','20270120679361','20270120679361_network_registry_reimport_keeps_source.sql','c5362e5e11fe938d27cea4926c72ea93d00c5d26130cda394f19afc4bf126779'),
  ('1','20270120679362','20270120679362_z15_permission_identity.sql','3c7849803431939de378f6d8f8eb1d26659f6cdc1e7c3c120cdc11f69d4a5b7b'),
  ('1','20270120679363','20270120679363_brp_loss_restored_receipt_journaled_late.sql','9a9639c12142bf622bae313403344561db1b112c07c4510e6b9fcb6e58dc0eb2'),
  ('1','20270120679364','20270120679364_prodat_sender_kind_and_closed_permission.sql','9f7da40f0b32ebf702f9d4e2ae15f46970d03d1b58b6c805ec48852bac368351'),
  ('1','20270120679365','20270120679365_prodat_sender_transport_reader.sql','45ffa3ea24608549bd341e954a85dd6d9d19c62f58e176e93a2ae6d42d50606c'),
  ('1','20270120679366','20270120679366_prodat_answer_task_names_agent.sql','beea68c345ab4f3df74891eddab290c437335f217544cdadcc164893c06fa3de'),
  ('1','20270120679380','20270120679380_ediel_prodat_lock_order.sql','7b8fd7b80376adefecd89676fa78632c00927a5b45906406d15d15e0807e9e76'),
  ('1','20270120679384','20270120679384_e66_newer_period_plan.sql','574566382c4212cfe2d76fffb01c61222896f55b1cfc6685b4a8ad307c848c92'),
  ('1','20270120679400','20270120679400_correction_task_on_finalized_underlay.sql','49cbc44c46e913b5d7fa09a060c87c3f4b8f98ecb5081505b02cc745a9dae152'),
  ('1','20270120679401','20270120679401_feed_fingerprint_follows_validity.sql','60570b87c98a584c9bca0631c66848cc829358aa66987224664a5fa4254759ed'),
  ('1','20270120679402','20270120679402_spot_month_contiguous_weighted.sql','95efae214222405118bf50c89ab8ecd11080ab78716bfebb84283a9f8cae652a'),
  ('1','20270120679403','20270120679403_operator_provider_event_rotation.sql','780cc61ad653c4135d34dcadc98a53ff927421b60475a3e1b76a306612dcb139'),
  ('1','20270120679404','20270120679404_publish_chosen_default_price_option.sql','c864a14441ffa842712fea9b6d0b5ad6c61d099b0bb6f7bdbb266d8e0de158dd'),
  ('1','20270120679405','20270120679405_portfolio_settlement_correction_order.sql','e944d82d83386cc5e0dec80c321ce9efad797fab640fa972ca1ee42a604afc06'),
  ('1','20270120679406','20270120679406_reopened_invoice_clears_paid_at.sql','4644566ecb3fd99d1726c98bc086ab501ee38eccc76bc44e29a13c057313c444'),
  ('1','20270120679407','20270120679407_interrupted_provider_events_stop.sql','41daf9fa9865e27b7fc5183359aaa3d8ee0248b9d99778be58cd3c205cd81d5b'),
  ('1','20270120679450','20270120679450_platform_company_counts.sql','cc47e4d5979768bf36fe2a44a9d496f13d2ac8c17e52ef38536b1fb7f88c94a4'),
  ('1','20270120679451','20270120679451_inbound_review_overdue_and_prefix_lock.sql','bb6989ff2977ca35b8d03389a9ab5abca4104be845cd327b62dea2d1373b80bb'),
  ('1','20270120679500','20270120679500_ediel_test_case_register.sql','065b208142488a4b8d80600cb5b37d2ff98f33f7d649a5aa8c85d25f804b32f6'),
  ('1','20270120679501','20270120679501_ediel_agt_test_run_lock.sql','68dd89d5851647456e546c2312fdc87dd4722668a91ac31659d143fc88fb4677'),
  ('1','20270120679502','20270120679502_ediel_test_settings_single_switch.sql','a8950a47e6f2d5d9fbec9e5e6834ff38fdc7ae27520aeb23d0d785425c331364'),
  ('1','20270120679503','20270120679503_ediel_company_readiness_repairs.sql','bd0a8dbd039c009e81abfbaf0b8467520b347889df8edad019be9094348c00f5'),
  ('1','20270120679504','20270120679504_ediel_wizard_and_brp_single_switch.sql','68f9f645c25a648a4120c9a7f61d35e65d6376d7f05d1511092d44969d2fa376'),
  ('1','20270120679505','20270120679505_ediel_test_and_route_references.sql','00061ee5851c3ee0e815c594a8fbc87426847d6601b74e884922bf161afe4305'),
  ('1','20270120679506','20270120679506_ediel_system_test_cleanup_and_settings.sql','7fb946e5f064f15ab038e248d3cb88a6bfd18509210d27346bf4290c5157b13c'),
  ('1','20270120679507','20270120679507_registry_route_closure_keeps_company_live.sql','78e20806451e531467c42df502910756b2268c5bb8ddecbccc719f3e4aaed3e1'),
  ('1','20270120679550','20270120679550_tenant_lifecycle_reactivation.sql','d49cfbcb2d678489e4d89a4ad93ebf00df2308522e140dbf9598b75370b3a33c'),
  ('1','20270120679551','20270120679551_reconciliation_findings_scope.sql','1105002be15e969188ea79fceee70f56ccbf9289fb4199daee0b06450145a961'),
  ('1','20270120679552','20270120679552_company_capability_and_actor_profile.sql','1c3331b3b3fd709c9ee63a5f04b8325fe0a9e2e077c9662a24010ef6c608c616'),
  ('1','20270120679553','20270120679553_selected_background_jobs.sql','ec087dcc688833e141ac64a36bcdd0722f32e03399745c20b66df01df55feecd'),
  ('1','20270120679554','20270120679554_customer_file_deletion_hold.sql','0e9a67ffcb44cd54a73672950b4a3a166c0fe3dfacbd517e53204f9afeb6202f'),
  ('1','20270120679555','20270120679555_portfolio_and_analytics_counts.sql','b81e7202c4871218c54ff3a180d8897657637423323fabf1f2350d6ed066e913'),
  ('1','20270120679556','20270120679556_white_label_history.sql','b170ef93f9f5956f7524164e8ff071d3417e62f377b56bd95c39464de2eb5f54'),
  ('1','20270120679557','20270120679557_company_onboarding_single_path.sql','3d21498cdc3c48b118221c5be5a6a7ffad47dd226022341defe1031e69441fe1'),
  ('1','20270120679600','20270120679600_usage_application_billed_once.sql','77e253178a206cd2d48697d8d3305f246811d33b1940d38a1f4906db13e2d0aa'),
  ('1','20270120679601','20270120679601_portal_reply_marks_request_received.sql','308a7eed869a845eb4755ca7eb59e7db79a1f905c8ac0e852c4fa39456cf47ef'),
  ('1','20270120679602','20270120679602_contract_closed_webhook.sql','3e2820f276e1ead5b1cc63d7414d9180f26ca5890f8c682c6c7de36c69aa4bd0'),
  ('1','20270120679603','20270120679603_support_message_receipt.sql','a90bcc9a30fbc58d945f06790040e1984e2f73ff9aa7339bb76dbed5b7b671b3'),
  ('1','20270120679604','20270120679604_portal_closure_failed_notice.sql','3c1c54a77966799177c08de29f7e05f51b466cbd276f984e0ccbe16667a0520f'),
  ('1','20270120679650','20270120679650_metering_months_stockholm.sql','0788a7e108b48b8555feca00460d2ed86366febaec9d9b5ca82e0b90a896d3cc'),
  ('1','20270120679651','20270120679651_forecast_basis.sql','842c00af836715d9ffbdeec927bc01c9b6c43c89c19243a1b7af9994f37c5e8c'),
  ('1','20270120679652','20270120679652_portfolio_zone_snapshot.sql','af10af7a957fd1b740edd1e29f090f6f19ed4b6c0847d934e7152620ecdfe55a'),
  ('1','20270120679653','20270120679653_analytics_completed_run_and_actuals.sql','483355d89cb9826602b5d003131503634c05631a42d9e3f3dc39d92a09781636'),
  ('1','20270120679654','20270120679654_price_readiness_stockholm_date.sql','0ba2ac6c1ba013274c0f3fa848ea10db0ac892db5e747a7d588a2803786653e6'),
  ('1','20270120679655','20270120679655_price_preview_same_content.sql','49d5cf32986b0422f0228a3346904c6b2c74bd0285f6e538abb2dbdb534d5d44'),
  ('1','20270120679656','20270120679656_running_import_index.sql','073b68f4897f1436e5fa9c1aada06d6dafb202c0f3a1215d6cc5ab1dbadf690e'),
  ('1','20270120679657','20270120679657_metering_months_rebuild.sql','ece8f507a5819dcaaee54bea1d6d6791f78c417fc5c4a2fa7e2431de611cf88f'),
  ('1','20270120679658','20270120679658_metering_request_sending.sql','63105a994c59eae89e4000a296ac2c9ad55c98a582e9ead99b65d864ead3e92c'),
  ('1','20270120679659','20270120679659_spot_import_alarm.sql','eec164da632569671d3cf8b27424450487b7c4298357582d0f45a5fdfebc4769'),
  ('1','20270120679700','20270120679700_started_supply_updates_customer_card.sql','b2d0e5e811c8ae6f57e779da089349d7234fc8b8d636d9c531a33acbbe12dcde'),
  ('1','20270120679701','20270120679701_legal_version_publication_identity.sql','61efe1f57f9c27639bce636604861f8dd300ed894ace61df08c655065feebb77'),
  ('1','20270120679702','20270120679702_website_contract_terms_from_offer.sql','8a313c803d38a2a2a3155942d3bd2cc23ed14774ac26ba3a12ffd1df41654e06'),
  ('1','20270120679703','20270120679703_signing_evidence_and_legal_records.sql','c7d66b132d82bbcece33154c6dec22478fa97899fad52acea1b25d7944e865f2'),
  ('1','20270120679704','20270120679704_retry_and_review_evidence.sql','b00c7a0bce3457512bd017620c8f18cee759d250ee8f139a79b05361223dd592'),
  ('1','20270120679705','20270120679705_mixed_dynamic_price_consent.sql','8ea26c0f77149e1b5c6ab0397b96cc3e2c1e628bf797029d80039344555f954e'),
  ('1','20270120679708','20270120679708_withdrawal_verified_scope.sql','05c8cdfd74d7865635aee65ffa3eb274119d90b082c5fb4b210d5e2b030563b1'),
  ('1','20270120679800','20270120679800_registry_recipient_receipt.sql','175597c892a2bc46b14fb7af56d5ae7350fd3b32c479b65181737b9c4244d3ac'),
  ('1','20270120679801','20270120679801_registry_recipient_row.sql','512fcd113420056511ef2945975b135a6b369208a6d304946c3d016dad0eef49'),
  ('1','20270120679802','20270120679802_recipient_call_timeout.sql','73086213e52e123e441f088c9f0b679e31a541581d1c2c903da85aab7afcb933'),
  ('1','20270120679803','20270120679803_empty_certificate_rows.sql','b4796671715579b92edeef5b81c52ec37f195d369677e178006377c8d19e6da1'),
  ('1','20270120679850','20270120679850_metering_mail_cases.sql','852f616e9ca5048d6996079de0a88f6116ee4d0b86d47d87d9708514dbc6390d'),
  ('1','20270120679900','20270120679900_case_overview.sql','0ae25b3050503e28ae0a2e53170831219891ad53757881bc5b8187e7b20c00b5'),
  ('1','20270120679901','20270120679901_case_read_policies_once_per_query.sql','4b9c57c46dc43d20cee00be962955d190d64a1839b4644eede43c739037c082c'),
  ('1','20270120679902','20270120679902_customer_metering_days.sql','ef757239b721464d3b0d23e74637616ac80c26c48b38396d9305605dc59d7bae'),
  ('1','20270120679950','20270120679950_manual_mail_original_part.sql','2ee92121f544098d184d60258780decf62f266695fc3f763fa4626b1a063c996'),
  ('1','20270120679951','20270120679951_manual_mail_model_runs.sql','8a7ecdea649f9bb2087ed5a28a2fdf7233a18783e9bb35250faed3d6c0f65457'),
  ('1','20270120679952','20270120679952_manual_mail_event_source.sql','79c50d1023c56fcd0dc8cd7ac1863c4c378a3d171d9e06ccb66973d36e9087df'),
  ('1','20270120680050','20270120680050_first_mail_approval_page.sql','85c480818588a9805088a2dd898d43498099ee022748446706348f88c34dcbc4'),
  ('1','20270120680051','20270120680051_first_send_owner_assignment.sql','378fddc30728de5fea5fee90c1cec013edf787c2a983605e2827f852aae02bfa'),
  ('1','20270120680052','20270120680052_first_mail_never_stuck.sql','c6073688fe452b520ea285773c91626580f37117af2dd824f1ce07c405c42a02'),
  ('2','20270120680220','20270120680220_issuer_crl_lists.sql','3359fa976577e55a0143a2adaa23c2a65f16c70aee59b6819b0673b8dcaf6a53'),
  ('2','20270120680221','20270120680221_registered_recipient_trust.sql','6f019351e2cfe1d5b05f973fa725acd1103cbcf03bd47a653951296455d8e701'),
  ('2','20270120680222','20270120680222_existing_recipient_receipts.sql','386e702b12474fc2e2f73d6dc04cf994a9b869a9f7ebb5e610461caa6259034a'),
  ('2','20270120680225','20270120680225_certificate_route_move.sql','9fdf5f86bb239bde5ca66c03e675820a4677f32cf44ec11369a9fd1c00859209'),
  ('2','20270120680226','20270120680226_recipient_address_change.sql','523791cfc7777c6c3813b3ae6dd91fa48b5d8d5bc4e72600a83edd111f06f85d'),
  ('2','20270120680240','20270120680240_moved_grid_owner_route_opens.sql','1a401d739d4fff84cb3cb7d5125cc17596a4cdfc4d1b103864440d64785ba41b'),
  ('2','20270120680241','20270120680241_grid_owner_send_approval.sql','e3854fc67f9ffa5a4acbf845edb987fdb52fea5ac9b23ed7c07456741c93c3b2'),
  ('2','20270120680242','20270120680242_reopened_route_keeps_registry_link.sql','f2d40db4c7407d9b2d9ae5692934f05257832d1d84306a7275452237f4642d0e'),
  ('2','20270120680243','20270120680243_approved_snapshot_reads_one_row.sql','090de58f49c5884507d9a83963ea13b574137bc8fa1b006acba1247a9b53578e'),
  ('2','20270120680260','20270120680260_ediel_e66_readiness_batches.sql','184fc285a962da9d0c1771927f6ee8343f0e11e76192260d842722da99a1fb3b'),
  ('2','20270120680261','20270120680261_ediel_e66_point_gate_batches.sql','a1715b6b9c21ad7457329ae3d04a43d5763b4c37b7dbb837f98875e156e135cb'),
  ('2','20270120680262','20270120680262_ediel_e66_reply_between_turns.sql','3f4c876ba2d09c5358d5bd40e484930aebe4fdcb3c58d205eba0c1d35b019fb1'),
  ('2','20270120680263','20270120680263_e66_value_lookup_by_key.sql','638de5de5627a90fda2bcc3c7216b00cc7b45a5385163b3365c441d94316cf9a'),
  ('2','20270120680300','20270120680300_market_bulk_coverage.sql','5fed4e2248d427e388bf6c52864766c2dae8c90ea5652b93c7c297cce5df11c6'),
  ('2','20270120680320','20270120680320_invoice_file_preview_parts.sql','f2b67fe39935bfc9245ad0c9c8976dd3d325e0a6ba8ff46ef7d3df08853969cd'),
  ('2','20270120680340','20270120680340_ack_deadline_text.sql','cd876f9aa92ab478d0fdb923074c34818d32878ee3973d9da21227beb9ebd50a'),
  ('2','20270120680370','20270120680370_company_form_replay.sql','6cb2c705aaef38ce4d6b8fe6b43fe9d6a6589fe88578643926cdb5ce4f3784b4'),
  ('2','20270120680380','20270120680380_tgt_run_data.sql','c0b35103166cf88c426a4d694acf0a623c6ac4a20dfbe86c78039f6497342d32'),
  ('2','20270120680500','20270120680500_billing_month_same_clock_after_end.sql','eba276d2f2b70cc3b93184f7041e3d2d0050fd90195a711c3f021665fa0a82df'),
  ('2','20270120680501','20270120680501_portal_month_same_clock_after_end.sql','bc663285b72d3525beb3a15a3bc098c43b9922569bb752412cca547100c9e072'),
  ('2','20270120680502','20270120680502_production_market_day.sql','c16b4a5015500fe9a2baa1654ee44b65636f04404416009ab37a8b40e1d27990'),
  ('2','20270120680503','20270120680503_negative_spot_market_day.sql','8cbdf401c2be6569615363e74670170861c11dbe0a64330698a323ae9ac5cae1'),
  ('2','20270120680510','20270120680510_estimated_consumption_billing.sql','6b1ac1ecf62b61968193046a6ef6800e6a2929328b4af920a3d85410882fe0d5'),
  ('2','20270120680511','20270120680511_contract_notice_days.sql','d757c9c98421982ab922ce662b53e315fb530464e1b9451afed10007cbac5fd9'),
  ('2','20270120680515','20270120680515_mail_values_to_billing.sql','b8bfc0c819a77fcd7146ca9098875ef2595e01fb18b453d1f51bef714bf6ba98'),
  ('2','20270120680520','20270120680520_stopped_mail_ways_out.sql','429153bdab8d68176e4420d8c080bc4f55f3580f033f74203cc54e4a0c869fd5'),
  ('2','20270120680530','20270120680530_answer_alarm_mail.sql','3407d5e824cac8046b3911d0d81dd4e0f1619d7172f2fd08158aa7941c5c342f'),
  ('2','20270120680540','20270120680540_answer_grid_owner.sql','0304077503f188f344bdf81099d274400d491864e2242cbb39558fd131513608'),
  ('2','20270120680550','20270120680550_manual_mail_reply.sql','acee8567a86936b11295db5e2ba1392158bce2291b59e7e56b4e0c6fd4605ccf'),
  ('2','20270120680560','20270120680560_company_power_of_attorney_signer.sql','cd72fcfb481796d7ecd79b30ba0885509955f900845f1e6b47ddbdf309440ecc'),
  ('2','20270120680561','20270120680561_legal_override_actor_check.sql','f6343c83d8266bc5e889820fd156ac870e98c6ce2f7ad34fdb96ff5fb5f2128e'),
  ('2','20270120680562','20270120680562_confirmed_move_out_billing.sql','a283671fac33506c797f308675588b84e0e71b0227a0140fe1b3cc4dfb1cbe53'),
  ('2','20270120680563','20270120680563_offer_notice_days.sql','3c2c2583114025e06d70fe029693c66fac1a2b9180a132a1757c1811426a2978'),
  ('2','20270120680564','20270120680564_portal_address_receipt.sql','5768611226c4c60f067be295885be9b5acb4ad773bfed90a46d49f70f65f72e9'),
  ('2','20270120680565','20270120680565_release_export_evidence.sql','dfa969d0b70897af2a5d2c10c3780d06d182e66f3a4275abaf442c49013f3270'),
  ('2','20270120680569','20270120680569_control_tower_counts.sql','619f1612ef208ae136861c9c399d1b8cb99c032f0ec81d9bd2a19a8a36068e9a'),
  ('2','20270120680570','20270120680570_platform_mail_freeze.sql','2f4626fb09af2d7a65c0b563b4ed87667368d2f36e8a9afa44dc29d13eadd2a4'),
  ('2','20270120680571','20270120680571_public_contract_backfill_super_admin.sql','082e0cde9b8a3f9b682bfb336512cbaeb6e723aa83f317076cfe40ba243823b7'),
  ('2','20270120680600','20270120680600_ended_supply_contract_utc.sql','7cb4217aa47f8b717e054468e444177db447e98a49f1b9f5171cf65fc7b97589'),
  ('2','20270120680601','20270120680601_supply_reception_answer_alarm.sql','869f47ffa5a331aae0ba74eaf5097bc5d1ff9d1c2e84166465b5ad164eeba230'),
  ('2','20270120680602','20270120680602_supply_reception_alarm_coverage.sql','727566a9a1b79519d33d19ab578ce4a93ccf85081675ff4352a34bd5ce74d154')
), evidence as (
 select e.*, l.version is not null as installed, l.name as ledger_name, l.version as actual_version,
   r.receipt_id, r.source_file_sha256, r.recorded_input_sha256
 from expected e
 left join supabase_migrations.schema_migrations l on l.version=e.version or l.name in(e.filename,left(e.filename,-4))
 left join public.ops_migration_provenance_receipts r on r.applied_ledger_version=l.version
   and r.applied_ledger_name=l.name and r.canonical_filename in(e.filename,'supabase/migrations/'||e.filename)
)
select wave, version, filename, actual_version, ledger_name, sha as git_sha256,
 case when not installed then 'ej registrerad'
      when count(*) over (partition by version)>1 then 'flera registreringar'
      when ledger_name is null or ledger_name not in (filename,left(filename,-4),substring(filename from 16 for length(filename)-19)) then 'kontrollera namn'
      when count(receipt_id)=0 then 'saknar filkvitto'
      when count(receipt_id)>1 then 'flera kvitton'
      when bool_and(coalesce(source_file_sha256=sha and recorded_input_sha256=sha,false)) then 'stämmer'
      else 'kontrollera avvikelse' end as result
from evidence group by wave,version,filename,sha,installed,ledger_name,actual_version order by version;

-- Jämför hela listan mellan körningarna. Saknad klassning eller oavsiktligt utökad åtkomst stoppar nästa steg.
select c.relname as table_name, k.kind, c.relrowsecurity as rls, c.relforcerowsecurity as forced_rls,
 r.rolname, has_any_column_privilege(r.oid,c.oid,'SELECT') as can_select,
 has_any_column_privilege(r.oid,c.oid,'INSERT') as can_insert,
 has_any_column_privilege(r.oid,c.oid,'UPDATE') as can_update,
 has_table_privilege(r.oid,c.oid,'DELETE') as can_delete
from pg_class c join pg_namespace n on n.oid=c.relnamespace
left join public.platform_table_classification k on k.table_name=c.relname
cross join pg_roles r
where n.nspname='public' and c.relkind in ('r','p') and r.rolname in ('anon','authenticated','service_role')
order by k.kind nulls first,c.relname,r.rolname;
select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as signature, p.prosecdef,
 r.rolname, has_schema_privilege(r.oid,n.oid,'USAGE') as schema_usage,
 has_function_privilege(r.oid,p.oid,'EXECUTE') as can_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join pg_roles r
where (n.nspname='public' or n.nspname like 'gridex\_%') and p.prokind in ('f','p')
 and r.rolname in ('anon','authenticated','service_role')
order by n.nspname,p.proname,signature,r.rolname;
rollback;
