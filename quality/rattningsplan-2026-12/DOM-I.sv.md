# Domar för spår I: inkommande post

Alla sex fallen är rättade. Kö 4 har kontrollerat både hämtning och visning av bilagor i 2111cf3b6.

Migreringarna måste köras före koden. Utan den första går originalbilagor inte att öppna.
Utan den andra fungerar läsningen som förut, men utan kvitton.

| Migrering | SHA-256 |
| --- | --- |
| `20270120679950_manual_mail_original_part.sql` | `2ee92121f544098d184d60258780decf62f266695fc3f763fa4626b1a063c996` |
| `20270120679951_manual_mail_model_runs.sql` | `8a7ecdea649f9bb2087ed5a28a2fdf7233a18783e9bb35250faed3d6c0f65457` |
| `20270120679952_manual_mail_event_source.sql` | `79c50d1023c56fcd0dc8cd7ac1863c4c378a3d171d9e06ccb66973d36e9087df` |

`20270120679952_manual_mail_event_source` hör till OPS-049: databasen nekar en händelse från ett underlag som brevet inte längre har. Brevet slås upp med primärnyckeln och låses medan händelsen skrivs.

Schemafil, databastyper och manifest är inte ändrade. De tas om vid nästa samling.

## Domar

| Fall | Allvar | Dom | Bevis |
| --- | --- | --- | --- |
| OPS-048 | hög | RÄTTAD | Ett brev som inte går att läsa får egna omtag, även när det är markerat som läst, och senare brev tas i samma varv. Efter fem försök prövas det en gång per dygn tills det går att läsa eller har tagits bort. Varv med fel räknas inte som lyckade. Brevlådan visar felet så länge ett brev saknas. Byts brevlådans inställning eller numreras breven om söks de saknade breven upp med sitt brev-id. De som inte hittas visas på sidan med brevlådor tills de hittas. Är listan över saknade brev full fortsätter omtagen ändå. Tre fel i rad avslutar varvet, så att ett driftavbrott inte förbrukar alla brevens försök. Prov: `i-post-hamtning-och-kopplingar`, `manual-mailbox-poll-scheduling`. |
| OPS-049 | hög | RÄTTAD | De två matchningsstegen delar uppslag inom ett brev. Samma brev via två kanaler blir ett ärende när avsändare, ämne, text, bilagor, svarshänvisningar, brevlåda och bolag är lika. En osäker kopia ändrar aldrig något. En verifierad kopia får bara stärka ett ärende som ännu inte är kopplat till ett bolag. Behandlas båda samtidigt kan den osäkra kopian varken skriva över eller ta över det verifierade ärendet, och dess händelse nekas av databasen. Brev-id sparas likadant från båda kanalerna. Skiljer något sig hålls breven isär för granskning som förut. Prov: `i-post-hamtning-och-kopplingar`. |
| OPS-050 | hög | RÄTTAD | Se OPS-093. |
| OPS-090 | medel | RÄTTAD | Hämtningen läser bara den valda bilagan. Behörighet och skyddad kund prövas innan filen läses, och brevet måste fortfarande höra till samma bolag. Kontrollsumma och en åtkomstlogg per hämtning är kvar. Prov: `manual-mail-review-attachment-access`, `i-post-kvitton-sql`. Sidan använder `getManualMailReviewDetail` i `manualMailReviewQueue.ts`. Den anropar `gridex_read_manual_mail_v1` med `p_part = null` (679278) och lämnar bara filuppgifter vidare till sidan. `manual319-controlled-read` och `manual-mail-review-page` verifierar att bilagans innehåll inte ingår. |
| OPS-092 | medel | RÄTTAD | Samma fil i samma brev läses en gång, både lokalt och av modellen. Varje original får egna poster med sin egen hänvisning. Ett sparat svar där två kopior skiljer sig används inte. Långa stycken i bilagor delas efter samma regel i båda vägarna, aldrig nära en siffra. Ett stycke som nämner mer än en anläggning, mätpunkt eller ärendereferens delas aldrig. Går det inte att dela säkert blir det granskning. Prov: `i-post-bilagor`, `manual-mail-document-evidence`. |
| OPS-093 | hög | RÄTTAD | Tabellen `manual_mail_model_runs` får ett kvitto per körning i samma transaktion som bokningen: modell, utfall, skäl, förbrukning och kostnad om den är känd. Den innehåller ingen brevtext och är klassad som blandad: tomt bolag betyder att brevet inte var kopplat. Vid upprepade skrivkonflikter avslutar databasen samma körning under radlås, utan nytt modellanrop och utan att skriva över annat. Har brevet flyttats sparas bara kvittot. Prov: `i-post-modellkorningar`, `i-post-kvitton-sql`. |

## Ändrade äldre prov

- `manual-mailbox-poll-scheduling`: ett prov krävde att ett felande brev stoppade nästa. Det var felet i OPS-048 och provet kräver nu motsatsen.
- `manual-mail-document-evidence`: ett för långt stycke med radbrytning skulle nekas. Det delas nu som i textvägen. Stycken utan säker delning nekas fortfarande.
- `manual-mail-document-parser`: provet av den gemensamma gränsen för uppackade filer använde samma fil två gånger. Det använder nu två olika filer. Samma fil räknas en gång.
- `manual-inbound-retired-source-retry`: ordningen i ett varv är nya brev först och omtag sedan. Båda breven krävs fortfarande.
- Sex prov för originalbilagor läser nu bilagan via den nya databasfunktionen. Kraven är oförändrade.

## Att känna till

- Ett saknat brev som inte hittas efter ett byte av brevlåda ligger kvar på sidan med brevlådor. Det finns ingen knapp för att ta bort det ur listan. Ett sådant brev utan läsbart brev-id kan inte sökas upp.
- Sidan med brevlådor visar hur många brev som inte gick att läsa, datum, avsändare och när nästa försök sker. Finns det kunder med skyddade uppgifter i bolaget visas inte avsändaren. Går varken datum eller avsändare att hämta står det okänt. Prov: `i-post-olasta-brev-sidan`.
- Avbryts processen mitt i en körning, eller svarar inte databasen på tre försök, står kvittot kvar som startat. Då är svaret okänt. Modellen körs inte om automatiskt.
- Ett långt brev som lästes före ändringen kan få en annan styckedelning. Då används inte det sparade svaret, och brevet går till granskning.
- Flera kopior av en lång fil räknas var för sig mot gränsen för text i ett brev. Över gränsen blir det granskning.
