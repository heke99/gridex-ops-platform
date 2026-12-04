# Godkännandets underlag och urval

Gäller OPS-1711-71, OPS-1811B-05, DELIVERY01.05, OPS-1811-08 och OPS-1811B-13.

## Fryst underlag vid godkännande

Ett nytt godkännande sparar `approval.invoice_snapshot` (schema
`gridex_invoice_approval_snapshot_v1`) och `approval.invoice_snapshot_sha256`
på både fakturaposten och fakturaspegeln. Underlaget innehåller exakt de fält som
fakturafilen och API-exporten läser senare:

- kund: id, kundnummer, namn, kundtyp, person-/organisationsnummer, momsnummer,
  e-post, telefon, kanal och kundadress;
- fakturamottagare och fakturaadress från det förberedda distributionsunderlaget;
- anläggning och mätpunkt;
- avtalsuppgifter;
- betalvillkor: bolagets dagar som frystes vid beredningen (`company_settings`, se `billing-configuration.md`). Fakturor som bereddes före 2026-12-03 behåller den äldre regeln: fil 20 dagar, API-leverantör leverantörens inställning vid utskick.

Kolumnlistorna finns i `lib/billing/invoiceApprovalSnapshot.ts`. Databasen jämför
varje del med bolagets aktuella rader under godkännandets lås innan något sparas.
Hashen är sha256 över kanonisk JSON (sorterade nycklar). Filskapande och
API-export läser bara underlaget. En avvikande kopia eller hash stoppar filen.

## Äldre godkännanden

Godkännanden från före underlaget saknar `invoice_snapshot`. De behandlas som
äldre: det de faktiskt sparade används (kundidentitet v1 och det förberedda
distributionsunderlaget), och övriga fält läses som tidigare. Ingen bakåtfyllnad
görs. Ett nytt godkännande kräver nytt underlag.

## Urvalsbundet godkännande

Sidan visar godkännandeknappen med hashen över exakt det urval som servern
skulle godkänna: fakturapost, faktura, beräkningshash, belopp, förbrukning och
godkännandestatus. Servern räknar om urvalet och svarar 409
(`invoice_approval_selection_changed`) om något har ändrats. Godkännandet gör
ingen ny förberedelse. Förberedelse är ett separat kommando
(”Uppdatera fakturaunderlag”). Databasen kontrollerar också varje post mot den
visade fakturaversionen och sparar urvalets hash i godkännandet.

## Avtalstäckning

Avtalstäckningen i underlaget och i faktureringsgrinden börjar vid avtalets
faktiska eller bekräftade start. Om sådan saknas gäller den bekräftade
leveransperiodens start. Planerad start (`starts_at`) används bara som
förhandsinformation.
