-- Före 20270120680220–20270120680571, efter stora vågens 106 migreringar.
-- Endast kontrollsummor för funktionskod. Alla 24 spärrarna använder pg_proc.prosrc.
-- För 680226 och 680570 kommer funktionen från en tidigare fil i samlingen.
-- Där jämför vi prosrc ur den filen (mellan $$) med nästa spärr. Ingen av dem
-- kräver att den nya versionen redan finns i databasen. 680520 kontrollerar
-- dessutom databasens ingångsversion av gridex_first_mail_overview_v1.
-- Inför 680571 beräknas texten efter båda ändringarna i 680563 på ingångsversionen.
-- En saknad funktion i databasen ger avviker utan att övriga rader försvinner.
with krav(migrering, funktion, väntade_summor, källa, filsumma) as (
 values
  ('20270120680220', 'gridex_certificate_trust.crl_sources_v1()',
   array['4a5a6bb101e8f719eb6481335c475714', '35f0b3d190187c20dd03cd2ca3e6acb1'], 'databas', null),
  ('20270120680220', 'gridex_certificate_trust.crl_snapshot_record_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)',
   array['baae9ad52dd774410853d5538ce37def', 'a97720dda9e316ed9be584b753688c88'], 'databas', null),
  ('20270120680220', 'gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)',
   array['07919867014529b7f3d44ad8323f9476', 'c91115114a1d5c25918e28458ea66601'], 'databas', null),
  ('20270120680220', 'gridex_certificate_trust.recipient_revocation_listed_v1(uuid,public.ediel_certificates)',
   array['8c1bb0b1c394afdc52a315326742b04f', '8351a48bde5765ea2be7720ed3ff4504'], 'databas', null),
  ('20270120680220', 'gridex_certificate_trust.crl_alarms_v1()',
   array['c39f0e559eb558c7daad2c745169d435', '929376998abe998fb2ba7c3b6bbdb50f'], 'databas', null),
  ('20270120680221', 'gridex_certificate_trust.read_v1(uuid,text,text)',
   array['974b9f0a5567d6bb3088b36b5f3be629', '1a8e07e82e0b39390b3ac71de8e36938'], 'databas', null),
  ('20270120680221', 'gridex_certificate_trust.certificate_alarms_v1()',
   array['98473f0e777df5ff94c09b721a053f15', 'ddaa1e3109802bc576c9553ea0fcd54d'], 'databas', null),
  ('20270120680222', 'public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid)',
   array['4af9e02b2c2d3693a14258e3223965c8', 'aa9a31b1a20d3121d662ec8a9b6d4019'], 'databas', null),
  ('20270120680222', 'public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)',
   array['2c25224f4b4fed76fb853008c8382705', '3ee53199bbe194cf21ae8d1e759ced79'], 'databas', null),
  ('20270120680222', 'gridex_certificate_trust.project_recipient_lookup_v1(uuid,uuid,uuid,text)',
   array['064a1b5dcb1b36d7a1dd51c7a0422faa', '74b79745d1f6e4b952f03546864ff0d6'], 'databas', null),
  ('20270120680222', 'public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb)',
   array['fafd4b2847d719dbc1a50c3cb9d82f73', '0fe7f809d779c582f63d96a87e20028d'], 'databas', null),
  ('20270120680222', 'public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb)',
   array['d2bb304d9a57d87f31e4b9d90627a717', 'e4e9d4f37aa44825c003549655c8b735'], 'databas', null),
  ('20270120680222', 'public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer)',
   array['5fec8c031fbfca55ee4cb080b741ad8e', '173e292cfd53fd5fc4a36aa5bc13c153'], 'databas', null),
  ('20270120680226', 'gridex_certificate_trust.existing_recipient_v1(text,uuid)',
   array['d4a7e400558c3b7d950189b21d48c194', 'ada916a152641483f686fb5a0ad9e916'], 'migrering 20270120680222', 'd4a7e400558c3b7d950189b21d48c194'),
  ('20270120680260', 'gridex_billing_source.basis_v1(uuid,uuid)',
   array['685b7a81f3f138410f542bbc475fe04e'], 'databas', null),
  ('20270120680260', 'gridex_received_sources.billing_supply_basis_v1(uuid,uuid,timestamptz,timestamptz)',
   array['491f20cb184d27060b8e65e4873295e5'], 'databas', null),
  ('20270120680260', 'public.gridex_read_e66_readiness_batch_v1(uuid,text,uuid,uuid,uuid,uuid,integer)',
   array['af2460b61aaf9d9b5b2f4b9028ad2ee0'], 'databas', null),
  ('20270120680260', 'public.gridex_consume_dispatched_e66_metering_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)',
   array['d8a5131c8c6707d6a032cf0374b18a6e'], 'databas', null),
  ('20270120680262', 'gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)',
   array['24091a1f786db60672b3d52a77070220'], 'databas', null),
  ('20270120680520', 'gridex_first_mail.follow_hold_v1()',
   array['2fe0defab2d0c3df28249c0ebcc45942060bfb7eb99b7d3228158f467e0dd0a0'], 'databas', null),
  ('20270120680520', 'public.gridex_approve_first_mail_v1(uuid,text,uuid,uuid,text,boolean)',
   array['bec48625134ef123dbd7ab617d2699160fedc9fa6e77b5c2ea4fe294cc9aaa44'], 'databas', null),
  ('20270120680520', 'public.gridex_first_mail_overview_v1(uuid)',
   array['cf1789682bc6281c68c29b2c0e0f2f5b1aae6d7dcfbaa6789bd681254b99834b'], 'databas', null),
  ('20270120680570', 'public.gridex_first_mail_overview_v1(uuid)',
   array['949385421d70fdcfd5f35423195a30d144a16e934df5a1712ccec42b16e4386f'], 'migrering 20270120680520', '949385421d70fdcfd5f35423195a30d144a16e934df5a1712ccec42b16e4386f'),
  ('20270120680571', 'public.gridex_apply_public_contract_backfill_v1(uuid,uuid,uuid,text,uuid)',
   array['01fe63d3004bebf9d296f08ded5279f4bff81dbd0358933f6b783c4025f317e3'], 'databas efter beräknad 680563', null)
),
kontroll as (
 select k.*, case when length(väntade_summor[1])=32 then 'md5' else 'sha256' end as metod,
        case when migrering='20270120680571' then
               pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
                 replace(replace(p.prosrc,'notice_months,auto_renew_enabled','notice_months,notice_days,auto_renew_enabled'),
                         'source.notice_months,','source.notice_months,source.notice_days,'),'UTF8')),'hex')
             when filsumma is not null then filsumma
             when length(väntade_summor[1])=32 then pg_catalog.md5(p.prosrc)
             else pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')
        end as faktisk_summa
 from krav k
 left join pg_catalog.pg_proc p on p.oid=pg_catalog.to_regprocedure(k.funktion)
)
select migrering, funktion,
       case when faktisk_summa = any(väntade_summor) then 'stämmer' else 'avviker' end as resultat,
       källa, metod, array_to_string(väntade_summor,' eller ') as väntad_summa, faktisk_summa
from kontroll
order by migrering, funktion;
