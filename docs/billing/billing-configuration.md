# Faktureringsinställningar per elhandelsbolag

Ägarbeslut 2026-12-02. Varje elhandelsbolag (tenant) anger själv sina betalvillkor och sin
fakturaprofil i OPS under **Fakturering → Faktureringsinställningar** (`/admin/billing/settings`).
Beredningen fryser värdena, både för samlingsfakturor och för enskilda fakturor. Tidigare fanns ingen produktväg som skrev dem;
de sattes bara i ett separat driftsättningssteg.

## Vad som sparas och var

Inga nya kolumner. Värdena sparas i `companies.billing_settings` under de nycklar som
beredskapsägaren (`lib/billing/invoiceReadiness.ts`) redan läser:

| Fält i OPS | Nyckel | Tillåtna värden |
| --- | --- | --- |
| Betalvillkor (dagar) | `payment_terms.due_days` | heltal 20–90 |
| Hur fakturor skickas | `invoice_profile.distribution_method` | `customer_choice`, `email`, `postal` |
| OCR-referens | `invoice_profile.ocr_policy` | `invoice_number`, `provider` |
| Betalningsreferens | `invoice_profile.payment_reference_policy` | `ocr`, `invoice_number` |
| (sätts av servern) | `invoice_profile.id` | `ops:<bolags-id>:r<revision>` |
| (sätts av servern) | `invoice_profile.status` | `active` |
| (sätts av servern) | `settings_revision` | `{ number, saved_at, saved_by }` |

Andra nycklar lämnas orörda. Det gäller särskilt `invoice_profile.consolidation`, alltså
samlingsfakturans nummerserie och utfärdarbehörighet. Gridex kopplar den vid driftsättning
tillsammans med `company_number_sequences`. Sidan visar bara om serien är kopplad.

`customer_choice` betyder att kundens valda leveranssätt i avtalet gäller. Beredskapen kräver
då bara att någon leveransväg finns. `email` och `postal` stoppar kunder som saknar e-post
respektive komplett adress.

OCR- och referenspolicyn registreras och fryses med varje faktura. I dag räknar ingen kod fram
någon OCR utifrån dem. Nordfin-XML saknar OCR i väntan på ett beslut om hur den ska utfärdas.

### Utställare

Utställaren är juridiskt namn, organisationsnummer, momsnummer och adress. Den hämtas från
bolagsuppgifterna och har en enda skrivare: Bolagsinställningar
(`app/admin/company-settings/actions.ts`). Den skrivaren bygger också om juridikprofilen och
Luhn-kontrollerar organisationsnumret. Faktureringssidan visar uppgifterna skrivskyddat och länkar dit.

Bank-, bankgiro-, plusgiro- och IBAN-uppgifter, liksom logotyp, ingår inte i någon faktura som
produkten skapar. Betalningen går via fakturapartnern, och samlingsfakturans dokument saknar
betalningsmottagare. Därför finns inga sådana fält här. Samma sak gäller dröjsmålsränta och
påminnelseavgift, som inte är modellerade.

## Skrivvägen

1. **Server action** `saveBillingSettingsAction` (`app/admin/billing/settings/actions.ts`):
   - kräver `billing.settings.manage`;
   - tar bolaget från den serververifierade bolagsvalskontexten (`resolveAdminSelectedCompanyReadScope`),
     aldrig från formuläret;
   - nekar om sidan visades för ett annat bolag (`expected_company_id`);
   - kräver att bolaget är i drift och validerar formuläret på servern
     (`parseBillingSettingsForm`).
2. **Enda skrivare i databasen** `public.gridex_save_company_billing_settings_v1`
   (migration `20261203100000_company_billing_settings_command.sql`, endast `service_role`). Den gör följande:
   - kontrollerar `gridex_actor_has_company_permission(aktör, bolag, 'billing.settings.manage')`;
   - validerar igen;
   - låser bolagsraden;
   - kräver förväntad revision, annars `40001 billing_settings_revision_conflict`;
   - skriver nytt profil-ID och `revision+1`;
   - skriver en rad i `audit_logs` (`billing_settings_updated`) med före- och eftervärden i samma transaktion.

   En likadan sparning skriver ingenting och ger ingen revisionsrad.

## Behörighet

`billing.settings.manage` registreras i `permissions`. Den tilldelas uttryckligen `super_admin`,
`company_admin` och `admin` (`role_permissions`). Samma roller får den i den nativa personalprofilen
`gridex_staff_role_profile_v1` och i `ROLE_PERMISSION_PROFILES`. Migrationen lägger till
behörigheten ovanpå den profil som redan är applicerad, så profilbehörigheter från tidigare
migrationer behålls. Läsare med `billing_underlay.read` ser sidan skrivskyddad.

## Versionering och frysning

- Beredskapsägaren läser bolagsraden **en gång per körning**. Värdena löses med
  `resolveBillingTermsAndProfile`, som också används av OPS-sidan. Ordningen är först bolagets
  sparade nycklar, sedan äldre alias och till sist leverantörsanslutningen. Ägaren fryser sedan
  `billing_configuration_v1` med `billing_configuration_snapshot_sha256` på varje ofryst och
  fakturerbart underlag.
- Snapshoten är oföränderlig (trigger `billing_underlays_immutable_configuration_snapshot`).
  Samlingsberedningen fryser bara underlag utan hash (`lib/billing/invoiceReviewPrepare.ts`).
- En ändring gäller därför underlag som fryses efter ändringen. Redan beredda fakturor och redan
  frysta underlag behåller sina värden. Profil-ID:t i snapshoten visar vilken revision som användes.
- Begränsning: frysningen sker vid första beredningsförsöket. Om det försöket nekas av ett annat
  skäl, till exempel saknat leveranssätt, behåller underlaget de värden som frystes då.

## Enskilda fakturor, filer och API-leverantörer

Ägarbeslut 2026-12-02: bolagets betalvillkor gäller all fakturering, inte bara samlingsfakturor.

- **Beredning** (`createDraft` i `lib/billing/invoiceReviewPrepare.ts`) läser underlagets frysta
  `billing_configuration_v1` i exakt detta bolag. Ett ofryst underlag fryses en gång genom samma
  beredskapsägare som samlingsvägen (en frysning per körning). Ett fryst underlag fryses aldrig om.
  Dagarna och fakturaprofilen skrivs in i fakturans beräkningssnapshot
  (`payment_terms: { due_days, source: 'company_billing_settings' }`, `invoice_profile`,
  `billing_configuration_snapshot_sha256`). Snapshoten är hashad och oföränderlig.
- **Saknade inställningar** stoppar beredningen innan priset låses och innan något utkast skrivs.
  Felet länkar till `/admin/billing/settings`. Det finns ingen standardterm.
- **Godkännande** fryser dagarna från fakturans beräkningssnapshot med `basis: 'company_settings'`.
  Det läser aldrig levande inställningar. Databasen
  (`gridex_invoice_approval_payment_terms_valid_v1`, migration `20261203100100`) kräver att dagarna är
  lika med både fakturans beredda dagar och underlagets frysta konfiguration i samma bolag. Hashen
  måste också vara bunden till fakturan.
- **Fil och utskick** läser bara godkännandets frysta dagar. Det gäller filexport/Nordfin
  (`due_date`) och Capway (`paymentConditionDays`, förfallodatum).
- **Minst 20 dagar** (ägarbeslut 2026-12-02) gäller alla fakturor oavsett leverantör (Nordfin, Capway, fil).
  Golvet spärras vid sparning (`gridex_save_company_billing_settings_v1`, felet `billing_settings_invalid`),
  vid beredning (`createDraft` nekar ett fryst underlag utanför 20–90) och vid första godkännandet
  (`gridex_invoice_approval_payment_terms_valid_v1`), migration `20261203100200`. Utskicket ändrar aldrig
  termen. Redan sparade eller frysta värden under 20 skrivs inte om; sparade inställningar visas som
  saknade betalvillkor tills bolaget sparar 20–90 dagar.
- **API-leverantörer.** Ingen leverantörsterm används för nya fakturor. Det finns inget dokumenterat
  leverantörsavtal i repot som kräver en egen term. Capways tidigare konsumentgolv på 20 dagar
  (`configuredPaymentDays`) gäller bara äldre godkännanden; för nya fakturor gäller det gemensamma golvet
  ovan, spärrat vid sparning, beredning och godkännande. Termen får aldrig ändras tyst vid utskick.
- **Äldre fakturor**, som bereddes före ändringen och saknar `payment_terms` i beräkningssnapshoten,
  behåller den tidigare regeln. Filer får 20 dagar (`INVOICE_FILE_DEFAULT_PAYMENT_DAYS`), och
  API-leverantörer läser sin anslutningsterm vid utskick. Ingenting skrivs om i efterhand.

## Beredskap i fakturavyn

`/admin/billing` visar en åtgärdbar notis med länk till inställningarna i två fall: när bolagets
inställningar saknas, och när en beredning nekades med `invoice_group_issuer_terms_missing` medan
inställningar saknas. Är inställningarna kompletta visas det vanliga felmeddelandet.

## Bevis

- `__tests__/billing-settings-model.test.ts`: validering och att sparade värden löses som vid frysning.
- `__tests__/billing-settings-command-sql.test.ts` (PGlite, riktig migration): behörighet i rätt bolag,
  validering, versionering, revisionsrad, bevarade nycklar, grants och profilparitet.
- `__tests__/billing-settings-action.test.ts`: nekad roll, annat bolag, serverfel, sparning.
- `__tests__/billing-settings-pages.test.ts`: notisen i fakturavyn och inställningssidan.
- `scripts/billing-consolidated-invoice-native.test.ts` (nativ stack): inställningarna sparas genom
  den nya skrivaren. Samlingsfakturan bereds med de frysta 30 dagarna. En senare ändring
  (revision 2) ändrar inte den beredda fakturan.
- `__tests__/invoice-review-prepare-delivery.test.ts`: en enskild faktura fryser bolagets 30 dagar, en senare
  ändring påverkar inte den, saknade inställningar nekas med länk, och ett annat bolags konfiguration används aldrig.
- `__tests__/invoice-approved-purchase-receipt.test.ts` och `__tests__/invoice-file-delivery-snapshot.test.ts`:
  godkännandet, Capway-utskicket och filen bär de frysta dagarna; redan godkända äldre värden läses oförändrade.
- `__tests__/billing-payment-terms-minimum-sql.test.ts` (PGlite, riktig migration `20261203100200`):
  19 dagar nekas, 20 och 90 accepteras vid sparning och godkännande, frysta äldre värden lämnas orörda.
- `__tests__/invoice-approval-company-payment-terms-sql.test.ts` (PGlite, riktig migration `20261203100100`):
  patchen av godkännandekommandot och databasregeln för betalvillkor.
