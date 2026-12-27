# Ediel efter en databasåterställning

**Låt sändningen vara avstängd tills varje möjlig leverans har stämts av.** Ett meddelande som redan har accepterats hos transportören kan stå som köat i en äldre kopia. Även pausen kan ha försvunnit. Följ även [den allmänna återställningsplanen](../backup-restore-checklist.md) för arkiv, fakturor, övrig e-post och personuppgifter.

## Innan en kopia ansluts

1. Incidentansvarig noterar återställningspunkten och stopptiden i UTC. Pausa varje berört bolag med **Pausa sending** i produktionsberedskapen. Stoppa schemalagda jobb, manuella sändningar, omförsök och gamla arbetare, inklusive dem som kan skapa kvittenser. Kontrollera särskilt `/api/ediel/outbox/process` och inkommande post. Säkra nytillkommen post för senare behandling.
2. Isolera kopian från alla utgående transportvägar redan före start. Håll även gamla instanser isolerade. Kontrollera att inga anrop når leverantören. Ett redan påbörjat anrop kan avslutas efter stoppet. Bevara därför även sena besked. Kontrollera pausen igen efter återläsning i `ediel_production_state` och `ediel_send_locks`.
3. Säkra en oberoende journal för hela luckan och alla försök som var pågående vid återställningspunkten. Använd bevarade transaktionsloggar eller en senare intakt kopia, transportörens journal, arkivkvitton och motpartens svar. Skydda underlagen enligt ordinarie åtkomstregler. Lägg inga råfiler eller kunduppgifter i incidentloggen.

## Avstämning före omstart

| Kontroll | Åtgärd |
| --- | --- |
| Kö och transport | Stäm av `ediel_messages`, `ediel_outbox` och försöken och reservationerna i `gridex_ediel_transport` respektive `gridex_outbound_dispatch`. Sök även efter rader som helt försvann under luckan. Matcha bolag, miljö, juridisk part, transportavsändare, mottagare, originalets SHA-256, UNB, UNH, försöks-id och transportörens meddelande-id. |
| Redan accepterat eller oklart | Sänd inte igen, även om status är `prepared` eller `queued`. Detsamma gäller delvis accepterat, påbörjat, saknad kvittens, arkivspärr eller motsägande besked. Granska i `/admin/ediel/outbox` och meddelandets avstämning. Kontakta transportören och vid behov motparten. En passerad låstid bevisar inget om leverans. |
| Nummer | Kontrollera `gridex_ediel_wire_namespace.reservations` mot samtliga original, även skapade men ännu osända. Stäm av avsändarens nummerserie över alla företrädda bolag. Håll hela den berörda serien avstängd vid lucka. Ett ledigt nummer i kopian kan redan ha använts. |
| Frister | Jämför `ediel_sla_timers` med ursprungliga mottagnings- och sändningstider och kvittenser. Identifiera försvunna, återöppnade och förfallna frister. Eskalera förfallna eller oklara ärenden direkt. Behåll ursprunglig tidsgrund. Starta aldrig om fristen från återläsningstiden. |

**Om bevis saknas eller återställd kö skiljer sig från journalen, behåll isoleringen.** Återläs i första hand en kontrollerad, sammanhängande återställningspunkt med fullständiga försök, kvitton och reservationer. Om en sådan saknas krävs separat beslutad återställning av saknade uppgifter och ny avstämning. Ändra inga statusfält för hand, radera inga lås och använd inte omköning eller nya referenser för att komma förbi en oklar leverans.

Dokumentera avstämningsbeslut per bolag och delad avsändare. Kontrollera att endast styrkt osända, fortfarande giltiga uppdrag är valbara och att inga gamla arbetare körs. Använd ordinarie behörig återstart med aktuell beredskapskontroll och torrkörning via **Godkänn för produktion** eller **Godkänn med bevis från Edielportalen**. Öppna först avstämda flöden och följ upp första körningens unika försök, kvittenser och larm. Stoppa vid avvikelse.

## Upprepa lokalt

Kör `node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-outbox-restore.test.ts` från projektroten. Provet skapar tre syntetiska bolag i PGlite och återläser två fristående databaskopior. Händelsetiderna simulerar två timmar. Provdata representerar transportbesked och frister. Ingen transportör anropas. Provet kör den riktiga köhämtningen och nummerreservationen i engångskopior. Kör aldrig dessa skrivande prov som hälsokontroll i drift.

I den äldre kopian erbjuder kön två poster varav en redan accepterats. Ett gammalt sändningslås övergår till osäker leverans. En försvunnen UNB-reservation tillåter återbruk i annat bolag, en löst frist ser förfallen ut och en ny saknas. I den kompletta kopian erbjuds endast de två osända posterna, nästa hämtning är tom och nummeråterbruk stoppas. Provet visar varför den äldre kopian ensam inte kan garantera enkel leverans. Det verifierar inte leverantörens återställningstjänst eller en verklig sändning.

## När den senaste kopian är för gammal

1. Börja med databasens transaktionslogg (WAL). Återläs den i en separat kopia så nära stoppet som möjligt.
2. Jämför sedan med transportörens acceptansjournal. Kräv samma meddelande-id och SHA-256 för exakt de ursprungliga EDIFACT-byten som hör till försöket. Kontrollera kopplingen mellan transportörens och systemets id, även om journalen avser ett MIME-kuvert.
3. Kontrollera därefter motpartens CONTRL, APERAK och affärssvar i brevlådan. Bind svaret till rätt original och avsändare. Ett mottagningsbesked styrker inte att affären godkändes.

Behandla allt som skapades, köades eller pågick i luckan som möjligen sänt tills motsatsen är styrkt. **Ingen automatisk omsändning.** En handläggare avgör varje meddelande. Vid osäker numrering hålls hela den juridiska avsändarens serie tills alla använda nummer har styrkts. För en delad transportavsändare omfattar kontrollen av UNB samtliga företrädda bolag.

### Förbered journalen

Dokumentera stopptiden när samtliga transportvägar är isolerade. Följ varje försök från före återställningspunkten fram till stoppet, även försök med sena besked. Kontrollera försökets id, transportväg, mottagare, inträde, svar och slutläge. Skilj ett avvisat försök från bevis för att meddelandet aldrig har sänts. Vid luckor, oklara eller delvisa besked, använd `unknown`. Kontrollera även nummer för meddelanden som saknas helt i kopian.

Skapa en lokal UTF-8-fil med ett JSON-objekt. `stop` är stopptiden i UTC med millisekunder. `entries` är en lista med en post per kontrollerat bevis. Flera bevis kan gälla samma meddelande. Exemplet visar formatet med påhittade uppgifter.

```json
{
  "stop": "2026-11-01T10:00:00.000Z",
  "entries": [{
    "companyId": "00000000-0000-4000-8000-000000000011",
    "messageId": "00000000-0000-4000-8000-000000000101",
    "environment": "test",
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "proof": "wal_not_sent",
    "through": "2026-11-01T10:00:00.000Z",
    "keys": [
      {"sender":"41001","application":"","kind":"UNB","value":"I1"},
      {"sender":"41001","application":"I1","kind":"UNH","value":"H1"},
      {"sender":"41001","application":"23-DDQ-PRODAT","kind":"BGM","value":"B1"}
    ]
  }]
}
```

- Ange interna UUID och originalets SHA-256 med små bokstäver. Miljön är `test` eller `production` enligt den isolerade kopian. Använd aldrig en driftanslutning.
- `proof` anger granskat bevis. `wal_accepted` betyder en styrkt acceptans i återläst journal, `transport_accepted` en bekräftad acceptans hos transportören och `counterparty_reply` ett säkert kopplat svar. `wal_not_sent` kräver dokumenterad, sammanhängande täckning fram till `through`, exakt samma tid som `stop`, och att inget transportförsök kan ha nått mottagaren. En tom logg räcker aldrig.
- Hämta varje posts fullständiga `keys` från det oberoende originalet med samma regler som `gridex_ediel_wire_namespace.keys`. UNB hör till transportavsändaren utan applikation. UNH hör till samma avsändare inom utbytet med UNB-numret som `application`. BGM, IDE och DM hör till den juridiska avsändaren och applikationen. Behåll inledande nollor. Använd inte kopians egna nummer för att fylla luckor i beviset.

### Kör läsrapporten

Använd Node 22 och `psql` på den isolerade datorn. Välj en lokal Unix-socket och ett konto som kan läsa hela kopian inklusive de privata journalerna. Kommandot tar socketkatalog, port, databasnamn, användare och journalfil i den ordningen.

```sh
node scripts/ediel-restore-check.mjs /tmp/pg-test 5432 lokal_kopia lasare journal.json
```

Rapporten kör en skrivskyddad transaktion. Den ansluter med lokal autentisering utan lösenordsfråga. Vid fel avbryts körningen med kod 1. Kod 0 betyder endast att rapporten gick att ta fram.

- `summary` räknar meddelanden. `groups` delar upp dem per bolag, miljö och transportavsändare. `messages` ger bedömningen för varje meddelande. `entries` visar positionerna i journalens lista från 1. Identifierare och nummer ersätts med jämförelsevärden. Förvara även rapporten skyddat.
- `sent` betyder bevisat sänt, `unsent` bevisat osänt och `unclear` oklart. Avvikande hash, saknat original, ofullständiga nummer eller motstridiga bevis kräver manuell utredning. Två accepterade försök, även över olika transportvägar, ger ett oklart meddelande.
- `missingNumbers` listar nummer som saknar rätt reservation i kopian. `seriesOwner` visar avsändaren för just det numret. `occupied` betyder att samma nummer i samma serie redan tillhör ett annat meddelande. Kontrollera originalet via journalposten.
- Verktyget läser hela kopians utgående bestånd. Meddelanden utan bevis visas som oklara. Det kan inte upptäcka en rad som saknas i både journal och kopia, intyga filens äkthet eller avgöra att operatören verkligen har täckt alla försök. Det sätter ingen spärr och ger inget sändningstillstånd.
