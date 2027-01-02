# 102. Låsning av månadens spotpris

**Hög prioritet.** Ett rättat pris kunde saknas i det låsta fakturaunderlaget. Månaden räknades om före anropet från `lib/pricing/spot/settlementLocker.ts`. Mellan omräkningen och låsningen kunde en ny prisskrivning gå igenom. Databasens utlösare hoppade över beräkningen när bara låsfälten ändrades. Med tidigare kod väntade låsningen inte på en pågående prisrättning.

Migrering `20270120680710_spot_month_atomic_lock.sql` ändrar den befintliga utlösaren på månadstabellen. I samma transaktion som låsningen tar den delade tabellås på intervall och dygn. Det hindrar även infogning av nya rader. Därefter räknar ordinarie funktion från 679402 om täckning, tidsvägt snitt, lägsta och högsta pris samt kontrollsumma. Låsfunktionen skriver kvittot från den sparade raden. Ett saknat intervall eller en ofullständig dag stoppar låsningen. Redan låsta månader förblir oförändrade.

**Avvägning.** Spotprisunderlaget är gemensamt för alla bolag. Skrivningar till de två tabellerna väntar för alla elområden fram till transaktionens slut. Läsningar fortsätter. Kör låsanropet för sig i en kort transaktion med den normala isoleringen `READ COMMITTED`. En äldre transaktionsbild tillåts inte. Inga prisrader fryses permanent.

## Lokalt prov

Kör `bash quality/vaga-20270113/spot.sh` med PostgreSQL 17 i PATH, Node 22, projektets beroenden och GRIDEX_PG_MODULES satt till katalogen node_modules med paketet pg. Skriptet startar en egen databas på 127.0.0.1 port 54876. Det läser schemabilden, återställer den privata beräkningen från 679402 och tillämpar 680710. Plattformens ersättningar från provsviten används för bland annat inloggning och tillägg. Ingen riktig databas eller prisleverantör används.

Fyra anslutningar i PostgreSQL 17.10 mäter väntan genom `pg_blocking_pids`. 29 dygn med timpris 0,75 kr/kWh och ett rättat dygn med 96 kvartar à 3,75 ger 0,85 kr/kWh. Både en ny intervallskrivning och ändring av dygnsstatus väntar bakom låsningen. Efteråt får samma låsanrop tillbaka exakt samma underlag. Bara en låshändelse finns.

`__tests__/spot-settlement-concurrent-run.test.ts` provar dessutom omräkning direkt via databasfunktionen, återställning, saknat intervall och ändrad dygnsstatus före låsningen samt det schemalagda flödet.
