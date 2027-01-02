# 132 · Mobil och tillgänglighet

Urvalet följer tio kundtjänstflöden och fem bolagsflöden i arbetsytan. Besöksstatistik saknas. Sökvägar, roller och förväntade rubriker finns i `e2e/browser/admin-mobile-local.spec.mjs`.

Använd en isolerad lokal app med lokal databas och syntetiska kunder. Stäng av utskick. Starta appen själv och sätt GRIDEX_E2E_BROWSER_BASE_URL till den lokala adressen. Använd två vanliga personalkonton i ett aktivt provbolag. Kundtjänst behöver rätt att läsa ärenden, kunddata, fullmakter, meddelanden och uppgifter samt registrera kunder. Bolagsansvarig behöver tillgång till fakturor, avtal, bolag och analys. Inget konto får vara plattformsadministratör. Sätt GRIDEX_LOCAL_SUPPORT_EMAIL, GRIDEX_LOCAL_SUPPORT_PASSWORD, GRIDEX_LOCAL_COMPANY_EMAIL och GRIDEX_LOCAL_COMPANY_PASSWORD lokalt.

```bash
GRIDEX_LOCAL_MOBILE=1 ./node_modules/.bin/playwright test e2e/browser/admin-mobile-local.spec.mjs --project=chromium --workers=1
```

Varje sidprov kontrollerar rätt destination och rubrik vid 390 × 844, ett huvudområde, sidbredd, hopplänk, tangentbordsfokus och axe. Tiden gäller navigering till synlig rubrik, inte full interaktivitet. Ett separat prov kontrollerar nekad plattformsåtkomst.

## Manuell kontroll på varje sida

1. Starta VoiceOver eller NVDA. Följ rubriker och landmärken till huvudinnehållet. Bekräfta att sidnamnet läses en gång och att formulärfält, obligatoriska värden, tabellhuvuden och knappar har begripliga namn.
2. Använd Tab och Skift+Tab genom filter, listor och menyer. Kontrollera synlig fokusmarkering, öppning med Retur, stängning med Escape där det gäller och att fokus återvänder. Prova långa namn och 200 procent zoom.
3. Prova tom träff och ogiltig inmatning utan att skicka riktiga uppgifter. Kontrollera uppläsning av status och fel samt att tabeller går att rulla utan att hela sidan flyttas.
4. Redovisa per sökväg, roll, hjälpmedel och version. Markera en sida godkänd först när både webbläsarprov och manuell kontroll passerat.
