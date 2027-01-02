# 107. Okänd anläggning i ett svar om leverantörsbyte

**Det automatiska nejet finns redan för en entydigt främmande bekräftelse.** I det körda simuleringsfallet är kunden känd. Då kan handläggaren behöva lägga till en anläggning eller reda ut en felaktig referens. Inget i de granskade reglerna visar att ett okänt nummer och en okänd referens i det läget räcker för att avgöra att anläggningen är främmande. Vi behåller därför uppgiften med 30 minuters frist. Ingen ny kod för avslag och ingen ändring av utskick.

## Två olika fall heter AT-08

- [Facit för steg 2](https://github.com/heke99/gridex-ops-platform/blob/f83b9dd0add47854c1218dcb9ff4b6976660c35b/quality/simulation-2026-12/FACIT-steg2.sv.md) gäller Edielportalens testsystem **91100** på produktionsadressen. [Kravspecifikationen](../audits/ediel-regelgranskning-2026-12-03/KRAVSPEC_OCH_SYSTEMDESIGN.md) anger i AT-08, ID-07, TEST-21 och ACK-T33 att avsändaren ska få positivt CONTRL och negativt APERAK när uppgifterna saknas i produktionssystemet. Inga affärseffekter i produktion. ACK-T33 väljer ingen särskild felkod för en känd kund i ett öppet byte.
- [Körningen på 5abcba7b](https://github.com/heke99/gridex-ops-platform/blob/f83b9dd0add47854c1218dcb9ff4b6976660c35b/quality/simulation-2026-12/bevis-5abcba7b/AT-08.json) visar **60100 till 40102** i testmiljön. [Provet OKAND](https://github.com/heke99/gridex-ops-platform/blob/f83b9dd0add47854c1218dcb9ff4b6976660c35b/quality/simulation-2026-12/sim/b9-sista.sim.test.ts#L7-L11) skickar först Z03 och använder sedan en annan ärendereferens och ett annat anläggningsnummer. [Svarsgeneratorn](https://github.com/heke99/gridex-ops-platform/blob/f83b9dd0add47854c1218dcb9ff4b6976660c35b/quality/simulation-2026-12/sim/motpart.ts#L18-L28) behåller kundens identitet i NAD+UD. Meddelandet är Z04L med orsak Z22. Körningen visar ett positivt CONTRL, en öppen uppgift och ingen bekräftad leverans. Den styrker inte beteendet för 91100.

## När kan systemet välja svaret?

| Regelunderlag | Slutsats för detta fall |
| --- | --- |
| ACK-04 och ACK-08, PRODAT 26.A §3.2–3.3, samt ACK-27 s. 94–95 | APERAK krävs inom 30 minuter. ERC 40 med FTX 105 betyder att anläggningen inte kan identifieras. Ett positivt CONTRL gäller överföringen. |
| Kravspecifikationen §3.2, tabellen ”Vad som stoppar vad”, samt D1 | En entydigt bunden okänd anläggning ska avvisas. Regeln avgör inte om en anläggning är okänd när det fortfarande finns en möjlig koppling till kunden. |
| [Testhandledningarna](../audits/ediel-regelgranskning-2026-12-03/bilagor/B3_Testhandledningar_TGT_AGT.md), ACK-T25, TGT 2.2.1 s. 50 och 3.2.1 s. 55 | Alternativet 42/209 gäller exemplen Z06F och Z05LK. Det ger ingen egen regel för Z04. ACK-T26 om referensfel gäller Z14V. |
| [Beslutet om nätägarsvar](../rattningsplan-2026-12/DOM-SVARA-NATAGAREN.sv.md) och [SIM-12](../nasta-vag-20270104/SIM-12.sv.md) | En känd kund räcker för att stoppa ett automatiskt nej. Vid oklar referens behöver en person reda ut svaret med nätägaren. |

[Beslutet i mottagningen](../../lib/ediel/prodat/receivedOwnFacts.ts) kräver bland annat ett original, en anläggning, Z22 eller Z23, samma id i LIN och NAD+IT, ett läsbart kund-id och en entydig referens. Även tidigare utskick och val kontrolleras. [Kandidatsökningen](../../supabase/migrations/20270120680627_sim12_unknown_installation.sql) med [kompletteringen för ofullständiga kunduppgifter](../../supabase/migrations/20270120680642_automatic_refusals.sql) måste uttryckligen utesluta en möjlig träff hos bolaget. Ett pågående byte för en annan kund räcker alltså inte för att hålla svaret.

## Lokalt prov

[Provet 107](../../__tests__/r4456-z04-after-replaced-z03.test.ts) kör båda fallen i var sitt flöde för Z04L och Z04LK, i två bolag. I båda finns redan ett skickat Z03. Anläggningsnumret och ärendereferensen är okända. Varje original behandlas två gånger.

| Kund vid mottagning | Resultat per original |
| --- | --- |
| Samma identitet som i det skickade Z03 | Ett positivt CONTRL, inget APERAK och exakt en öppen uppgift med förfallotid 30 minuter efter mottagningen. |
| Främmande identitet utan möjlig träff | Ett positivt CONTRL och ett negativt APERAK med BGM 34, ERC 40, FTX 105 och rätt RFF+LI. Ingen svarsuppgift. |

Alla 11 prov i filen godkändes i den lokala körningen. Byten, avtal, tidigare utskick och leveransperioder förblev oförändrade. Provet kör mottagningsflödet med lokal PGlite. Bindning och kö för det ersättande Z03 samt transporten är simulerade. Provet mäter tidsfristen i uppgiften och kontrollerar skapade svar. Det mäter ingen verklig leveranstid och provar ingen produktionsadress för 91100.

```sh
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" node_modules/.bin/vitest run --maxWorkers=1 __tests__/r4456-z04-after-replaced-z03.test.ts
```
