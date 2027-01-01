# Första kunden från kundregister till fakturautkast

**Stanna vid bild 05 om du ser varningen om nätägaren.** Kunden är sparad men bytet är blockerat. Skapa inte kunden igen. Första anmälan behöver dessutom ägarens godkännande före kundens signering.

Detta är ett lokalt prov med Syntetisk Kund i Gridex elhandel, med bas `029f533eec574becedc6a60521e067d924500087`. Inga mejl, byten eller fakturor gick till någon mottagare. Alla bilder visar provdata. Bildernas nummer står först i filnamnen.

## Klick och stopp

| Bild | Vad ägaren gör | Där det går att fastna |
| --- | --- | --- |
| Före start | Välj **Byt vy → Bolagsvy** och kontrollera **Aktivt bolag**. Öppna **Kundregister → Ny kund**. | Kontrollera att bolaget är aktivt, ägaren är utsedd och nätägarens sändväg och mejlavsändaren är klara. Saknas knappen kan behörighet för kundintag saknas. Se [förberedelserna](../samling-20270102/AGARGUIDE.sv.md). |
| 01 | Fyll i namn, personnummer och e-post i **1. Kund**. | Kontrollera adressen för signering. Om systemet hittar en möjlig dubblett, kontrollera det befintliga kundkortet först. |
| 02 | Öppna **2. Anläggning**. Fyll i adress, anläggnings-id och mätpunkt. Välj nätägare, nätområde och elområde. Provet använder Provnät, TES och SE3. | Även en nätägare som går att välja kan sakna verifiering för bolaget. Se bild 05. |
| 03 | Under **3. Avtal** öppnade vi **Ändra pris och villkor för den här kunden** och valde **Fast**, 120 öre/kWh och orsak *Provavtal*. Välj **Valt datum**, ange 30 november 2026 och välj **Spara som utkast (skicka senare)**. | Ingen aktiv avtalsmall fanns i provet. Det står **Inget avtal just nu** trots att de egna villkoren ger ett avtal. Val av datum kräver ett datum. Nätägaren ska bekräfta starten. |
| 04 | Kontrollera fakturaadressen under **4. Faktura** om den avviker. Vi lämnade den delen oförändrad. Öppna **5. Dokument och fullmakt**, välj PDF, **Fullmakt signerad** och giltighetstider. Klicka på **Skapa kund**. | Den här registreringen avser rätten att begära uppgifter. För byte behöver fullmakten omfatta bytet och registreras för rätt anläggning under **Dokument** på kundkortet. Kunden ska också signera avtalet. |
| 05 | Läs **Uppgifter som behöver granskas** och **Avtalet sparat som utkast**. | Grönt **Klart** och en länk till signering visas trots att kunden sparades utan nätägare. Be en superadministratör kontrollera aktör, Ediel-id och sändväg. Kontrollera sedan nätägaren på rätt anläggning och mätpunkt. Gå vidare först när det är löst. |
| 06 | I **Byten och flyttar → Godkänn första anmälan om leverantörsbyte**, välj kund och avtal, kryssa i godkännandet och tryck på **Godkänn första anmälan om leverantörsbyte**. | Ingen direkt hänvisning hit syns i bild 05. Rutan kräver bolagsvy, rätt bolag, utsedd ägare och behörighet för byten. Listan visar högst 200 osignerade avtal. Tomt val eller saknat kryss stoppar formuläret. Andra kunder får vänta tills anmälan är mottagen. Är automatiken avstängd krävs manuell anmälan. |
| 07-signering | Öppna **Öppna avtalet och skicka för signering** från bild 05, eller **Signera avtal → Skicka länk** på kundkortet. Kontrollera kund, start och mottagare innan **Skicka signeringslänk**. | Kundkortets meny visar högst tio osignerade avtal. Saknas rättigheter, rätt anläggning, aktivt bolag eller klar avsändare kan utskicket vara spärrat. |
| 07-vantar | Läs **Signeringshistorik**. Om mejlet väntar på godkännande, välj **Visa mejlet**. | En ny länk erbjuds samtidigt. Skapa ingen ny länk bara för att mejlet väntar. Vid osäker leverans behöver driftansvarig kontrollera utskicket. |
| 08 | Granska mottagare, avsändare, ämne och innehåll. Kryssa i att mejlet är läst och välj **Godkänn första mejlet till kund**. | Det första mejlet av varje slag kräver eget godkännande. Kryss krävs. Även efter ett beslut kan mejlet stå i kö. Se även bild 13. |
| Mellan 08 och 09 | Följ kundens signering och nätägarens svar i **Byten och flyttar**. Kontrollera bekräftat startdatum, leveransperiod och mätvärden. | Stanna vid utebliven signering, nekat eller oklart byte eller ofullständiga mätvärden. Kontrollera det berörda ärendet innan fakturering. |
| 09 | Välj **Öppna kundkort → Fakturor** efter att underlaget har skapats. | Kontrollera rätt bolag och åtkomst till fakturaunderlag om länken saknas. |
| 10 | Kontrollera senaste period **2026-11** och välj **Öppna fakturor**. | **Klar för faktura** visas samtidigt som **Kontrollera mätvärden**. Vyn kan visa den senare texten bara för att mätvärden finns. Kontrollera mängd och period i utkastet. |
| 11 | Kontrollera kundnummer, månad och belopp och välj **Visa faktura**. | Listan ska vara filtrerad på rätt kund och månad. **Klar för granskning** innebär att granskningen återstår. |
| 12 | Kontrollera period 30 november, 24 kWh × 1,20 kr = 28,80 kr. Med 7,20 kr moms blir det **36,00 kr**. Stanna vid **Väntar på granskning**. | Uppgift för rimlighetskontroll saknas i provet. Utkastet är varken godkänt eller överfört. |
| 13 | Separat prov av **Byten och flyttar → Första mejlet** med gemensamt mejlstopp. | Även en tom kö kan bero på att mejl har stoppats för hela plattformen. Ägaren ser en varning utan godkännandeknapp. Kontakta superadmin. |

## Vad provet täcker

- Bild 01–05 och 09–12 hör till samma lokala kund i PGlite. Chromium fyllde i kundintaget, anropade den riktiga sparfunktionen via en lokal koppling och följde länkarna till fakturautkastet. Bild 09 visar kundkortets navigering. Provet kontrollerar även att genvägen i bild 05 avser rätt kund och avtal.
- Bild 06–08 och 13 kommer från ett separat formulärprov av appens komponenter med simulerade svar och behörigheter. Chromium öppnade beslutsrutan och signeringssidan direkt, provade knapparna och följde **Visa mejlet**. Vi fångade formulärens innehåll före sändning. Inget ägarbeslut sparades. Inloggning, menyvägen till första sidan och byte av bolag ingår inte.
- Den lokala provkedjan ersatte nätägarens verifiering, kundens signeringsbevis och skickad bytesanmälan med provdata. Den behandlade syntetiskt svar och mätvärden och skapade utkastet. Provet visar inte att en verklig mottagare kan nås eller att en ägare kan lösa stoppet på bild 05 utan hjälp.

## Upprepa på aktuell version

Kör från projektets rot med installerade beroenden och lokal Chromium. Ange sökvägen till webbläsaren i `GRIDEX_LOCAL_CHROMIUM`. Bilderna och versionsnumret sparas i en ny tillfällig katalog utanför Git.

```sh
set -eu
test -x "${GRIDEX_LOCAL_CHROMIUM:?Ange sökvägen till Chromium}"
export GRIDEX_LOCAL_CHROMIUM
GRIDEX_OWNER_SHOTS="$(mktemp -d)"
export GRIDEX_OWNER_SHOTS
echo "$GRIDEX_OWNER_SHOTS"
git rev-parse HEAD > "$GRIDEX_OWNER_SHOTS/SHA.txt"
NODE_OPTIONS="--require=$PWD/scripts/lib/unit-loopback-network-boundary.cjs" \
  node_modules/.bin/vitest run --maxWorkers=1 --reporter=verbose \
  __tests__/r4456-browser-journey.test.ts __tests__/owner-first-customer-browser.test.ts \
  -t 'valt datum true.*Gridex|ägaren väljer första bytet'
test "$(find "$GRIDEX_OWNER_SHOTS" -name '*.png' | wc -l)" -eq 14
```

Två prov ska köras. Fem andra varianter av kundintaget väljs bort av namnfiltreringen.
