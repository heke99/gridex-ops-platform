# Verksamhetsbeslut 2026-12-05

Bekräftade av ägaren i chatten 2026-12-05. De ersätter frågorna U1–U6 i `../OPPNA_FRAGOR.md`. Fullständiga svar och rekommendationer finns i [svar_2026-12-05.md](svar_2026-12-05.md).

| Nr | Beslut |
|---|---|
| 1 | Plattformen stöder elhandelsföretag (DDQ) och energitjänsteföretag (DGI), även båda rollerna inom samma bolag. Elhandel prioriteras i första införandet. Första bolag är Gridex EL AB. |
| 2 | Gridex är Ediel-ombud med gemensam teknisk Ediel-adress. Varje bolag behåller sin egen Ediel-identitet, sina roller och sitt ombudsmandat. Certifikatets täckning bekräftas inför drift. |
| 3 | Alla elhandelsbolag ska kunna hantera mikroproduktion. Superadmin väljer vid onboarding om produktion är aktiv och kan ändra det i bolagets inställningar. Pågående avtal och eventuell mottagningsplikt måste fortfarande hanteras. Kommersiell start för energidelning är öppen. |
| 4 | Inget bolag är egen balansansvarig part ännu. Systemet använder en konfigurerad extern balansansvarig. Gas ligger utanför första etappen (planeringsantagande). |
| 5 | Begäran om mätvärden finns. Stöd byggs för alla uppräknade bilaterala alternativ och testas. Varje alternativ aktiveras skarpt bara för det bolag och den nätägare där överenskommelsen finns dokumenterad. |
| 6 | Ägaren är kontaktperson för Gridex EL AB. Övriga bolag har egna kontaktpersoner. 92xxx gäller Gridex-systemets systemtest (TGT). Faktiskt tilldelat id, portalbehörigheter, certifikatansvarig och mottagare av nyhetsbrevet ska dokumenteras. |

## Kompletterat av ägaren 2026-12-05

- Gridex-systemet är godkänt i systemtestet (TGT).
- Ägaren är kontaktperson för Gridex EL AB, har behörigheten i Edielportalen, är certifikatansvarig och tar emot nyhetsbrevet om tekniska ändringar. Alla roller har samma e-postadress. Den finns hos ägaren och förs inte in i repot.


## Kompletterat av ägaren 2026-12-05 (andra omgången)

- Balansansvarig är en inställning per bolag, eftersom bolagen kan ha olika. För Gridex EL AB är Bixia balansansvarig.
- Begäran om mätvärden finns med alla nätägare. Det gäller för Gridex EL AB, och ägaren har bekräftat det.
- Energidelning: ägaren har frågat vad det är och har inte fattat beslut om något eget kommersiellt erbjudande. Den lagstadgade delen, avdrag för delad el på fakturan från 2027 (ED-ANM-01–04), byggs oavsett beslut.


## Kompletterat av ägaren 2026-12-05 (tredje omgången)

- Gas tas med i en senare etapp.
- Systemets Ediel-id gäller bara systemet, alltså systemtest och leverantörsidentitet. Det används inte som marknadsidentitet.
- Gridex EL AB har Ediel-id 21660. Samma id används i båda rollerna: elhandelsföretag (DDQ) och energitjänsteföretag (DGI). Det stämmer med T 24.A §5.1: ett företag har alltid ett och samma Ediel-id oavsett roller. Rollen anges i Application Reference (23-DDQ-… eller 23-DGI-…) och i NAD. Enligt T §5.4.1 ska samma SMTP-adress användas för alla roller i PRODAT och UTILTS. I Gridex OPS är 21660 produktions-id för Gridex El och 92825 systemtest-id (projektminnet, session-log 2026-09-16). Id:t är inte kontrollerat i Edielportalen.

## Kvar att dokumentera

- Systemets 92xxx-id: 92825 enligt projektminnet; ska bekräftas i Edielportalen

## Regel för avvikelser i svaren

Ägaren 2026-12-05: alla ägarens svar dubbelkollas alltid mot Ediel-källan (anvisningar, elmarknadshandboken, testanvisningar; vid tvekan ediel.se). Där ett svar i `svar_2026-12-05.md` avviker från källan (anvisning, handbok, föreskrift) gäller källan. Avvikelserna och hur de lösts redovisas i `avvikelser_i_svaren.md`.
