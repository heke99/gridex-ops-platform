# 98. Vad måste följa med från bygget?

Inventeringen omfattar serverkoden i app, lib, components och proxy, bygginställningar, projektets beroenden och den lokalt byggda Next-servern. Vi sökte efter barnprocesser, arbetstrådar, fil- och kataloganrop, dynamiska moduler, inbyggda bibliotek, typsnitt, mallar och temporära sökvägar. En träff i ett byggskript visar inte att filen finns i en publicerad funktion.

| Plats | Bevis och följd | Åtgärd |
| --- | --- | --- |
| lib/metering/mailRequest/readFile.ts och lib/inbound-mail/manualMailDocumentParser.ts | Båda använder Worker med en sökväg från process.cwd(). En import i serverns kod garanterar inte att en fristående cjs-fil eller dess bibliotek följer med. I next.config.ts hade bara inkommande mejl och dess schemalagda körning uttryckligt stöd. Två tester föll före rättningen. | Lägg även med arbetaren på /api/internal/customer-operations/cron och /admin/customers/[id], där mätvärdessvar kan läsas. Behåll respektive sidas regelfiler. Vid driftfel lämnas mätvärdesärendet för nytt försök enligt 99. |
| lib/inbound-mail/manualMailDocumentParserWorker.cjs | Arbetaren laddar xlsx och pdf-lib utanför den kompilerade serverkoden. Arbetstrådar och rätt arbetskatalog behövs. | next.config.ts inkluderar även @pdf-lib, pako och tslib. Kontrollera de fyra funktionsmanifesten och läs en riktig provbok i en separat tråd. Skapa och öppna en PDF. |
| lib/ediel/rules/generatedFs.ts | process.getBuiltinModule läser JSON från lib/ediel/rules/generated. Saknas en regel stoppas läsningen. Importgrafen i scripts/ediel-rule-traced-routes.json har 218 adresser. | Behåll alla regler för Ediel-admin och fältregler samt index för övriga berörda adresser. Kontrollera varje berört byggmanifest och jämför innehållet i samtliga 47 JSON-filer i paketet med källan. |
| lib/ediel/capabilityBuildIdentity.ts och next.config.ts | Bygget läser migreringar och regler för att beräkna identitet. Värdena bäddas in. | Behåll byggsteget. Migreringskatalogen behöver inte läggas i startpaketet. |
| lib/ediel/transport/outboundAttempt.ts | Lokalt transportprov läser .next/BUILD_ID. Uteblivet eller ogiltigt värde ger null och den lokala databaspolicyn vägrar då godkänna underlaget. | Bevara spärren. Kontrollera byggidentitet i paketet. |
| app/layout.tsx, app/globals.css, mallar i lib | Inget hittat beroende på lokala typsnitt, next/font eller mallfiler som öppnas med filanrop. Textmallar finns i kod eller läses som data. | Kopiera public och .next/static vid fristående start. Grunddata granskas separat i 103. |
| node_modules/sharp och @img | Native-biblioteket för bildbehandling beror på operativsystem, arkitektur och libvips. Nexts kompilator används under bygget. | Bygg för målplattformen. Kontrollera ett PNG-varv i paketet utan byggverktyg i PATH. |
| lib/ediel/transport/{smime,index.part-1,inboundSignature,exception/previousCrl}.ts samt lib/ediel/security/{opensslRuntime,certificateTrust}.ts | Externa programanrop som hittades gäller OpenSSL. Här finns även tillfälliga kataloger under os.tmpdir() och valfri certifikatsökväg. | Separat spår hos Claude. Inga ändringar eller certifikatprov här. Inget ytterligare programkrav eller antagande om beständig /tmp hittades i applikationskoden. |

## Upprepa

Kör i en ren lokal arbetskopia med Node 22, låsta beroenden och lokala provvärden. Använd samma operativsystem och arkitektur som körmiljön.

```sh
GRIDEX_RUNTIME_PACKAGE=1 npm run build
node scripts/check-built-runtime.mjs
```

Kontrollen använder en separat kopia av .next/standalone utan miljöfiler. Starta med den installerade Node-binären, tom PATH, egen temporär katalog, avstängda globala modulsökvägar och spärr för externa nätanrop. Enbart lokala provvärden följer med. Prova /login och den publika API-beskrivningen över HTTP. Kontrollera även att varje berörd funktion har sina egna filer. Det räcker inte att en annan funktion med samma server har fått dem.

Detta är ett lokalt paketprov. Vercels faktiska funktionspaket, rättigheter, resursgränser och externa tjänster behöver verifieras i respektive godkänd miljö.

## Lokalt resultat i denna omgång

Hela bygget överskred tillgängligt minne. En separat kompilering av de valda sidorna och funktionerna skapade ett startbart paket med Next 16.4.6 på Linux x64. Kommandona nedan upprepar urvalet. Kompileringsläget ersätter inte typkontrollen eller en fullständig byggkontroll.

```sh
export NODE_OPTIONS="--max-old-space-size=4100 --require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs"
export GRIDEX_RUNTIME_PACKAGE=1 NEXT_TELEMETRY_DISABLED=1 RAYON_NUM_THREADS=1
npm run build -- --experimental-build-mode compile --debug-build-paths 'app/login/page.tsx,app/api/v1/openapi/customer-portal-v1.json/route.ts,app/api/internal/customer-operations/cron/route.ts,app/api/webhooks/manual-inbound/route.ts,app/api/internal/manual-inbound/cron/route.ts,app/admin/customers/*/page.tsx,app/admin/ediel/agt/page.tsx'
node scripts/check-built-runtime.mjs --sample
```

Godkänt för fyra mejlvägar samt /admin/ediel/agt i spårkontrollen, alla 47 regelfiler, korrekt bygg-id, XLSX i arbetstråd, PDF, PNG samt HTTP 200 med rätt innehåll för inloggningen och API-beskrivningen. Två binära moduler i kopian tillhörde sharp för Linux x64 med glibc respektive musl. Endast värdplattformens variant provades. Den fullständiga spårkontrollen av samtliga adresser återstår.
