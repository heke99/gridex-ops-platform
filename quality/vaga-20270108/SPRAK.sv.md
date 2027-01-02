# 41. Enklare svenska för bolag och administratörer

Vi sökte igenom 549 filer med vyer under `app/admin` och `components/admin`. Vi ändrade texter i 110 av dem och i fyra filer med besked efter att någon har sparat eller ändrat uppgifter.

- Bolagskortet visar balansansvarig, avsändaradress och svarsadress. Balansansvarig kräver varken avtal eller dokument.
- Startkontrollen förklarar hur man kontrollerar uppgifter, provkör och godkänner driftstart.
- Vi förenklade bland annat texterna för kundärenden, mätvärden, fakturor, hemsidor och utskick. På flera sidor kan en superadmin fälla ut koder och feluppgifter vid behov.
- Ett tidigare prov väntade sig en äldre text när nätägaren saknar ett kontrollerat certifikat. Provet kontrollerar nu hela beskedet om att systemet söker automatiskt.

## Kontroll

Det nya provet läser alla 549 vyfiler och letar efter de gamla uttrycken från uppdraget. Det provar också rubrikerna på bolagskortet och i startkontrollen samt att en stängd detaljvy inte lämnar ut koder till den som saknar behörighet.

Vi jämförde formulärens namn, inskickade värden, länkar och åtgärder före och efter ändringen. De ändrade värdena gäller visning av text. Vi ändrade ingen migrering. Inga riktiga utskick gjordes.

## Kvar

Sökningen täcker inte alla tänkbara uttryck. Äldre sidor för felsökning, hämtade uppgifter och fel från andra tjänster kan fortfarande innehålla fackord. Alla sidor har inte öppnats manuellt med varje roll. Hela kundkedjan efter textändringarna återstår att kontrollera.
