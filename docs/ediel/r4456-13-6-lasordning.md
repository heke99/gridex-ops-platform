# Lås i Ediel och avräkningen, 13.6

Utgångspunkt är schemat i fb22e2d81. Vid gemensamma lås tas meddelandet före
utkorgen och bytet före avtalet. Ett pågående byte får därför vänta på avtalet
utan att en samtidig kontroll av samma byte håller avtalet. En läsning utan
radlås gäller bara för att hitta rätt nyckel. Länken måste prövas på nytt.

## Kontroll i en tom lokal PostgreSQL

Kör `node scripts/r4456-lock-order.cjs /sökväg/till/socket port mall --before`
och sedan samma kommando utan `--before` med paketet `pg` installerat. Mallen
ska vara en ledig lokal databas med samlingens schema före ändringen. Provets
egen kopia tas bort efteråt. Bara provdata, tid, aktör och versionsbesked
simuleras. Två anslutningar tävlar om samma rader och transaktionslås.
Den första håller nyckel A tills PostgreSQL visar att den andra väntar på den.
Då måste den första kunna ta B. Ett väntande anrop som har tagit B för tidigt
ger 55P03. Utebliven väntan på A gör också provet rött.

| Väg | Före | Efter |
|---|---|---|
| release_holds och gridex_sharing_v_scope_lock_v1 | Förberedelsetid mot sorterad motpart | Båda använder motpartsordning. Inom samma motpart och kund behålls tidsordningen |
| gridex_retry_switch_start_v1 | Byte före avtal | Samma ordning |
| gridex_set_metering_billing_gate och gridex_store_billing_underlay via lock_values_v1 | Underlag och avtal före indirekt kontroll av byte | Även originalet ingår i sorterade meddelanden. Byte före period och avtal |
| ediel_requeue_outbound_new_interchange_v1 | Alla utkorgsrader före meddelandet | Meddelande, syskon efter id, kontroll av länken |
| gridex_ediel_local_wait.bind_outbox_v1 | Utkorg före meddelande | Meddelande, källa och verifierad utkorg i samma bolag |

Vägen för V provas med dess två upprepningslås. Faktureringen provas vid
ingången till låsfunktionen. Inget skickas. Även vid nekat anrop ska väntan
ske på rätt rad. Provet täcker inte varje möjlig körordning.

## Indirekta vägar

- Båda varianterna av bilateral kundkälla och arkivering av begärd ändring
  hämtar nu leveransgrunden före avtalslåset. Den tar meddelande, byte och
  avtal i den ordningen vid normalt byte.
- Granskning av begärd ändring, grund för mottagningsplikt samt
  avtalets mätmetodshändelse via current_v1, ediel_archive_contract_original_source_v1
  och ediel_review_contract_original_source_v1 låser bekräftelsens meddelanden
  och byte först. Vid arkivering är bara avtalet känt före avkodning, så alla
  dess bekräftade byten inom bolaget låses i id-ordning. Behörighetskontroller
  och de två granskade terminalfunktionerna är kvar.
- I slutbekräftelserna är Z04 med Z70 och Z04 med Z24 alternativa grenar.
  De tar inte först avtal och sedan byte för samma objekt. Upprepade lås
  på redan låsta rader, exempelvis vid radering för fel mottagare, ger ingen
  ny väntan. Vid återtag av osänt Z03 används också lås utan väntan.

## Inventering av direkta flervägsanrop

Genomgång av funktionskropparna före ändringen, inklusive skrivningar.
M betyder meddelande, O utkorg, S byte och C avtal. Frågetecken anger delat
lås, utropstecken NOWAIT eller SKIP LOCKED och plus en ny rad. Tabellen visar
ordning i koden. Alternativa grenar och återlås förekommer på samma rad.
Dynamisk SQL och främmande nycklars interna lås kan kräva separat analys.

| Funktion | Före |
|---|---|
| `gridex_bilateral_customer_sources.classified_source_claims_wallclock_v1` | M?C? |
| `gridex_bilateral_customer_sources.source_claims_v1` | M?C? |
| `gridex_bilateral_prodat.bind_switch_h_v1` | MSC?S |
| `gridex_bilateral_prodat.confirm_closure_end_v1` | MC?SM?M?S |
| `gridex_bilateral_prodat.confirm_h_end_v1` | MC?SM?M?S |
| `gridex_bilateral_prodat.confirm_h_start_mixed_v1` | MM?SM?C?S |
| `gridex_bilateral_prodat.confirm_h_start_v1` | MM?SM?C?S |
| `gridex_customer_masterdata.basis_v1` | MC?C? |
| `gridex_ediel_duplicate_responses.create_v1` | MM+O+ |
| `gridex_ediel_duplicate_responses.read_result_v1` | M?O? |
| `gridex_ediel_local_wait.bind_outbox_v1` | OM?M? |
| `gridex_ediel_local_wait.require_policy_v1` | M?M?O? |
| `gridex_ediel_outbox_batches.advance_prepared_v1` | M!O!O |
| `gridex_ediel_outbox_batches.recover_unstarted_v1` | O!M!O!O |
| `gridex_ediel_retention.contract_copy_row_v1` | MC?C? |
| `gridex_ediel_transport.mutate_before_original_basis_v1` | MMO |
| `gridex_ediel_transport.mutate_before_service_origin_v1` | MOO |
| `gridex_outbound_dispatch.mutate_before_observed_clock_v1` | M?OO |
| `gridex_received_reading_expectations.apply_before_live_followup_v1` | MMS |
| `gridex_received_sources.activate_supply_before_source_guard_v1` | SSC |
| `gridex_received_sources.apply_supply_before_legal_context_v1` | MC?SM?M?S |
| `gridex_received_sources.normal_switch_confirm_mixed_v1` | MM?SM?C?S |
| `gridex_received_sources.normal_switch_confirm_v1` | MM?SM?C?S |
| `gridex_received_sources.normal_switch_scope_effect_v1` | MM?SM?C?S |
| `gridex_received_sources.other_supply_scope_effect_v1` | MSM?M?S |
| `gridex_received_sources.release_unsent_switch_z03_v1` | M!S!M!O!OMS |
| `gridex_received_sources.supply_period_source_basis_v1` | MS?C? |
| `gridex_received_sources.supply_period_source_before_internal_site_v1` | MS?C? |
| `gridex_regulated_supply.lock_reception_answer_v1` | O? (bara utkorgens alias) |
| `gridex_requested_changes.context_before_intake_v1` | M?C? |
| `gridex_service_permission.reserve_v1` | MMMO |
| `gridex_supply_rescission.confirm_end_v1` | MC?SM?M?S |
| `gridex_switch_cancellations.context_v1` | MSC? |
| `public.activate_customer_supply_v1` | MSC? |
| `public.claim_ediel_outbox_item` | M?M?OOO |
| `public.ediel_archive_requested_change_source_before_scope_fence_v1` | C?M? |
| `public.ediel_bind_switch_correction_before_method_v1` | MMSC?S |
| `public.ediel_bind_switch_original_before_method_v1` | MSC?S |
| `public.ediel_consume_prodat_mixed_reply_v1` | M?O? |
| `public.ediel_erase_wrong_recipient_content_v1` | MOMM |
| `public.ediel_prodat_retry_outbox_basis_v1` | MO?M? |
| `public.ediel_qualify_bilateral_prodat_switch_preparation_v1` | S?C? |
| `public.ediel_queue_prodat_retry_v1` | MMMO+ |
| `public.ediel_requeue_outbound_new_interchange_v1` | tabell M, sedan O O M M+ O+ |
| `public.ediel_require_switch_original_current_v1` | M?S?C? |
| `public.gridex_enqueue_normal_supplier_switch_v1` | M!S!C!O!O+OM |
| `public.gridex_queue_prepared_supplier_e73_v1` | MO?MO+ |
| `public.gridex_read_customer_calendar_e73_original_v1` | M?O? |
| `public.gridex_resolve_legacy_outbound_route_v1` | S!M! |
| `public.gridex_retry_supplier_switch_outbound_v1` | SM! |
| `public.gridex_retry_switch_start_v1` | SCCS |
