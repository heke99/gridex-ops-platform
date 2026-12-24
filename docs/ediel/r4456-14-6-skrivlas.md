# Skrivlås i samling 11 och 12

De två stora låsen gäller inkommande Ediel-meddelanden. På den lokala
kopian tog de två indexbyggena normalt 2,69 respektive 2,94 sekunder utan
kontinuerlig mätning. Under belastning observerades ett sammanhängande
skrivstopp på minst **9,19 sekunder** för det första indexet. Låsen sitter
kvar till transaktionens slut.

## Uppmätta tider vid 100 000 rader per tabell

Alla tider i millisekunder. De två första tidskolumnerna är median och max
av tre körningar av berörda DDL-satser utan kontinuerlig övervakning.
Sista kolumnen visar längsta observerade innehav via en andra anslutning
i tre separata prov med tät avläsning. Den avläsningen belastar själv
databasen. Ett enstaka stickprov räcker inte för en varaktighet.

| Version | Tabell och ändring | Lås | Median | Max | Längsta observerade innehav |
|---|---|---|---:|---:|---:|
| 20261229500000 | ediel_messages, ediel_outbox, främmande nyckel och trigger | SRX | 7,26 | 7,88 | 23,82 |
| 20261231886000 | ediel_messages, ediel_outbox, metering_values, RLS och policyer | AX | 4,99 | 5,15 | 25,19 |
| 20270103140000 | metering_values, trigger | SRX | 0,80 | 0,81 | 6,38 |
| 20270120170000 | meter_reading_values, metering_values, normalized_metering_values, läspolicyer | AX | 2,17 | 2,21 | 4,09 |
| 20270120170003 | metering_values, index för bolag och kund på avläsningstid | S | 186,48 | 206,74 | 792,79 |
| 20270120222000 | ediel_messages, referens från områdets seriegodkännanden | SRX | 12,12 | 15,30 | 18,65 |
| 20270120312002 | normalized_metering_values, normalized_production_withdrawals_idx | S | 107,35 | 129,30 | 571,87 |
| 20270120433001 | ediel_messages, referens från beslut om produktionsreferens | SRX | 4,56 | 5,48 | 7,47 |
| 20270120498001 | ediel_messages, ediel_prodat_review_points, GIN | S | 2 688,49 | 3 235,34 | 9 189,36 |
| 20270120540200 | ediel_outbox, återköande av svar | SRX | 1,00 | 1,14 | 0,47 |
| 20270120540500 | ediel_messages, ediel_messages_inbound_contrl_lookup_idx | S | 2 936,52 | 3 718,53 | 6 756,06 |
| 20270120565001 | ediel_messages och ediel_outbox, avbrutna PRODAT-försök | SRX | 2,23 | 3,15 | 2,34 |

S betyder ShareLock, SRX ShareRowExclusiveLock och AX AccessExclusiveLock.
Alla tre hindrar vanliga skrivningar. AX hindrar även vanlig läsning.
Endast de angivna tabellerna ingår i tiden för respektive grupp.

## Föreslagen ordning för samordnaren

1. Kontrollera de slutliga versionerna mot migrationshistoriken. Hoppa över
   redan tillämpade versioner. Gör ett nytt lokalt prov med hela de slutliga
   transaktionerna, samma datavolymer och samtidiga läsare och skrivare som i drift.
2. Behåll versionsordningen. Kör varje migration i sin egen transaktion där
   verktyget medger det. Kontrollera ködjup, låsväntan och återstående tid
   till närmaste frist före varje indexbygge.
3. Lägg 20270120498001 och 20270120540500 i separata lågtrafikfönster.
   Kontrollera att föregående lås släppt, att indexet är giltigt och att
   kön hunnit minska innan nästa påbörjas. Undvik en lång transaktion
   som även tar AX på andra tabeller.
4. Vid köbildning, avbryt den egna pågående migreringen, kontrollera
   återställning och lås innan nytt försök. Väntetid för lås begränsar
   inte tiden för själva indexbygget. Om avbrotten är för långa behöver
   samordnaren planera en separat förberedelse med samtidig indexbyggnad
   utanför transaktion och kontroll av ogiltiga index före omkörning.

## Urval och metod

157 migrationsfiler över 44 referenser. Utgångspunkt e07ce03c2 till
00a013831 med marginal bakåt för tidigare beroenden. Till detta kommer
då tillgängliga arbetsgrenar för 10–14 och samordnarens sändkopplingar.
Den färdiga samling 12b fanns inte publicerad vid mätningen. Urvalet avser
DDL på tabellerna ovan inklusive främmande nycklar från andra tabeller.
Inga motsvarande DDL-lås hittades för meter_reading_series. Lås som tas
först när en applikationsfunktion senare körs ingår inte.

Isolerad PostgreSQL 19.0 på lokal socket. Fem tabeller med 100 000 syntetiska
rader vardera från tre bolag, främst inkommande PRODAT med 512 extra
texttecken, och normaliserade produktionsvärden som ersatts. Blandningen
påverkar kostnaden för uttryck och partiella index. Ingen verklig kunddata.

Kör ANALYZE och använd rena kopior där ett befintligt index, en trigger
eller policy inte hindrar omspelning. För referenserna användes andra
objektnamn vid namnkonflikt. Kör berörda satser i versionsgrupper i BEGIN
och mät med monoton klocka. Läs pg_locks för session, relation och beviljat
låsläge före ROLLBACK. Upprepa med en separat anslutning som läser
pg_locks från före första satsen till återställningen. Ta skillnaden
mellan första och sista positiva observation per relation och välj gruppens
längsta. Kortare lås kan falla mellan två avläsningar.

Mätningen omfattar 72 återställda grupper. Den ger varken en övre gräns
för produktion eller tid för andra satser i samma migrering, väntan på
befintliga lås, eller varaktig skrivning vid COMMIT.
