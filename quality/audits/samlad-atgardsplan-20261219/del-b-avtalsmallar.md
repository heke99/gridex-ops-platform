# DEL B: avtalsmallar (uppdrag, ej påbörjat)

Ägaren bekräftade 2026-12-22: byggs efter lagarbetet, som egen ändring, **i det nuvarande mallsystemet** `lib/contract-documents`. Villkorstexterna ligger kvar i `lib/legal`. Kom via Ediel-sessionen, som äger DEL A och funktionen "får bolaget göra nya affärer". Den funktionen finns inte än; bygg ingen egen variant.

**Mål:** superadmin klistrar in ett avtal eller laddar upp en fil. Systemet delar upp texten, hittar bolagsuppgifter och priser, föreslår variabler och visar resultatet. Godkänd mall gäller för alla bolag utan egen version. Varje kund får rätt bolag, pris och villkor.

## 1. Klistra in eller ladda upp
- Inklistrad text, Word och PDF. Inte skannade bilder.
- Dela upp efter rubriker, föreslå avtalsdel per stycke. Oplacerade stycken visas för sig och måste placeras av superadmin. Visa att varje stycke i originalet finns i någon del eller är bortvalt.
- Hitta bolagsnamn, organisationsnummer, adress, telefon, mejl, webbplats, priser, avgifter, avtalstid och uppsägningstid. Föreslå variabel per träff, visa före och efter. Superadmin godkänner varje förslag.
- Uppgifter om en verklig kund (personnummer, namn, anläggnings-id) stoppar publiceringen.
- Uppdelningen görs med regler i eget system. Ingen extern tjänst utan ägarens godkännande. Inget publiceras automatiskt.

## 2. Variabler
- Bolag: de som finns. Kund och anläggning: namn, adress, kundnummer, anläggnings-id, elområde.
- Avtal: avtalsnummer, namn, startdatum, avtalstid, bindningstid, uppsägningstid, förlängning, avgift vid förtida uppsägning.
- Pris: fast pris, påslag, rörlig avgift, månadsavgift, fakturaavgift, med enhet och med eller utan moms.
- Produktion: ersättningsmodell, påslag eller avdrag, månadsavgift, invändningstid för självfakturering, lägsta utbetalning, vad som gäller vid negativt pris.
- En enda källa per variabel. Priset kommer alltid från det låsta erbjudandet. Samma pris i avtal, bekräftelse, webb och faktura.
- Hela listan visas med svensk förklaring och exempel. Okänd variabel stoppar publicering. Saknat värde stoppar avtalet innan kunden ser det. Aldrig tom plats eller klamrar. Fasta belopp i malltexten ger varning.

## 3. Standard och egen version
- Alla bolag använder standardmallen; ett nytt bolag får den direkt, utan kopiering.
- Bolaget kan föreslå egen version eller tillägg per avtalsdel. Superadmin granskar och publicerar.
- Ny standardversion gäller nya avtal för bolag utan egen version. Bolag med egen version får meddelande och jämförelse; deras text ändras inte.
- Tecknade avtal behåller sin version. Visa per bolag vilken version som används och om den är standard eller egen. Ett bolag ser bara egna versioner och standardmallen.

## 4. Lagkrav före publicering
- De tolv uppgifterna i ellagen 9 kap. 17 §, från 2027-01-01 elmarknadslagen (2026:1281) 12 kap. 14 §. Koppla varje uppgift till avtalsdel eller variabel; stoppa om någon saknas.
- Sammanfattning före avtalet, även vid förlängning, sökbar under hela avtalstiden.
- Ändrade villkor: två månader före för konsument, två veckor för andra, med uppsägningsrätt och skäl vid prisändring. Ny mallversion ändrar aldrig ett löpande avtal utan den rutinen.
- Tidsbestämda avtal: information tidigast 90 och senast 60 dagar före slutet.
- En jurist godkänner innehållet före publicering. Spara vem och när.

## 5. Ombud och produktion
- Bolagets eget namn och kontaktuppgifter; Gridex kontaktuppgifter får inte förekomma. Fullmakten ställs till bolaget och tillåter ombud.
- Skilj på mottagningsvillkor (krävs för alla som levererar el) och produktionsavtal (bara bolag som slagit på det). Båda innehåller avtalet om självfakturering: att bolaget utfärdar fakturan, hur kunden godkänner och hur länge kunden kan invända.
- Gör ett bolag om sitt aktörstest väntar nya avtal, uppsägningar och hävningar i webb, avtalslänk, kundportal, API och kundtjänst. Visa kunden det med bolagets kontaktuppgifter. **Väntar på Ediel-sessionens funktion.**

## 6. Gränssnitt
Allt på svenska. Steg: klistra in eller ladda upp, dela upp, godkänn variabler, förhandsgranska, publicera. Förhandsgranska med valt bolag och erbjudande på skärm och som PDF. Visa skillnaden mot förra versionen.

## Gränser
Bara superadmin publicerar; allt loggas. Åtkomstregler, versionslås och spärrar försvagas inte. Bara nya migreringar. Inga tecknade avtal ändras, inga kundmejl, inget mot produktion utan ägarens godkännande. Inga riktiga kundavtal i repot eller testdata. Ingen självfaktura i drift förrän bolagets redovisningsansvariga godkänt mallen. Minst två prov per regel: ett som godkänns och ett som stoppas.

## Prov som ska finnas
- Helt avtal klistras in, delas upp, inget stycke försvinner.
- Samma mall ger rätt namn, uppgifter och pris för två bolag.
- Egen version står kvar när standarden ändras. Tecknat avtal ändras inte.
- Stopp när pris, bolagsuppgift eller lagstadgad uppgift saknas och när texten innehåller personnummer.
- Ett bolag kan inte läsa ett annat bolags version.
- Nya avtal stoppas i alla kanaler när bolaget är Under test och öppnas när det är godkänt.

Redovisas per avsnitt: byggt, provat med resultat, kvar.

## Uppgift från Ediel-sessionen 2026-12-23

Funktionen som svarar på om ett bolag får göra nya affärer finns på grenen `claude/r4456-1-1-nya-affarer`, commit `c5ecb2a2aab562acc8904a4df77050dec89d2376`, enligt den sessionen granskad av två. Den är inte i main och är avstängd som standard. DEL B avsnitt 5 använder den funktionen, ingen egen status. Den slås inte ihop härifrån; vi väntar tills den ligger i main.
