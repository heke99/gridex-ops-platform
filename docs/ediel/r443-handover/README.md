# Gridex Ediel R44.3 – överlämning 21 december 2026

Börja med [uppdraget till Claude](CLAUDE-PROMPT.md). Grenen codex/r443-claude-handoff-eecc32015 bygger på [main eecc32015](https://github.com/heke99/gridex-ops-platform/tree/eecc320158bf02d3164a461eced88722db633e97). Den tillför endast överlämningen. Driftuppgifter är en ögonblicksbild. Ingen produktionsattest utfärdas här.

## Var matrisen finns

I ägarens privata byggpaket under **Gridex_Ediel_R44_3/R44.3/Gridex_R44_3_Regelmatris.xlsx**. SHA-256 är `4bcbd543ef40d9f7060719987d154fb3b0469938e66643bf10c26f70fb535392`. Välj flikarna Fält, Fältbeslut, Fältprov, Fältspår R44.3, Partfält och Ombudsmodell. Arbetsbokens 89 flikar och de 89 öppna attesterna är olika mått. Manifestets SHA-256 är `8292f9c28a11147c4f065738df29f4d478a6516d7e3b252f83e3af840496310e`. Kontroll av byggpaketet gav 147 av 147 matchande filer i rotlistan och 93 av 93 i R44.3. Behåll original och underlag privat.

| Underlag | Användning |
|---|---|
| [BEVIS.json](BEVIS.json) | Nio CI-kvitton, fältnycklar och källrader. Läs fältkolumner. JSONL-radnumren börjar på 1 inom R44.3 respektive Uppfoljning. Register och kommunikation har radnummer följt av respektive nyckel. |
| Privat-falt-6636.csv i privat paket | Filtrera på profil, roll, variant och riktning. Läs villkor, beslut och båda proven. Fyll i körresultat i en arbetskopia. |
| [FALTLOGG.csv](FALTLOGG.csv) | 305 registerkontroller med källrad, filhash, prov och nästa åtgärd. Semikolon, UTF-8. Använd register + ID + källrad eftersom korta ID återkommer. Testnamn utanför de 89 är historiska söknycklar. |
| [RADKORT.md](RADKORT.md) | Varje öppen attest med styrkt del, kvarstående bevis, test och kodspår. 31 har även tekniska förslag. |
| [HISTORIK.md](HISTORIK.md) | 50 integrationer och 31 tidigare förslag med exakta revisioner och filskillnader. |
| [MIGRERINGAR.csv](MIGRERINGAR.csv) och [LEVERANS.md](LEVERANS.md) | Verifierat filinnehåll, tidigare miljöläge, kända frågor och nästa leveranskontroller. |

## Så räknas återstoden

- 6 636 fält har varsin nyckel i fem källor. Direkt ID-träff i lib/ediel/rules/generated/index.json för 5 721. Följ alias, variant, gemensamma regler och faktisk anropsväg för de 915 övriga innan du klassar någon lucka. Direkt träff bevisar heller ingen verksamhetseffekt.
- 939 registerposter och 70 kommunikationsfall finns i uppföljningen. De 305 kontrollerna ingår i de 939. Övriga 634 kräver avstämning mot respektive bevis vid bedömning av hela matrisen. Ingen ny totalprocent kan härledas ur urvalet.
- 206 av 305 låg utanför senaste urvalet om 99. Av dessa 99 utgår 10 nätkostnadsfall enligt ägaren, raderna 169–176 och 260–261. Behåll bolagsstatistik inklusive NK09 och G22.
- 89 återstår för slutattest. Huvudområde är teknik för 31, extern källa eller part för 30 och produktionsbevis för 28. 82 är delvis styrkta. Sju är styrkta inom provets ram på raderna 213, 217, 235, 237, 244, 258 och 292. Ingen av de 89 har slutattest i denna avstämning. Varje rad kan kräva flera typer av bevis.
- Masterplan v2 följs separat i quality/audits/ediel-masterplan-v2/coverage.json. Basen hade 121 VERIFIED och 231 PASSED. Följ upp OPS-03 separat. Kontrollera alltid faktisk main före ny reservation.
