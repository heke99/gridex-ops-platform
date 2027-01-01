# Webbens steg 1 – bekräfta pris och betalning och koppla rätt kund till portalen

## Förslag till PR-text

`heke99/gridex-web`, gren `codex/webbsamling-20270102`, granskningsversion `c59878720402e9013daf3a91e5ac1c1351bb9519`.

Efter stora Ops-vågen `49632e12360416e1f9b149ce4757bdc24fd4dac5` ska webbens egen migrering `20270101100000_signed_checkout_portal.sql` vara på plats före den nya webbkoden.

Kunden får information om riskerna med tim- och kvartspris och måste godkänna dem separat. Vid privatkundens köp av el knyts betalningsbekräftelsen till de visade villkoren. Eventuell frivillig betalning vid negativt pris för inmatad el har ett eget, tomt val.

En ansökan som väntar på besked behåller samma försök vid omladdning. När Ops senare bekräftar underskriften sparas beviset och det eventuella portaljobbet tillsammans. Ett befintligt jobb måste höra till samma kund. Äldre ansökningar utan underlag för portaljobb kan fortfarande få sitt kvitto.

Uppsägningstid i dagar ingår i steg 2. Behåll dagmallarna avstängda.

## Checklista för ansvarig vid leverans

- [ ] Bekräfta att stora Ops-vågen är ute och att rätt API-utgåva har publicerats. Kör först webbens migrering `20270101100000` i webbens databas. Verifiera att kolumnen `portal_seed` och den uppdaterade funktionen `gridex_confirm_checkout_status_readback` finns. Avbryt vid fel.
- [ ] Kör `npm run api:sync` i en ren webbkopia efter publiceringen. Jämför ändringarna med granskningsversionen ovan. Kontrollera alla fem dokument, genererade typer och att `live_sync_verified` är sant. Kör `npm run api:preflight`, `npm run typecheck` och `npm run build`. Anteckna den slutliga webbversionen. Två oberoende granskare ska godkänna samma slutliga SHA, även om bara synkfilerna ändrats.
- [ ] Prova i testmiljö med påhittade uppgifter och spärrade utskick. Kontrollera att timpris, kvartspris och mix med dynamiskt pris kräver aktuellt samtycke, att byte av offert kräver ny kontroll och att fast pris och månadspris fungerar utan extra ruta.
- [ ] Prova privatkundens betalningsknapp med och utan inmatning. Ändrade villkor ska kräva ny bekräftelse. Prova båda svaren på det frivilliga valet. Utan särskilt samtycke gäller golvet noll. Kontrollera även att företag och rena produktionsavtal inte får privatkundens nya betalningsfält.
- [ ] Prova gäst och befintligt konto med direkt och fördröjt besked. Vid väntan, avslag eller saknat signaturbevis ska inget portaljobb skapas. Med rätt signatur och aktiverad portal ska upprepade besked ge ett enda jobb. Prova fel kund, avstängd portal och en äldre ansökan. Vid misslyckad lagring av ett nytt jobb ska ansökan förbli väntande.
- [ ] Kontrollera att ett avbrutet återförsök inte blockerar nästa jobb. I kundservice ska för många försök (429) och tillfälligt tjänstefel (503) ge olika besked och en väntetid. Dokumentera resultat utan kunduppgifter. Stoppa leveransen vid avvikelse och låt väntande försök ligga kvar för avstämning.

## Befintliga lokala prov

De fem API-dokumenten stämmer lokalt med stora vågens innehåll efter att förbrukningssvaret formaterats som i Ops. Granskningsversionen är förberedd för dokumentutgåva `2026-12-29.1` men saknar verifiering mot publicerat API. Den lokala jämförelsen ersätter inte synkroniseringen.

Tidigare lokala prov på steg 1 gav 11/11 för dynamiskt pris, 6/6 för betalningsbekräftelse, 2/2 för väntande försök, 1/1 för portaljobb och 47/47 för befintligt konto. Migreringskontrollen omfattade 85 filer. Även återhämtning efter sparad ansökan (`npm run test:post-commit-durability`) och första portalkopplingen (`npm run test:portal-first-link`, 45 + 12 prov) gick igenom lokalt med spärrat nät. Kör om berörda prov efter synkroniseringen.
