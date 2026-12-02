# Kreditfakturans referens till originalet – fråga till Nordfin

Status: väntar på svar från Nordfin. OPS-1811C-12, MAIN06.01 och MAIN06.02 är öppna.
Nordfins XML-element för referensen ändras inte förrän XSD:n och en testimport finns.

## Ägarens fråga (ordagrant)

> Hej! Vi behöver den aktuella XML-importspecifikationen och XSD:n för Gridex klientprofil. Vilket XML-element ska en kreditfaktura använda för att peka på originalfakturan, och ska värdet vara vårt utfärdade fakturanummer eller Nordfins eget ID? Skicka gärna godkända exempel för hel- och delkredit och bekräfta vilka teckenregler som gäller för kreditbeloppen. Vi behöver också kunna få ett testkvitto som identifierar den importerade filen och bekräftar att krediten kopplades till rätt originalfaktura.

## Det Gridex redan har internt

Migration `20261203030000_credit_invoice_original_link.sql`:

- `gridex_invoice_groups.credit_original_link_v1(bolag, original-id, originalnummer)` är den
  gemensamma kontrollen för varje kreditväg. Originalet måste finnas i samma bolag, vara
  utfärdat och ha exakt det angivna fakturanumret. Ett original i ett annat bolag ger samma
  fel som ett okänt (`credit_original_not_in_company`).
- Den låsta helkrediten för samlingsfakturor (`gridex_invoice_groups.full_credit_test_issues`)
  bär originalets `invoiceId`, utfärdade `invoiceNumber`, `issuedDate` och hashar i sin
  frysta, oföränderliga kropp (`original`). Tabellvakten
  `full_credit_test_issue_original_link` vägrar en rad vars kropp pekar på fel original,
  fel bolag eller fel nummer, eller vars belopp inte spegelvänder originalets låsta netto,
  moms och brutto exakt.
- Den frysta kroppen är kreditens neutrala fil. Gridex renderar ingen egen PDF för krediten.
- Kredit av en enskild faktura är fortfarande blockerad (409, BILLNEG01.04). När den
  aktiveras ska den använda `credit_original_link_v1` och låsa samma `original`-objekt.

Nordfin-mappningen blir därför en liten ändring: läs `original.invoiceNumber` (eller ett
Nordfin-ID, om svaret kräver det) ur kreditens låsta kropp och skriv det i det element
Nordfin anger.

## Att verifiera när Nordfin har svarat

1. **Specifikation.** Spara XSD:n och importspecifikationen med version, datum och sha256.
   Kontrollera att den gäller Gridex klientprofil.
2. **Element.** Exakt elementnamn, plats i `Invoice`-strukturen och om det är obligatoriskt
   för `InvoiceType` `CREDIT`. Validera en renderad kreditfil mot XSD:n.
3. **Värde.** Vårt utfärdade fakturanummer eller Nordfins eget ID. Är det Nordfins ID måste
   ID:t komma från ett verifierat importkvitto för originalet och låsas på originalet innan
   krediten kan exporteras. Det får aldrig gissas eller slås upp över bolagsgränser.
4. **Hel- och delkredit.** Godkända exempel för båda. Kontrollera att en helkredit
   spegelvänder originalets låsta belopp exakt och hur en delkredit ska anges.
5. **Teckenregler.** Om kreditbelopp ska vara negativa eller positiva tillsammans med
   `CREDIT`, för huvud, rader och moms, och hur noll ska skrivas (aldrig `-0`).
6. **Testkvitto.** Ett kvitto från testimporten som identifierar den importerade filen
   (filnamn eller sha256) och bekräftar att krediten kopplades till rätt originalfaktura.
   Spara kvittot som originalbevis.
7. **Stängning.** Först därefter: ändra `lib/billing/nordfinInvoiceXml.ts`, lägg till test
   mot XSD:n och exemplen och stäng OPS-1811C-12 och MAIN06.01/.02 med kvittot som bevis.
