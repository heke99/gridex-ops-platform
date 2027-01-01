# 71. Omstart efter avbrott

Kör `bash quality/vaga-20270109/replay71.sh` från repots rot med Node 22 och projektets beroenden. Skriptet kör åtta befintliga Vitest-filer i en arbetare med nätspärr och lokala provdata.

| Flöde | Avbrott som simuleras | Kontroll vid omkörning |
| --- | --- | --- |
| Utskick | Förlorat svar efter köläggning, avbrott efter transport, sent kvitto medan ett nytt försök pågår | Ett transportförsök när direktutskick och köjobb tävlar. Ingen automatisk omsändning efter osäkert utfall. Ett äldre svar skriver inte över ett nyare kvitto. |
| Signering | Upprepad signering med fullmakt, avbruten arkivering, dubbelklick och nytt köjobb | Det första samtycket ligger kvar. Bekräftelsen kan fortsätta utan ny signering och får en enda köpost. |
| Import | Fel på rad 2 501 och omstart med 5 000 rader i omvänd ordning | Första delen skapar 2 000 kunder. Omstarten skapar 2 000 till. De 4 000 kunderna är unika. Två andra bolag behåller en kund var och ingen importrad pekar över bolagsgränsen. |
| Fakturaunderlag | Avbrutet slutkvitto med respektive utan egen nyckel, förlorat svar vid skrivning av utkast | Samma underlag återanvänds. Omstarten återanvänder två utkast och skapar bara det som saknades. |

Provfallen simulerar avbrott vid bestämda skriv- och kvittenssteg. Importen kör den riktiga databasjournalen med en förenklad kundskrivning. Externa transporter ersätts lokalt. Proven omfattar inte strömavbrott eller externa leverantörers egna återförsök. Ett osäkert utskick kan kräva manuell avstämning.

## Utförande

| Provfil | Godkända prov |
| --- | ---: |
| `signature-email-dispatch` och `billing-underlay-receipt-recovery` | 61 |
| `online-signature-poa-capture-sql`, `signed-contract-receipt-continuation` och `r4456-batch-invoice-retry` | 93 |
| `email-outbox-late-result` | 89 |
| `r4456-manual-underlay-transfer` | 7 |
| `r4456-import-replay` | 1 |

Alla 251 prov godkändes i delkörningar. Den första gemensamma körningen av de tre sista filerna bröts efter 295 sekunder utan slutresultat. De fick därefter varsin process. Importprovet använde samma provfil och databasschema med en lokal PostgreSQL 17 i stället för PGlite. Databasanslutningen till den tillfälliga databasen ersatte testhjälparens databasöppning. Testfallen, produktionskoden och förväntade resultat var oförändrade. Övriga filer använde ordinarie databashjälpare där det behövdes. För att begränsa minnet lästes stora JSON-filer in direkt från disk. Skriptet ovan använder projektets ordinarie testmiljö med en process per fil.
