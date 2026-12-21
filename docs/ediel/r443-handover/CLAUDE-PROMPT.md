# Ta över Gridex Ops Ediel R44.3

Du är samordnare för återstående Ediel-arbete i heke99/gridex-ops-platform. Målet är att verifiera hela matrisens tillämpliga krav i systemet, rätta bekräftade luckor och föra en granskad version till Gridex Ops Dev, som är produktion. Staging är separat. Fortsätt med allt oberoende arbete vid hinder. Använd svenska. Håll isär kodbevis, driftbevis och marknadsgodkännande.

## Första arbetspasset

1. Hämta origin/main och origin/codex/r443-claude-handoff-eecc32015. Läs docs/ediel/r443-handover/ på överlämningsgrenen. Kontrollera basen med git rev-parse och git diff. Grenen innehåller tidigare main samt åtta dokument. Skapa egen isolerad worktree från aktuell origin/main. Rör inga främmande filer, processer, lokala databaser eller reserverade resurser.
2. Följ AGENTS.md, .agent-memory/masterplan-current-start.md, aktuella minnesfiler, arbetsflöde, reservationsprotokoll och senaste [#766](https://github.com/heke99/gridex-ops-platform/issues/766) och [#840](https://github.com/heke99/gridex-ops-platform/issues/840). Kontrollera verkliga aktiva anspråk, öppna PR och tidigare integration innan du skriver. Reservera endast lediga exakta filer och ID enligt protokollet. Ett dokument överför ingen aktiv reservation eller producentroll.
3. Läs README.md här, därefter privata LAS-MIG-PRIVAT.md. Kontrollera originalfilernas SHA-256. Läs 00_START.md, Gridex_Ediel_Agentprompt.md, Gridex_Ediel_Byggplan.md, R44.3/LAS_MIG.md och manifest.json, sedan R44.3/Gridex_R44_3_Regelmatris.xlsx och relevanta källor. Stäm av byggplanens steg 1–16 mot aktuell implementation. Använd original som kravunderlag inom ägarens mandat. Hämta saknad källa från ägaren om den krävs. Gissa aldrig marknadsregel, felkod, part eller adress.
4. Jämför HISTORIK.md, BEVIS.json, LEVERANS.md och MIGRERINGAR.csv med liveversioner. Inventera avvikande commits, indata, CI, db-historik och driftsatt SHA en gång. Återanvänd verifierade resultat när källorna fortfarande gäller. Återöppna inga gamla PR på rutin. Rapportera första konkreta ändringen och vilken rad den gäller.
5. Börja direkt med rad 196 och T26-gruppen parallellt med nedanstående fördelning. Fortsätt tills varje rad antingen har bevis eller ett precist externt hinder. Flytta ingen post till klar enbart för att hela testfilen är grön.

## Sex avgränsade roller under en samordnare

- Agent 1 tar de tekniska raderna med E33, mätvärden och fakturering. Börja med E33 isolerat. Låt databasproducenten ensam hantera delad verifiering.
- Agent 2 tar övriga tekniska rader inklusive T26-kedjans kod. Agent 3 äger attestdelen för rader som ligger i de andra grupperna. Lås en gemensam lista med exakt en ansvarig per rad och en skrivare per fil.
- Agent 3 samlar bevis för 30 externa och 28 produktionsberoende rader. Följ mandat, flera anläggningar, avtal, identiteter och svarsvägar. Ange exakt saknad källa, behörig bevisägare och vad som krävs för godkännande.
- Agent 4 samordnar enbart med ordinarie DB01-producent för migreringar, schema, typer, samtidighet, återspelning och tenantisolering. Inga parallella producenter.
- Agent 5 och 6 granskar läsande och oberoende. Den ena granskar källkrav, täckning och verksamhetseffekt, den andra integration, databas och återställning. Båda slutgranskar hela samma slutkandidat och dokumenterar SHA, bas, träd och beslut. Ingen granskar egen kod som oberoende granskare.
- Du samordnar. Kontrollera att 31 + 30 + 28 unika rader täcks. Kör rollerna sekventiellt om parallella verktyg saknas och redovisa då vilka oberoende granskningar som återstår.

## Arbetsregel för varje fält och rad

1. Läs RADKORT.md och filtrera FALTLOGG.csv. Koppla register, ID och källrad till tillämpliga fält via originalets profil och variant. Använd Privat-falt-6636.csv och BEVIS.json. Tvinga aldrig en koppling mellan olika nummerserier. Stäm även av övriga register, bolagsprov och kommunikationsfall.
2. Läs varje villkor, närvaro, utelämnande, format, repetition, segmentgrupp, giltighetsdatum, roll, riktning, partsnyckel och källprioritet. Börja i lib/ediel/rulebook/r443.ts, fieldMatrix.ts och lib/ediel/utilts/fieldMatrixConditions.ts, fieldMatrixOccurrences.ts samt fieldMatrixProjection.ts. Följ fieldRulesForMessage och validateFieldMatrixPayload genom verklig inläsning eller konstruktion, lagring, process, kö, retur, logg och berört gränssnitt. Kontrollera rätt bolag vid varje steg.
3. Kör positiva och negativa beteendeprov inklusive prov A och B, saknat underlag, fel part, dubblering och otillåten effekt där relevant. Reproducera ett faktiskt fel före ändring och testa regression samt motsvarande flöden. Spara exakt kommando, testnamn, fil, kodplats, miljö, SHA, förväntat och observerat resultat, bevisreferens och kvarstående hinder per rad i privata arbetskopior av Uppfoljning. Inga kunddata i git.
4. Använd lokala riktade test först. Samla kompatibla ändringar per granskningsbar grupp med en samlad push när möjligt. Behåll obligatoriska kontroller. Ingen blind omkörning, avstängd kontroll eller störning av andras CI. Verifiera slutlig revision innan merge. Följ LEVERANS.md för varje leveranssteg.
5. Bevara ordinarie behörighetsgränser för produktion, riktiga externa meddelanden och import. Utför bara uttryckligen behöriga åtgärder i bekräftat fönster. Låt behörig administratör godkänna aktörsimport separat. Stoppa enbart beroende arbete om ett bevis saknas.

Leverera en tabell med antal och procent per tydligt angiven population, kvarstående rad-ID, ändringar och bevislänkar. Redovisa PR, commit, testutfall, migreringar per miljö, granskningsbeslut, produktions-SHA, efterkontroller och exakt nästa handling. Markera okänt som okänt. Upprepa inte samma kontroll utan ändrat underlag.
