# SIM-12. Tre svar till nätägaren

Källorna och avsnitten nedan följer [kravspecifikationen](../audits/ediel-regelgranskning-2026-12-03/KRAVSPEC_OCH_SYSTEMDESIGN.md) och [beslutet om svar till nätägaren](../rattningsplan-2026-12/DOM-SVARA-NATAGAREN.sv.md). PRODAT 26.A §3.3 och §3.5 styr APERAK per anläggning. Funktionen är BGM 34 när anläggningen har kunnat läsas. Ett godkänt svar har ERC 100 och texten OK. Positivt CONTRL gäller syntaxen och räcker inte för att ändra en leverans eller mätare.

| Fall | Källa | Avsnitt | APERAK | När svaret gäller |
| --- | --- | --- | --- | --- |
| Okänd anläggning i Z04L eller Z04LK | Svensk PRODAT 26.A och kravspecifikationens avsnitt om vad som stoppar vad | §3.3 s. 94, ACK-08, ACK-T30 och ACK-T33 | ERC 40, FTX 105, The object could not be identified | Ett original med Z22 eller Z23, en anläggning, samma id i LIN och NAD+IT, svenskt kund-id i NAD+UD och ingen möjlig träff hos mottagande bolag. |
| Ny mätare i Z10M | Svensk PRODAT 26.A och testguiden | Bilaga 1 s. 112–113, TGT §2.3.2 s. 51, EL-24 och EL-T20 | ERC 100 | E58 med nytt nummer från kl. 00.00 på bytesdagen. Anläggning, nätägare, leveransperiod, tidigare mätare och register är styrkta och skrivningen är kvitterad. |
| Samma gamla och nya mätare | Testguiden | TGT §2.4.1 s. 52, EL-T21 | ERC 42, fält 224 | De båda numren är identiska. Ingen mätare ändras. |
| Ny bekräftelse efter nätets återtag | Elmarknadshandboken 26B och kravspecifikationens tillståndstabell för byte | §4.1 s. 69 och §4.1.7 s. 86–87, EL-H04, EL-H05, EL-H09 och AT-59 | ERC 100 | Ett nytt Z04 med nytt framtida startdatum och samma referens till ett giltigt eget Z03. Den tidigare bekräftade perioden har avslutats genom ett styrkt Z04C. Ingen egen återkallelse eller ånger får finnas. |

Handbokens datumexempel gäller Z04LK. Tillståndstabellen anger nytt Z04 på samma ärende och EL-H09 tillåter återanvändning av referensen efter nätets rättelse. Därför prövas även Z04L med samma beviskrav. En försenad bekräftelse med det återtagna datumet får aldrig återstarta leveransen. Ett nytt datum skapar en ny period och den tidigare perioden finns kvar i historiken.

En känd kund räcker för att stoppa ett automatiskt nej, även om den har flera anläggningar eller bara ett påbörjat intag. Sökningen omfattar också anläggnings-id, mätpunkt, egna ärendereferenser, byten och tidigare utskick. En felskrivning, en saknad siffra eller två omkastade grannar räcker för granskning. Vid osäkerhet ligger svaret kvar i den ordinarie kön för handläggning och påminnelse. Inga nya sändvägar tillkommer.

En omkörning av samma original behåller det tidigare svaret. Ett redan mottaget dokument i en ny överföring följer i stället PRODAT §3.3 och §3.5, ACK-09, med BGM 27 och ERC 40, FTX 103. Meddelandehändelserna binder svaret till originalet. Mätarärendet har dessutom beslut och svarens id. En ny bekräftelse har en länk till den återtagna perioden och dess skrivkvitto.

## Lokalt prov av mätarbyte

I PGlite tas ett Z04 emot före Z10 utan att någon har bekräftat mätaren separat. När den enda styrkta Z04-periodens original anger samma tidigare mätare kontrolleras det originalet med samma behörigheter, sedan läses hela underlaget om. Ett oklart original eller en avvikande föregångare får inte ge ett automatiskt godkännande. Två behandlingar av samma Z10 ska ge en ny mätarversion med två register, ett skrivkvitto, en positiv APERAK och en historikhändelse. Provet ersätter Z03-kön och transporten. Den separata körningen med PostgREST, GoTrue och Storage återstår i CI.
