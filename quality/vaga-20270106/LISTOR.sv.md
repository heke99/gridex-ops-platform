# Samtidiga frågor när en lista visas

En lång lista ska helst läsas i en fråga. När varje rad måste prövas för sig fördelas högst sex samtidiga läsningar på hela listan. Om ett bolag redan kräver sex frågor samtidigt behandlas bolagen ett i taget. Behörighetskontroller och avgränsning per bolag är kvar.

| Lokalt prov | Underlag | Högst antal samtidiga frågor efter ändringen |
| --- | --- | --- |
| Plattformens översikt, äldre databas | 30 bolag med sju frågor var | 6 |
| Mätvärdesärenden | Sex bolag med fem läsningar var | 5 |
| Kundportalens leveransperioder | Två kunder med 701 anläggningar var, 16 grupper | 6 |
| Avstämning av fakturaexport | Två räkningar per körning | 6 |

Proven använder simulerade databassvar. De räknar överlappande anrop inom en lista. Flera användare, sidor eller separata jobb kan fortfarande tillsammans belasta databasen mer. För de 300 registervägarna finns ett eget prov i [VAGKALLOR.sv.md](VAGKALLOR.sv.md).

Kodprovet i `bounded-list-reads.test.ts` letar efter växande listor som startas samtidigt i admin, kundportal, schemakörningar och deras hjälpfiler. Det följer även lokala variabler, villkor och spridning av listor. Det kan inte avgöra hur många frågor en annan funktion startar. Därför mäter proven ovan också samtidiga anrop. Undantagen är de separat hanterade certifikatdelarna, lokal skrivning av certifikatfiler och sändkön med eget fast tak.

## Påverkan på tid

Flera bolag och stora listor kan ta längre tid att visa. För inkommande meddelanden utanför E66-omgångarna behandlas högst två svar åt gången eftersom flera kontroller görs parallellt för varje svar. Tidsgränserna gäller som tidigare. Om färre svar hinns med kan fler vänta till nästa körning. Följ upp faktiskt antal väntande svar och svarstid vid en framtida provkörning med flera bolag. Inga verkliga meddelanden ingår i dessa prov.
