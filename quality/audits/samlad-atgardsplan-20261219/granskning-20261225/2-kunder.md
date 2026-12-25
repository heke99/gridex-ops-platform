# 2. Kunder: skapa, importera, matcha, slå ihop och kundkortet

"Main" = 5eb5f351fe. "Vår" = grenen granska. Granskat genom kodläsning av båda versionerna. Importtolken och organisationsnummer är dessutom provkörda. Ingenting är provat i webbläsare eller databas. Inga lagkällor är lästa; där det står "regel" menas ägarens beslut.

## Svar i korthet
- **Main har ett hål som ska stängas före allt annat:** den som kan ett personnummer kan via webbansökan skriva över kundens e-post och få inloggning till kundens Mina sidor (P0). Vår gren har rättat det.
- **Bygg om tre saker:** filimporten, registreringsformuläret och kundkortets översikt för kunder med flera anläggningar.
- **Slå ihop, välj inte en version rakt av.** Vår är bättre på webbansökan, kundmatchning, begripliga fel och "adressen räcker". Main är bättre på startval, skyddade kunder, sammanslagning och omkörd import.

## 1. Fungerar
- Kundsök, kundlista, dubblettlista och beslut är avgränsade till bolaget (båda).
- Vår: sidan "Kontrollera kund" har koppla, skapa ny, avvisa och slutför. Den kräver motivering och identitetskontroll, tål dubbelklick och loggas.
- Vår: adress räcker på /teckna-avtal och i manuell registrering. Personalen väljer nätägare på kortet, sedan köas frågan om anläggnings-ID automatiskt. Vid uppladdat avtal krävs ID eller fullmakt.
- Vår: ny kund på en anläggning där en tidigare kund har slutat hanteras. Pågår den gamla leveransen blir det ett ärende i stället för fel.
- Enskild firma godtas i webbansökan och /teckna-avtal (kontrollfunktionen provad, båda).
- Kundlistan har mobilvy, tomt läge och sidindelning. Kortets flikar blir en vallista i mobil.

## 2. Fynd

### P0
**K1. Webbansökan kan ta över en befintlig kund. Main. Vår är rättad.**
- `bas-main/lib/website/customerApplicationOnboarding.ts:217` skickar `update_existing: true`. Databasen kopplar på personnummer och skriver över namn, e-post, telefon och status, även med tomma värden (`20261023232109…sql:315`, `gridex_update_jsonb_row`).
- Den som var inloggad på webbplatsen får dessutom ett aktivt konto på kunden (`customerApplicationProcess.ts:1009-1040` och triggern i `20260730120000`). Den sökandes identitet är inte bevisad. Spärren i länkfunktionen gäller bara redan avstängda konton.
- Följd: någon annan kan se fakturor och förbrukning och få kundens utskick.
- Rättning: ta vår `20261231830000`, `…833000` och tillhörande kod. **Bör gå till main separat och först.** Kontrollera sedan om befintliga kunder har drabbats.

### P1 – importen (båda om inget annat står)
**K2. Uppgifter hamnar i fel kolumn eller försvinner tyst.** `lib/customers/importParser.ts`, provkört:
- En tom formaterad Excel-cell flyttar nästa värde; telefonnumret hamnade i e-post (vår :325, main :321).
- Excel-datum läses som "46054" och nekas.
- CSV i gammal Windows-kodning förstör å, ä, ö, och "Förnamn" känns inte igen.
- "Anläggnings ID", "Personnr", "Telefonnummer" och "E-postadress" ignoreras utan varning.
- PDF med "Namn: …" ger skräprader. Inskannad PDF ger noll rader och beskedet att den behöver textläsas.
- Okänd avtalstyp, till exempel "Fast pris", blir rörligt timpris (`parseContractType`, vår part-1:345, main :319). "Aktiebolag", "Dödsbo" och "Enskild firma" blir privatkund.
- Rättning: riktig Excel-läsare, teckenkodning, fler rubriknamn och ett steg där personalen själv kopplar kolumner. Okänd kolumn, avtalstyp eller kundtyp ska stoppa raden med tydlig text.

**K3. Import kräver anläggnings-ID.** `importRowMissingFields`, vår part-4:396. Main (:394) kräver dessutom mätpunkt, nätägare, nätområde och fullmaktsstatus. Strider mot ägarbeslutet. Rättning: adress räcker, sedan samma nätägarfråga som i formuläret.

**K4. Stoppade importrader går inte att arbeta med.** `app/admin/customers/imports/page.tsx`. Bolagets personal ser radnummer och felkod men inte vem raden gäller, och kan inte rätta raden. Kundvalet är de 250 senaste kunderna (vår :200, main :211) i stället för träffarna, och visar hela personnummer. Fel ger helsidan "Adminvyn kunde inte laddas". Rättning: visa namn och adress, låt raden rättas, sök kund, visa felet vid raden.

**K5. Samma fil igen ger tekniskt fel. Vår.** Filens id och radnummer ingår i jämförelsen (part-4, runt :200). Main rättade i 16.3. **Main ska vinna.**

**K6. Vald fil försvinner efter "Förhandsgranska".** Formuläret nollställs efter svaret (`CustomerBulkImportPanel.tsx`). Belagt i kod, inte i webbläsare. Behåll filen, eller importera direkt från förhandsgranskningen.

### P1 – registrering och matchning
**K7. "Uppdatera befintlig kund" raderar uppgifter. Båda.** Tomma fält sparas som tomma på kunden, till exempel e-post och telefon, och status sätts till aktiv (vår part-2:1031 och `gridex_update_jsonb_row`). Rättning: ta bort valet. Ändra uppgifter på kundkortet i stället.

**K8. Koppling till befintlig kund kommer för sent och är otydlig. Båda.**
- Dubblettvalet är steg 6, efter avtalet.
- Väljer man "Lägg till avtal på befintlig kund" utan att välja kund skapas en ny kund om ingen matchar, utan stopp.
- Anläggning kan inte väljas. Utan anläggnings-ID skapas en ny anläggning, även för samma bostad och även helt utan adress (part-2:1078).
- Rättning: börja med "Ny eller befintlig kund?" och sök. Visa sedan kundens anläggningar.

**K9. Ingen sida för kundmatchning. Main.** Tvetydiga ansökningar kan inte avgöras. Vid flera träffar rullas webbansökan tillbaka och ger internt fel. Vår vinner.

**K10. Main nekar enskild firma i manuell registrering** och visar rå databastext vid oväntade fel. Vår vinner.

**K11. Kundkortet visar fel läge för flera anläggningar. Båda.** "Nästa steg" gäller bara en anläggning, men bytets status räknas på alla (`CustomerBusinessActionsCard.tsx`, vår :224, main :227). Är hus A klart kan hus B se klart ut. Rättning: en rad per anläggning med eget läge och en knapp.

### P2
- **K12.** Dödsbo, enskild firma och utländsk kund saknar egna val vid registrering, och behörig företrädare saknar fält. Utländskt telefonnummer nekas (provat). Båda.
- **K13.** Formuläret har omkring 80 fält, även bekräftat och faktiskt startdatum som personalen inte ska fylla i. Båda. Vår har dessutom två startdatum.
- **K14.** /teckna-avtal: vid fel laddas sidan om och allt ifyllt försvinner. Ogiltigt personnummer sparas i stället för att visas för kunden. Både privat- och företagsfält visas alltid. Vår säger att nätägaren kan frågas "med din fullmakt", men formuläret tar ingen fullmakt. Båda utom sista punkten.
- **K15.** Dubblettsidan läser bara de 1 200 senaste kunderna och säger inte det. Personnummer med 10 och 12 siffror jämförs som olika. Båda.
- **K16.** Fel vid ändring av kontakt, adress, nätägare och sammanslagning kastas och ger helsidesfel i stället för text vid fältet. Båda.
- **K17.** Ärenden finns på flera ställen: supportärende, leveransärende och Juridik under Översikt. Vår visar fullmakt både under Juridik och i egen flik. Samla alla ärenden under "Ärenden & historik". Main har fullmaktsfliken bara för plattformsadmin; vår vinner.
- **K18.** Ett matchningsärende från personalens egen registrering eller import kan inte avgöras på "Kontrollera kund", som hänvisar till Webbansökningar. Vår. Bör vara sällsynt.

## 3. Så bör versionerna slås ihop
| Del | Vinner | Varför |
|---|---|---|
| Webbansökan, Mina sidor-koppling, Kontrollera kund | Vår | K1, K9 |
| Adress räcker, ny kund på tidigare anläggning | Vår | Ägarbeslut |
| Startval | Båda | Mains "Snarast/Valt datum" och vårt obligatoriska byte/inflyttning/övertagande. Ett datumfält |
| Fast pris per elområde | Main, ändrat | Vår saknar det. Main kräver valt elområde, vilket strider mot beslutet; slå upp från adressen |
| Skyddade kunder | Main | Skyddet följer alla sammanslagna kort; tre skyddstyper |
| Sammanslagning | Main | Signerade avtal ligger kvar på sitt kort. Vår text säger att allt flyttas |
| Import: omkörning och fältnamn | Main | K5 |
| Arkivering av avtal, väntan på aktörstest, produktionskontroll, moms och självfaktura på kortet | Main | Saknas hos oss, får inte tappas |
| Betalsätt, återbetalning, manuella rader, fakturor och juridiska ärenden på kortet | Vår | Saknas i main |

**Obs vid sammanslagning av kod:** våra betalsätt och krediter flyttar till huvudkunden, medan mains signerade avtal ligger kvar. Det måste testas tillsammans.

## Föreslagen ombyggnad
1. **Registrera kund i fyra steg:** kund (ny eller befintlig, typ, företrädare) → adress och start → avtal och signering → kontroll. Resten under "Fler uppgifter".
2. **Import i fyra steg:** fil → koppla kolumner → rätta rader → importera. Samma regler som formuläret.
3. **Kundkortets översikt:** en rad per anläggning med läge, vad som saknas och en knapp.

## 4. Ägaren beslutar
1. Main hindrar sammanslagning när båda korten har pågående avtal. En person med två bostäder på två kort kan då inte slås ihop. **Rekommendation:** tillåt en gemensam kundvy, men låt avtalen ligga kvar.
2. Ska inskannade avtal läsas automatiskt vid import? **Rekommendation:** nej. Ladda upp på kunden och fyll i för hand.
3. Ska utländska kunder utan svenskt nummer tas emot? **Rekommendation:** ja, men bara via manuell registrering.

## 5. Hann inte
- Webbläsare, mobil och databas är inte körda. Mobil är bedömd ur kod.
- Partner-API: `core.ts` jämförd, inte `simple.ts` och `canonical.ts`.
- Kundkortet: översikt, uppgifter, anläggningar och flikstruktur är lästa. Avtal, fakturering, kommunikation och historik är bara jämförda på sidnivå.
- Rollerna är inte provade roll för roll. AVT-punkterna är inte avstämda en och en.
- Obesvarade frågor: kan en skyddad kund kopplas via ett inskickat kund-ID utan behörighetskontroll? Kan en återvändande kund få svaret "redan registrerad", eftersom spärrnyckeln saknar datum för inflyttning (part-3)?
